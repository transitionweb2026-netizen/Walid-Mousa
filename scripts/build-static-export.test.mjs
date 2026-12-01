import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { preflightCheckSupabase, preflightCheckSiteUrl, buildHtaccess, writeAssetCacheHtaccess } from "./build-static-export.mjs";

const FAKE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: "https://fake.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "fake-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key",
};

function fakeClient(result) {
  return () => ({
    from() {
      return {
        select() {
          return {
            eq() {
              return { maybeSingle: async () => result };
            },
          };
        },
      };
    },
  });
}

// buildHtaccess() queries two different tables with two different shapes
// (redirects: .select().eq(), awaited directly; site_settings:
// .select().maybeSingle()) — dispatches on table name so one fake covers
// both.
function fakeHtaccessClient({ redirects = [], settings = null } = {}) {
  return () => ({
    from(table) {
      if (table === "redirects") {
        return { select: () => ({ eq: () => Promise.resolve({ data: redirects, error: null }) }) };
      }
      if (table === "site_settings") {
        return { select: () => ({ maybeSingle: async () => ({ data: settings, error: null }) }) };
      }
      throw new Error(`fakeHtaccessClient: unexpected table ${table}`);
    },
  });
}

test("preflight rejects when required env vars are missing", async () => {
  await assert.rejects(
    () => preflightCheckSupabase({ env: {}, createSupabaseClient: fakeClient({ data: { id: true }, error: null }) }),
    /missing required env var/
  );
});

test("preflight rejects when Supabase is unreachable / the query errors (outage)", async () => {
  await assert.rejects(
    () =>
      preflightCheckSupabase({
        env: FAKE_ENV,
        createSupabaseClient: fakeClient({ data: null, error: { message: "fetch failed" } }),
      }),
    /Supabase query failed/
  );
});

test("preflight rejects when site_settings has no row (unconfigured/unseeded project)", async () => {
  await assert.rejects(
    () =>
      preflightCheckSupabase({
        env: FAKE_ENV,
        createSupabaseClient: fakeClient({ data: null, error: null }),
      }),
    /unconfigured\/unseeded/
  );
});

test("preflight resolves when env vars are set and Supabase answers (legitimately empty content elsewhere is NOT what this checks)", async () => {
  await assert.doesNotReject(() =>
    preflightCheckSupabase({
      env: FAKE_ENV,
      createSupabaseClient: fakeClient({ data: { id: true }, error: null }),
    })
  );
});

test("site URL preflight rejects when NEXT_PUBLIC_SITE_URL is unset (would silently use the bundled fallback domain)", () => {
  assert.throws(() => preflightCheckSiteUrl({ env: {} }), /NEXT_PUBLIC_SITE_URL is not set/);
});

test("site URL preflight rejects a malformed value", () => {
  assert.throws(
    () => preflightCheckSiteUrl({ env: { NEXT_PUBLIC_SITE_URL: "not a url" } }),
    /not a valid absolute URL/
  );
});

test("site URL preflight rejects a non-http(s) scheme", () => {
  assert.throws(
    () => preflightCheckSiteUrl({ env: { NEXT_PUBLIC_SITE_URL: "ftp://example.com" } }),
    /must be an http\(s\) URL/
  );
});

test("site URL preflight accepts any explicitly-set, well-formed http(s) URL — it does not validate WHICH domain", () => {
  assert.doesNotThrow(() => preflightCheckSiteUrl({ env: { NEXT_PUBLIC_SITE_URL: "https://example-not-the-real-domain.test" } }));
});

// .htaccess — regression coverage for the 2026-12-01 production bug: every
// exported route has a same-named directory (RSC payload files), which
// made mod_dir redirect /en/about -> /en/about/ (403, no index) and made
// the old `!-d`-excluding rewrite rule skip itself for every single route.

test("disables mod_dir's automatic trailing-slash redirect and directory listing", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.match(html, /^DirectorySlash Off$/m);
  assert.match(html, /^Options -Indexes$/m);
});

test("redirects a trailing-slash URL to the no-slash form when the .html sibling exists", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.match(html, /^RewriteCond %\{DOCUMENT_ROOT\}\/\$1\.html -f$/m);
  assert.match(html, /^RewriteRule \^\(\.\+\)\/\$ \/\$1 \[R=301,L\]$/m);
});

test("serves the sibling .html file even when a same-named directory also exists (no !-d exclusion)", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.doesNotMatch(html, /!-d/, "excluding directories would skip this rule for every route, since one always exists");
  assert.match(html, /^RewriteCond %\{REQUEST_FILENAME\} !-f$/m);
  assert.match(html, /^RewriteCond %\{REQUEST_FILENAME\}\.html -f$/m);
  assert.match(html, /^RewriteRule \^\(\.\*\)\$ \$1\.html \[L\]$/m);
});

test("still redirects www to the apex, and still serves a custom 404 page, when Supabase is unreachable", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.match(html, /RewriteCond %\{HTTP_HOST\} \^www\\\.\(\.\+\)\$ \[NC\]/);
  assert.match(html, /RewriteRule \^ https:\/\/%1%\{REQUEST_URI\} \[R=301,L\]/);
  assert.match(html, /^ErrorDocument 404 \/404\.html$/m);
});

test("without Supabase reachable, generates no CMS-driven rules (no root redirect, no custom redirects, no noindex header)", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.doesNotMatch(html, /RewriteRule \^\$/, "root redirect needs a default locale from site_settings");
  assert.doesNotMatch(html, /X-Robots-Tag/);
});

test("redirects bare \"/\" to the default locale with NO trailing slash", async () => {
  const html = await buildHtaccess({
    env: FAKE_ENV,
    createSupabaseClient: fakeHtaccessClient({ settings: { default_language: "en", default_robots: null } }),
  });
  assert.match(html, /^RewriteRule \^\$ \/en \[R=302,L\]$/m);
  assert.doesNotMatch(html, /\/en\/ \[R=302,L\]/, "must not regress to the trailing-slash form that caused the production 403s");
});

test("falls back to \"ar\" for the default locale when default_language is unset on an otherwise-reachable site_settings row", async () => {
  const html = await buildHtaccess({
    env: FAKE_ENV,
    createSupabaseClient: fakeHtaccessClient({ settings: { default_language: null, default_robots: null } }),
  });
  assert.match(html, /^RewriteRule \^\$ \/ar \[R=302,L\]$/m);
});

test("still includes active custom redirects from the redirects table", async () => {
  const html = await buildHtaccess({
    env: FAKE_ENV,
    createSupabaseClient: fakeHtaccessClient({
      redirects: [{ from_path: "/old-page", to_path: "/new-page", status_code: 301 }],
      settings: { default_language: "en", default_robots: null },
    }),
  });
  assert.match(html, /^RewriteRule \^old-page\$ \/new-page \[R=301,L\]$/m);
});

test("still sets the noindex header sitewide when default_robots says noindex", async () => {
  const html = await buildHtaccess({
    env: FAKE_ENV,
    createSupabaseClient: fakeHtaccessClient({ settings: { default_language: "en", default_robots: "noindex, nofollow" } }),
  });
  assert.match(html, /^Header set X-Robots-Tag "noindex, nofollow"$/m);
});

// Performance (2026-12-01 audit): cache headers and compression.

test("sets a short/revalidate Cache-Control on HTML, inside a mod_headers guard", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.match(html, /<IfModule mod_headers\.c>/);
  assert.match(html, /<FilesMatch "\\\.html\$">/);
  assert.match(html, /Header set Cache-Control "public, max-age=0, must-revalidate"/);
});

test("enables gzip/deflate compression for text-based types, inside a mod_deflate guard", async () => {
  const html = await buildHtaccess({ env: {} });
  assert.match(html, /<IfModule mod_deflate\.c>/);
  assert.match(html, /AddOutputFilterByType DEFLATE[^"]*text\/html/);
});

test("does NOT apply the year-long immutable cache to HTML by extension (that belongs only to the hashed asset directories)", async () => {
  const html = await buildHtaccess({ env: {} });
  const immutableLines = html.split("\n").filter((l) => l.includes("max-age=31536000"));
  assert.equal(immutableLines.length, 0, "the root .htaccess must not immutably cache anything by extension — see writeAssetCacheHtaccess()");
});

test("writeAssetCacheHtaccess: writes a one-year immutable Cache-Control into each existing target directory, skips missing ones", () => {
  const work = mkdtempSync(path.join(tmpdir(), "asset-cache-htaccess-"));
  try {
    const nextStatic = path.join(work, "_next", "static");
    const img = path.join(work, "_img");
    const missing = path.join(work, "does-not-exist");
    mkdirSync(nextStatic, { recursive: true });
    mkdirSync(img, { recursive: true });

    writeAssetCacheHtaccess({ dirs: [nextStatic, img, missing] });

    for (const dir of [nextStatic, img]) {
      const content = readFileSync(path.join(dir, ".htaccess"), "utf8");
      assert.match(content, /Cache-Control "public, max-age=31536000, immutable"/);
    }
    assert.equal(existsSync(path.join(missing, ".htaccess")), false, "must not create the missing directory just to write into it");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
