// Pre-build step for the static export: downloads every CMS-uploaded image
// (Supabase Storage) once, resizes each into WebP (AVIF+JPEG too, for
// hero-categorized images — see HERO_FORMATS below) at a fixed set of
// widths with `sharp`, and writes a manifest mapping the original URL to
// its generated variants. Runs BEFORE `next build` (scripts/build-static-export.mjs's
// main()), so lib/cms/imageLoader.mjs — a synchronous Next "custom loader",
// which cannot do its own network/file I/O per call — can read the already-
// written manifest and hand back real, already-generated paths while Next
// renders each page.
//
// Why download+resize ourselves rather than relying on Supabase's own Image
// Transformation API: that's a paid add-on not confirmed to be on this
// project's plan, and `next/image`'s built-in Optimization API requires a
// running Node server, which is exactly what static export (Hostinger, no
// Node server) can't have. A one-time build step with `sharp`, gated behind
// the same STATIC_EXPORT flow already used for the rest of the export, has
// no such dependency and produces plain static files like everything else
// in `out/`.
//
// Content-hashed filenames (hash of the DOWNLOADED BYTES, not the source
// URL): if a CMS editor replaces an image at the same Storage URL, the hash
// changes and a new, distinct file is generated — nothing is ever
// overwritten or goes stale, matching the deploy pipeline's own
// never-delete philosophy (scripts/deploy-release.sh) and making the
// "immutable" cache header in buildHtaccess() actually safe to set.
//
// Persisted in .image-cache/ (gitignored) rather than directly in out/,
// because out/ doesn't exist yet when this runs and gets freshly written by
// `next build` itself — scripts/build-static-export.mjs copies this cache's
// contents into out/_img/ AFTER the build succeeds. The cache is also
// restored/saved across CI runs via actions/cache in deploy-static.yml
// (2026-12-02: a cold run with ~149 media rows took real production minutes
// — see that workflow's comment for the measured cold vs warm numbers), so
// a normal CMS save only has to process images that actually changed.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, cpSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const CACHE_DIR = path.join(root, ".image-cache");
export const MANIFEST_PATH = path.join(CACHE_DIR, "manifest.json");
const OUT_IMG_DIR = path.join(root, "out", "_img");
// A committed PLACEHOLDER (empty manifest) lives at this path so a fresh
// checkout — before this script has ever run — still type-checks and
// bundles correctly. Overwritten with the real manifest on every real
// build:export run; see the big comment on GENERATED_TS_HEADER below for
// why this can't just be a runtime fs.readFileSync() instead.
export const GENERATED_TS_PATH = path.join(root, "lib", "cms", "imageManifest.generated.ts");

// Covers common phone/tablet/laptop/hero-desktop widths without generating
// an excessive number of files. Never upscaled past the source image.
export const BREAKPOINTS = [400, 800, 1200, 1600, 2000];

// Only Hero.tsx's hand-rolled <picture> (via lib/cms/imageVariants.ts) needs
// AVIF/JPEG — it wants real format fallback, plus a JPEG for the plain
// <img> src. Every OTHER image on the site goes through next/image's custom
// loader (lib/cms/imageLoader.ts), which only ever reads a WebP variant —
// generating avif+jpg for those too was pure waste. Confirmed via the
// `media.category` column, which flags the handful of hero-designated
// uploads; everything else gets WEBP_ONLY_FORMATS.
export const HERO_FORMATS = ["avif", "webp", "jpg"];
export const DEFAULT_FORMATS = ["webp"];

// Measured 2026-12-02 on an 8-core dev machine, encoding a real 1600px-wide
// hero photo: avif at sharp's default effort (4) took 1224ms for a 62 KiB
// file; effort=2 took 191ms for 72 KiB — a ~6x speedup for 16% more bytes,
// still far smaller than the jpeg fallback (130 KiB). This alone was most
// of a production run's 27-minute "Build static export" step, multiplied
// across every image in the library before HERO_FORMATS narrowed avif down
// to just the hero photos. Effort 0 measured faster still (78ms) but with
// noticeably worse compression for a cost that's negligible now that avif
// only runs for a handful of images, not the whole library.
export const AVIF_EFFORT = 2;

// A stalled connection to Supabase Storage/Unsplash with no timeout at all
// can hang this whole step indefinitely — confirmed as a real risk, not a
// theoretical one, after a production run spent 27 minutes in this step
// with no visibility into why. Overridable for tests (a fast, deterministic
// fake timeout) via optimizeImages()'s fetchTimeoutMs option.
export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

// Downloading image N+1 can overlap with encoding image N (I/O vs CPU-bound
// work), but sharp's own encoding is still bounded by the runner's real
// core count — this project's CI runner has as few as 2 vCPUs, so this is
// deliberately modest rather than "as many as possible." Overridable for
// tests via optimizeImages()'s concurrency option.
export const DEFAULT_CONCURRENCY = 4;

export function hashBytes(buffer) {
  return createHash("sha256").update(buffer).digest("hex").slice(0, 16);
}

/**
 * Which of the fixed breakpoints actually apply to a given source image.
 * Never upscales: widths above the original are dropped. Always returns at
 * least one width (the original's own, if it's smaller than every
 * breakpoint) so a tiny source still gets a usable variant.
 */
export function pickWidths(originalWidth, breakpoints = BREAKPOINTS) {
  const widths = breakpoints.filter((w) => w <= originalWidth);
  if (widths.length === 0 || widths[widths.length - 1] !== originalWidth) {
    widths.push(originalWidth);
  }
  return [...new Set(widths)].sort((a, b) => a - b);
}

/**
 * Mirrors lib/cms/media.ts's resolveMediaUrl() — duplicated rather than
 * imported because this file is a plain Node script (no `@/` alias, no TS
 * loader), while that one is part of the Next app. Keep both in sync if the
 * media table's URL scheme ever changes.
 *
 * `supabaseUrl` has no `process.env` fallback deliberately — a default of
 * `process.env.NEXT_PUBLIC_SUPABASE_URL` would substitute in that env var
 * even when a caller explicitly passes `supabaseUrl: undefined` to test
 * the "unavailable" case (JS applies parameter defaults on `undefined`,
 * not just on an omitted key), making that test's result depend on
 * whatever happens to be ambient in process.env — unset in a plain local
 * shell, but set job-wide in CI (confirmed empirically 2026-12-01: this
 * exact test passed locally and failed in CI for exactly that reason).
 * The one real caller (collectMediaImages, below) always passes it
 * explicitly anyway.
 */
export function resolveMediaUrl(media, { supabaseUrl } = {}) {
  if (!media) return null;
  if (media.external_url) return media.external_url;
  if (media.bucket_id && media.storage_path) {
    if (!supabaseUrl) return null;
    return `${supabaseUrl}/storage/v1/object/public/${media.bucket_id}/${media.storage_path}`;
  }
  return null;
}

/**
 * Every CMS-uploaded image in the media library, with whether it's
 * categorized "hero" (gets HERO_FORMATS) or not (gets DEFAULT_FORMATS —
 * see the constants above for why that split exists). Optimizes the whole
 * library rather than tracing which content fields reference which row —
 * simpler and more robust (nothing is missed because a new content type
 * forgot to be added here), and a clinic-sized media library is small
 * enough that optimizing a few unused rows is immaterial.
 *
 * `env`/`createSupabaseClient` are injectable for scripts/optimize-images.test.mjs.
 */
export async function collectMediaImages({ env = process.env, createSupabaseClient = createClient } = {}) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return [];
  const supabase = createSupabaseClient(url, serviceKey);
  const { data, error } = await supabase.from("media").select("bucket_id, storage_path, external_url, kind, category").eq("kind", "image");
  if (error || !data) return [];
  const byUrl = new Map();
  for (const row of data) {
    const resolved = resolveMediaUrl(row, { supabaseUrl: url });
    if (!resolved) continue;
    const isHero = row.category === "hero" || byUrl.get(resolved)?.isHero === true;
    byUrl.set(resolved, { url: resolved, isHero });
  }
  return [...byUrl.values()];
}

function loadManifest() {
  if (!existsSync(MANIFEST_PATH)) return {};
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  } catch {
    return {};
  }
}

function saveManifest(manifest) {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), "utf8");
}

/**
 * Next's custom `images.loaderFile` (lib/cms/imageLoader.ts) and
 * lib/cms/imageVariants.ts must be "isomorphic" — Next bundles them for the
 * CLIENT too, not just the server, since next/image can call the loader
 * client-side (e.g. on a responsive re-render). A plain `fs.readFileSync`
 * manifest lookup, which this started as, breaks that outright: Turbopack
 * refuses to put a `node:fs` import in a client chunk at all (a hard
 * build-time panic, confirmed empirically 2026-12-01 — not just a lint
 * warning). The fix is to never read the filesystem from either of those
 * two files — generate a plain, bundler-safe data module instead, written
 * fresh by THIS script (a real Node process, no bundling constraints)
 * before `next build` ever starts.
 */
export function buildGeneratedManifestModule(manifest) {
  const header =
    "// GENERATED by scripts/optimize-images.mjs — do not edit by hand.\n" +
    "// Committed with a placeholder (empty) manifest so a fresh checkout still\n" +
    "// resolves this import before build:export has ever run once; every real\n" +
    "// build:export run overwrites it with the current manifest. A plain data\n" +
    "// export, not a filesystem read — see writeGeneratedManifestModule()'s\n" +
    "// comment in scripts/optimize-images.mjs for why that distinction matters:\n" +
    "// lib/cms/imageLoader.ts and lib/cms/imageVariants.ts, which import this,\n" +
    "// both get bundled for the CLIENT too, where Node APIs don't exist.\n";
  return `${header}export const imageManifest = ${JSON.stringify(manifest, null, 2)} as const;\n`;
}

export function writeGeneratedManifestModule(manifest, { outPath = GENERATED_TS_PATH } = {}) {
  writeFileSync(outPath, buildGeneratedManifestModule(manifest), "utf8");
}

/**
 * Runs `worker` over `items` with at most `limit` in flight at once. Each
 * item's own success/failure is independent — one rejection doesn't stop
 * the others (the caller's worker is expected to catch its own errors, the
 * way optimizeImages()'s does, so one broken image can't take down the
 * whole run).
 */
export async function runWithConcurrency(items, limit, worker) {
  let nextIndex = 0;
  async function runNext() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      await worker(items[i], i);
    }
  }
  const workerCount = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workerCount }, runNext));
}

function isAbortError(error) {
  return error?.name === "AbortError" || error?.name === "TimeoutError";
}

/**
 * Downloads one URL (unless its content hash is already fully cached from a
 * previous run, AND every format this image needs is already present —
 * re-processes it if HERO_FORMATS/DEFAULT_FORMATS membership for this URL
 * changed since the cache was written, e.g. its category just changed)
 * and writes its variants at every applicable breakpoint into CACHE_DIR.
 * Returns `{ entry, cached }` — `cached: false` means this call actually
 * downloaded/encoded something, used by optimizeImages()'s progress log.
 *
 * The download has an explicit timeout — see DEFAULT_FETCH_TIMEOUT_MS's
 * comment for why that's not optional.
 */
export async function processImage(url, isHero, manifest, { fetchImpl = fetch, fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS } = {}) {
  const formats = isHero ? HERO_FORMATS : DEFAULT_FORMATS;

  let res;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(fetchTimeoutMs) });
  } catch (error) {
    if (isAbortError(error)) {
      throw new Error(`timed out after ${fetchTimeoutMs}ms downloading ${url}`);
    }
    throw error;
  }
  if (!res.ok) throw new Error(`fetch failed (${res.status}): ${url}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const hash = hashBytes(buffer);

  const existing = manifest[url];
  const existingHasAllFormats = (v) => formats.every((format) => v.some((variant) => variant.format === format));
  if (
    existing?.hash === hash &&
    existing.variants &&
    existingHasAllFormats(existing.variants) &&
    existing.variants.every((v) => existsSync(path.join(CACHE_DIR, path.basename(v.path))))
  ) {
    return { entry: existing, cached: true }; // unchanged since last run, already fully generated
  }

  const image = sharp(buffer);
  const meta = await image.metadata();
  const originalWidth = meta.width ?? BREAKPOINTS[0];
  const originalHeight = meta.height ?? originalWidth;
  const widths = pickWidths(originalWidth);

  mkdirSync(CACHE_DIR, { recursive: true });
  const variants = [];
  for (const width of widths) {
    for (const format of formats) {
      const filename = `${hash}-${width}w.${format}`;
      const filePath = path.join(CACHE_DIR, filename);
      if (!existsSync(filePath)) {
        const pipeline = image.clone().resize({ width, withoutEnlargement: true });
        const encoded =
          format === "avif"
            ? await pipeline.avif({ quality: 55, effort: AVIF_EFFORT }).toBuffer()
            : format === "webp"
              ? await pipeline.webp({ quality: 75 }).toBuffer()
              : await pipeline.jpeg({ quality: 78, mozjpeg: true }).toBuffer();
        writeFileSync(filePath, encoded);
      }
      variants.push({ format, width, path: `/_img/${filename}` });
    }
  }

  return { entry: { hash, width: originalWidth, height: originalHeight, variants }, cached: false };
}

/**
 * Runs the full pipeline: collects every media-library image, processes
 * each (cache-aware, bounded concurrency), writes the manifest. Never
 * throws on a single image's failure — logs it and continues, so one
 * broken/unreachable upload (or one that times out) can't fail the whole
 * export build over an image that will just keep rendering at its
 * original, unoptimized URL (the loader's own fallback).
 *
 * Logs progress as it goes ("[images] 37/149 ...") specifically because a
 * silent multi-minute step with no output is what made a real production
 * hang indistinguishable from a real production slowdown (2026-12-02).
 */
export async function optimizeImages({
  env = process.env,
  createSupabaseClient = createClient,
  fetchImpl = fetch,
  fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  concurrency = DEFAULT_CONCURRENCY,
} = {}) {
  const overallStart = Date.now();
  const images = await collectMediaImages({ env, createSupabaseClient });
  const manifest = loadManifest();
  const heroCount = images.filter((i) => i.isHero).length;
  console.log(
    `[images] checking ${images.length} media-library image(s) (${heroCount} hero: avif+webp+jpg, ${images.length - heroCount} other: webp only), concurrency=${concurrency}`
  );

  let completed = 0;
  let processed = 0;
  let cachedCount = 0;
  let failed = 0;
  await runWithConcurrency(images, concurrency, async ({ url, isHero }) => {
    const itemStart = Date.now();
    completed++;
    const n = completed;
    try {
      const { entry, cached } = await processImage(url, isHero, manifest, { fetchImpl, fetchTimeoutMs });
      manifest[url] = entry;
      if (cached) cachedCount++;
      else processed++;
      console.log(`[images] ${n}/${images.length} ${cached ? "cached" : "processed"} in ${Date.now() - itemStart}ms — ${url}`);
    } catch (error) {
      failed++;
      console.error(`[images] ${n}/${images.length} FAILED after ${Date.now() - itemStart}ms: ${error.message ?? error} — ${url}`);
    }
  });

  saveManifest(manifest);
  writeGeneratedManifestModule(manifest);
  const totalSeconds = ((Date.now() - overallStart) / 1000).toFixed(1);
  console.log(`[images] done in ${totalSeconds}s — ${processed} processed, ${cachedCount} cached/unchanged, ${failed} failed`);
  return manifest;
}

/** Copies every generated variant from the cache into out/_img/ — run AFTER
 * `next build` succeeds (out/ doesn't exist before that). Copies the whole
 * cache rather than only this build's referenced subset: simpler, and
 * harmless since deploys never delete anything anyway (scripts/deploy-release.sh). */
export function copyImageCacheToOut() {
  if (!existsSync(CACHE_DIR)) return;
  mkdirSync(OUT_IMG_DIR, { recursive: true });
  for (const entry of readdirSync(CACHE_DIR)) {
    if (entry === "manifest.json") continue;
    cpSync(path.join(CACHE_DIR, entry), path.join(OUT_IMG_DIR, entry));
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await optimizeImages();
}
