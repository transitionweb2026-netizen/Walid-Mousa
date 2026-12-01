import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const projectRoot = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
import {
  pickWidths,
  hashBytes,
  resolveMediaUrl,
  collectMediaImageUrls,
  BREAKPOINTS,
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

test("collectMediaImageUrls returns an empty array (not a throw) when Supabase env vars are missing", async () => {
  const urls = await collectMediaImageUrls({ env: {} });
  assert.deepEqual(urls, []);
});

test("collectMediaImageUrls returns an empty array when the query errors, rather than throwing", async () => {
  const urls = await collectMediaImageUrls({
    env: { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" },
    createSupabaseClient: () => ({
      from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }),
    }),
  });
  assert.deepEqual(urls, []);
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

test("collectMediaImageUrls resolves each row to its public URL and de-duplicates repeats", async () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "fake" };
  const rows = [
    { bucket_id: "media", storage_path: "a.jpg", external_url: null },
    { bucket_id: "media", storage_path: "a.jpg", external_url: null }, // same row content twice
    { bucket_id: "media", storage_path: "b.jpg", external_url: null },
  ];
  const urls = await collectMediaImageUrls({ env, createSupabaseClient: fakeMediaClient(rows) });
  assert.deepEqual(urls, [
    "https://project.supabase.co/storage/v1/object/public/media/a.jpg",
    "https://project.supabase.co/storage/v1/object/public/media/b.jpg",
  ]);
});
