import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import sharp from "sharp";

const projectRoot = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
import {
  pickWidths,
  hashBytes,
  resolveMediaUrl,
  collectMediaImages,
  processImage,
  runWithConcurrency,
  optimizeImages,
  BREAKPOINTS,
  HERO_FORMATS,
  DEFAULT_FORMATS,
  buildGeneratedManifestModule,
  writeGeneratedManifestModule,
} from "./optimize-images.mjs";

test("pickWidths never includes a width larger than the original", () => {
  const widths = pickWidths(900);
  assert.ok(widths.every((w) => w <= 900), `expected no width above 900, got ${widths}`);
});

test("pickWidths always includes the original width itself, even when smaller than every breakpoint", () => {
  const widths = pickWidths(250);
  assert.deepEqual(widths, [250]);
});

test("pickWidths returns exactly the breakpoints that fit, plus the original when it's larger than all of them", () => {
  const widths = pickWidths(1000);
  assert.deepEqual(widths, [400, 800, 1000]);
});

test("pickWidths returns no duplicate when the original exactly matches a breakpoint", () => {
  const widths = pickWidths(800);
  assert.deepEqual(widths, [400, 800]);
  assert.equal(new Set(widths).size, widths.length);
});

test("pickWidths is monotonically increasing (ascending, no duplicates) for every size class", () => {
  for (const original of [100, 399, 400, 799, 1600, 2500, 5000]) {
    const widths = pickWidths(original);
    for (let i = 1; i < widths.length; i++) {
      assert.ok(widths[i] > widths[i - 1], `not strictly increasing for original=${original}: ${widths}`);
    }
  }
});

test("BREAKPOINTS is never upscaled past — sanity check the fixture set itself is sorted", () => {
  const sorted = [...BREAKPOINTS].sort((a, b) => a - b);
  assert.deepEqual(BREAKPOINTS, sorted);
});

test("hashBytes matches a plain sha256 of the same bytes, truncated to 16 hex chars", () => {
  const buffer = Buffer.from("test image bytes, not a real image");
  const expected = createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  assert.equal(hashBytes(buffer), expected);
});

test("hashBytes is content-addressed: identical bytes hash identically, different bytes hash differently", () => {
  const a = Buffer.from("content A");
  const b = Buffer.from("content A");
  const c = Buffer.from("content B");
  assert.equal(hashBytes(a), hashBytes(b));
  assert.notEqual(hashBytes(a), hashBytes(c));
});

test("resolveMediaUrl prefers external_url when set, even if a storage path is also present", () => {
  const url = resolveMediaUrl(
    { external_url: "https://images.unsplash.com/photo-1", bucket_id: "media", storage_path: "x.jpg" },
    { supabaseUrl: "https://project.supabase.co" }
  );
  assert.equal(url, "https://images.unsplash.com/photo-1");
});

test("resolveMediaUrl builds the Supabase Storage public URL from bucket_id + storage_path", () => {
  const url = resolveMediaUrl(
    { external_url: null, bucket_id: "media", storage_path: "general/photo.jpg" },
    { supabaseUrl: "https://project.supabase.co" }
  );
  assert.equal(url, "https://project.supabase.co/storage/v1/object/public/media/general/photo.jpg");
});

test("resolveMediaUrl returns null for a row with neither external_url nor a complete storage reference", () => {
  assert.equal(resolveMediaUrl({ external_url: null, bucket_id: null, storage_path: null }, { supabaseUrl: "https://x.supabase.co" }), null);
  assert.equal(resolveMediaUrl(null, { supabaseUrl: "https://x.supabase.co" }), null);
});

test("resolveMediaUrl returns null for a storage reference when NEXT_PUBLIC_SUPABASE_URL isn't available", () => {
  const url = resolveMediaUrl({ external_url: null, bucket_id: "media", storage_path: "x.jpg" }, { supabaseUrl: undefined });
  assert.equal(url, null);
});

function fakeMediaClient(rows) {
  return () => ({
    from(table) {
      assert.equal(table, "media");
      return { select: () => ({ eq: () => Promise.resolve({ data: rows, error: null }) }) };
    },
  });
}

test("regression guard: lib/cms/imageLoader.ts and imageVariants.ts never reintroduce a Node-only API", () => {
  // These two are bundled for the CLIENT by Next's custom-image-loader
  // mechanism, not just the server — a `node:fs`/`node:path` import (or
  // the bare `fs`/`path` specifiers) makes Turbopack hard-fail the whole
  // build (confirmed empirically 2026-12-01, not a lint warning). Only the
  // generated data import is allowed to cross that boundary.
  for (const file of ["lib/cms/imageLoader.ts", "lib/cms/imageVariants.ts"]) {
    const content = readFileSync(path.join(projectRoot, file), "utf8");
    assert.doesNotMatch(content, /from ["']node:|require\(["']node:/, `${file} must not import a node: builtin`);
    assert.doesNotMatch(content, /from ["']fs["']|from ["']path["']/, `${file} must not import the bare fs/path modules`);
  }
});

test("collectMediaImages returns an empty array (not a throw) when Supabase env vars are missing", async () => {
  const images = await collectMediaImages({ env: {} });
  assert.deepEqual(images, []);
});

test("collectMediaImages returns an empty array when the query errors, rather than throwing", async () => {
  const images = await collectMediaImages({
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" },
    createSupabaseClient: () => ({
      from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }),
    }),
  });
  assert.deepEqual(images, []);
});

test("collectMediaImages resolves each row to its public URL and de-duplicates repeats", async () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" };
  const rows = [
    { bucket_id: "media", storage_path: "a.jpg", external_url: null, category: "general" },
    { bucket_id: "media", storage_path: "a.jpg", external_url: null, category: "general" }, // same row content twice
    { bucket_id: "media", storage_path: "b.jpg", external_url: null, category: "general" },
  ];
  const images = await collectMediaImages({ env, createSupabaseClient: fakeMediaClient(rows) });
  assert.deepEqual(images, [
    { url: "https://project.supabase.co/storage/v1/object/public/media/a.jpg", isHero: false },
    { url: "https://project.supabase.co/storage/v1/object/public/media/b.jpg", isHero: false },
  ]);
});

test("collectMediaImages flags category='hero' rows as isHero: true, everything else false", async () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" };
  const rows = [
    { bucket_id: "media", storage_path: "hero.jpg", external_url: null, category: "hero" },
    { bucket_id: "media", storage_path: "doctor.jpg", external_url: null, category: "doctor" },
    { bucket_id: "media", storage_path: "services.jpg", external_url: null, category: "services" },
  ];
  const images = await collectMediaImages({ env, createSupabaseClient: fakeMediaClient(rows) });
  const byPath = (p) => images.find((i) => i.url.endsWith(p));
  assert.equal(byPath("hero.jpg").isHero, true);
  assert.equal(byPath("doctor.jpg").isHero, false);
  assert.equal(byPath("services.jpg").isHero, false);
});

test("collectMediaImages: if the same URL appears under both a hero and a non-hero row, it's treated as hero (never silently downgraded)", async () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" };
  const rows = [
    { bucket_id: "media", storage_path: "shared.jpg", external_url: null, category: "hero" },
    { bucket_id: "media", storage_path: "shared.jpg", external_url: null, category: "general" },
  ];
  const images = await collectMediaImages({ env, createSupabaseClient: fakeMediaClient(rows) });
  assert.equal(images.length, 1);
  assert.equal(images[0].isHero, true);
});

// processImage / format selection — the actual fix for the 2026-12-01
// production run that spent 27 minutes in "Build static export": avif+jpg
// were being generated for all ~149 media rows, when only Hero.tsx's
// hand-rolled <picture> (via lib/cms/imageVariants.ts) ever reads them —
// every other image goes through the next/image custom loader
// (lib/cms/imageLoader.ts), which only ever reads a webp variant.

let tinyJpegBuffer;
test.before(async () => {
  tinyJpegBuffer = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 100, g: 150, b: 200 } } })
    .jpeg()
    .toBuffer();
});

function fakeFetchOk(buffer) {
  return async () => ({ ok: true, status: 200, arrayBuffer: async () => buffer });
}

// processImage/optimizeImages write under CACHE_DIR, which is fixed
// relative to this script's own location, not the cwd — so each test below
// cleans up whatever it wrote to the real .image-cache/ afterward (using
// fake https://test.invalid/... URLs that never collide with real media).

test("processImage: a non-hero image gets DEFAULT_FORMATS (webp only), never avif or jpg", async () => {
  const url = "https://test.invalid/non-hero-fixture.jpg";
  try {
    const { entry, cached } = await processImage(url, false, {}, { fetchImpl: fakeFetchOk(tinyJpegBuffer) });
    assert.equal(cached, false);
    const formats = new Set(entry.variants.map((v) => v.format));
    assert.deepEqual([...formats], DEFAULT_FORMATS);
  } finally {
    // Clean up the real variant files this wrote under the real CACHE_DIR.
    const { CACHE_DIR } = await import("./optimize-images.mjs");
    rmSync(CACHE_DIR, { recursive: true, force: true });
  }
});

test("processImage: a hero image gets the full HERO_FORMATS set (avif + webp + jpg)", async () => {
  const url = "https://test.invalid/hero-fixture.jpg";
  try {
    const { entry, cached } = await processImage(url, true, {}, { fetchImpl: fakeFetchOk(tinyJpegBuffer) });
    assert.equal(cached, false);
    const formats = new Set(entry.variants.map((v) => v.format));
    assert.deepEqual([...formats].sort(), [...HERO_FORMATS].sort());
  } finally {
    const { CACHE_DIR } = await import("./optimize-images.mjs");
    rmSync(CACHE_DIR, { recursive: true, force: true });
  }
});

test("processImage: a second call with the same bytes and the same isHero is reported as cached, not reprocessed", async () => {
  const url = "https://test.invalid/cache-hit-fixture.jpg";
  const fetchImpl = fakeFetchOk(tinyJpegBuffer);
  try {
    const first = await processImage(url, false, {}, { fetchImpl });
    const manifest = { [url]: first.entry };
    const second = await processImage(url, false, manifest, { fetchImpl });
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.deepEqual(second.entry, first.entry);
  } finally {
    const { CACHE_DIR } = await import("./optimize-images.mjs");
    rmSync(CACHE_DIR, { recursive: true, force: true });
  }
});

test("processImage: switching a URL from non-hero to hero (e.g. its CMS category changed) reprocesses it instead of trusting a stale webp-only cache entry", async () => {
  const url = "https://test.invalid/category-changed-fixture.jpg";
  const fetchImpl = fakeFetchOk(tinyJpegBuffer);
  try {
    const first = await processImage(url, false, {}, { fetchImpl });
    const manifest = { [url]: first.entry };
    const second = await processImage(url, true, manifest, { fetchImpl });
    assert.equal(second.cached, false, "must not report cached: true when the required format set changed");
    const formats = new Set(second.entry.variants.map((v) => v.format));
    assert.deepEqual([...formats].sort(), [...HERO_FORMATS].sort());
  } finally {
    const { CACHE_DIR } = await import("./optimize-images.mjs");
    rmSync(CACHE_DIR, { recursive: true, force: true });
  }
});

test("processImage: a fetch that throws an AbortError/TimeoutError is rewrapped into a clear, specific timeout message", async () => {
  const url = "https://test.invalid/slow-fixture.jpg";
  const fetchImpl = async () => {
    const err = new Error("The operation was aborted");
    err.name = "TimeoutError";
    throw err;
  };
  await assert.rejects(() => processImage(url, false, {}, { fetchImpl, fetchTimeoutMs: 50 }), /timed out after 50ms/);
});

test("processImage: a non-timeout fetch error is NOT masked as a timeout — it propagates as-is", async () => {
  const url = "https://test.invalid/dns-fail-fixture.jpg";
  const fetchImpl = async () => {
    throw new Error("getaddrinfo ENOTFOUND test.invalid");
  };
  await assert.rejects(() => processImage(url, false, {}, { fetchImpl }), /ENOTFOUND/);
});

test("processImage: a non-2xx response throws a clear error naming the status code", async () => {
  const url = "https://test.invalid/404-fixture.jpg";
  const fetchImpl = async () => ({ ok: false, status: 404 });
  await assert.rejects(() => processImage(url, false, {}, { fetchImpl }), /fetch failed \(404\)/);
});

// runWithConcurrency

test("runWithConcurrency processes every item exactly once, regardless of the concurrency limit", async () => {
  const items = Array.from({ length: 10 }, (_, i) => i);
  const seen = [];
  await runWithConcurrency(items, 3, async (item) => {
    seen.push(item);
  });
  assert.deepEqual([...seen].sort((a, b) => a - b), items);
});

test("runWithConcurrency never has more than `limit` workers running at once", async () => {
  const items = Array.from({ length: 12 }, (_, i) => i);
  let inFlight = 0;
  let maxInFlight = 0;
  await runWithConcurrency(items, 4, async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight--;
  });
  assert.ok(maxInFlight <= 4, `expected at most 4 concurrent, saw ${maxInFlight}`);
});

test("runWithConcurrency: one item's rejection doesn't stop the others from running (worker is expected to catch its own errors)", async () => {
  const items = [1, 2, 3, 4, 5];
  const succeeded = [];
  await runWithConcurrency(items, 2, async (item) => {
    try {
      if (item === 3) throw new Error("boom");
      succeeded.push(item);
    } catch {
      // swallowed here, the way optimizeImages()'s real worker does it
    }
  });
  assert.deepEqual(succeeded.sort((a, b) => a - b), [1, 2, 4, 5]);
});

// optimizeImages — progress logging. A silent multi-minute step with no
// output is exactly what made a real 27-minute production run
// indistinguishable from a hang (2026-12-02) — this guards that CI output
// actually shows per-image progress in the "N/Total" form.

test("optimizeImages logs per-image progress in the \"N/Total\" form and a final summary line", async () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" };
  const rows = [{ bucket_id: "media", storage_path: "a.jpg", external_url: null, category: "general" }];
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    await optimizeImages({
      env,
      createSupabaseClient: fakeMediaClient(rows),
      fetchImpl: fakeFetchOk(tinyJpegBuffer),
    });
  } finally {
    console.log = originalLog;
    const { CACHE_DIR, GENERATED_TS_PATH } = await import("./optimize-images.mjs");
    rmSync(CACHE_DIR, { recursive: true, force: true });
    // Restore the committed placeholder this call just overwrote.
    writeGeneratedManifestModule({}, { outPath: GENERATED_TS_PATH });
  }
  assert.ok(lines.some((l) => /^\[images\] 1\/1 /.test(l)), `expected a "1/1" progress line, got:\n${lines.join("\n")}`);
  assert.ok(lines.some((l) => /^\[images\] done in [\d.]+s/.test(l)), `expected a final summary line, got:\n${lines.join("\n")}`);
});

// The generated module exists specifically because lib/cms/imageLoader.ts
// and lib/cms/imageVariants.ts can't do a runtime fs.readFileSync — Next
// bundles both for the CLIENT too, and Turbopack hard-fails on a `node:fs`
// import in a client chunk (confirmed empirically 2026-12-01). This must
// stay a plain, parseable TS data export — never reintroduce a filesystem
// read into the generated content itself.

test("buildGeneratedManifestModule produces a plain `export const imageManifest = {...} as const;` — no imports, no function calls", () => {
  const content = buildGeneratedManifestModule({ "https://x/a.jpg": { hash: "abc", width: 800, height: 600, variants: [] } });
  assert.match(content, /^export const imageManifest = \{/m);
  assert.match(content, /\} as const;\s*$/);
  assert.doesNotMatch(content, /^import /m, "must be a plain data export, no import statements");
  assert.doesNotMatch(content, /readFileSync|require\(/);
});

test("buildGeneratedManifestModule round-trips the manifest exactly as valid JSON inside the object literal", () => {
  const manifest = {
    "https://x/a.jpg": { hash: "abc123", width: 1600, height: 900, variants: [{ format: "webp", width: 400, path: "/_img/abc123-400w.webp" }] },
  };
  const content = buildGeneratedManifestModule(manifest);
  const jsonPart = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  assert.deepEqual(JSON.parse(jsonPart), manifest);
});

test("buildGeneratedManifestModule handles an empty manifest (the committed placeholder's own case)", () => {
  const content = buildGeneratedManifestModule({});
  assert.match(content, /export const imageManifest = \{\}\s*as const;/);
});

test("writeGeneratedManifestModule writes to the given path (never the real committed file, when overridden)", () => {
  const work = mkdtempSync(path.join(tmpdir(), "generated-manifest-"));
  try {
    const outPath = path.join(work, "imageManifest.generated.ts");
    writeGeneratedManifestModule({ "https://x/a.jpg": { hash: "h", width: 1, height: 1, variants: [] } }, { outPath });
    assert.ok(existsSync(outPath));
    assert.match(readFileSync(outPath, "utf8"), /imageManifest/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
