// Builds the public-only static export used by the Hostinger deployment.
//
// Next's `output: 'export'` fails the whole build if ANY route in the app
// uses Server Actions, cookies()/headers(), or Middleware/Proxy. app/admin
// uses Server Actions everywhere, and proxy.ts is Middleware — both are
// renamed out of the way for this one build using Next's own "private
// folder" convention (an `_`-prefixed folder is excluded from routing) and
// restored afterward no matter how the build ends.
//
// Run via `npm run build:export`. Requires NEXT_PUBLIC_SUPABASE_URL,
// NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (the last one
// only to read `redirects`/`site_settings` for the generated .htaccess below
// — it never ends up in the exported output).
//
// Pure/exported functions here are covered by scripts/build-static-export.test.mjs
// — the bottom `if (isMain)` guard keeps `main()` from running just because a
// test imports this module.
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { optimizeImages, copyImageCacheToOut } from "./optimize-images.mjs";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const adminDir = path.join(root, "app", "admin");
const adminHiddenDir = path.join(root, "app", "_admin");
const proxyFile = path.join(root, "proxy.ts");
const proxyBackup = path.join(root, "proxy.ts.bak");
const outDir = path.join(root, "out");

// `export const dynamic = "..."` is parsed statically by Next, not evaluated
// — it can't be a conditional expression. So instead of a flag, these exact
// files/lines are patched out for the export build and restored after,
// mirroring the admin/proxy rename below. Keep this list in sync with any
// new `force-dynamic` route.
const DYNAMIC_LINE = 'export const dynamic = "force-dynamic";';
const FORCE_DYNAMIC_FILES = [
  path.join(root, "app", "[locale]", "layout.tsx"),
  path.join(root, "app", "sitemap.ts"),
  path.join(root, "app", "robots.ts"),
];

/**
 * Refuses to build when Supabase isn't actually reachable, instead of
 * silently exporting the bundled /data/*.ts fallback content as if it were
 * real (lib/cms/publicClient.ts's fallback is correct for local dev and the
 * Vercel build — self-healing on the next request — but would otherwise get
 * baked into a static deploy and overwrite good live content).
 *
 * Checks `site_settings` specifically, not a content collection: it's a
 * singleton (`id = true`) seeded once in SETUP.md, so it's never legitimately
 * empty on a configured, reachable project — unlike e.g. `articles`, which
 * can validly have zero rows if the doctor just hasn't published any yet.
 * That distinction is the point: empty content must still export; an
 * unreachable/unconfigured backend must not.
 *
 * `env`/`createSupabaseClient` are injectable for
 * scripts/build-static-export.test.mjs — real callers use the defaults.
 */
export async function preflightCheckSupabase({ env = process.env, createSupabaseClient = createClient } = {}) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  const missing = [
    !url && "NEXT_PUBLIC_SUPABASE_URL",
    !anonKey && "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    !serviceKey && "SUPABASE_SERVICE_ROLE_KEY",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `[preflight] missing required env var(s): ${missing.join(", ")} — refusing to export (would silently ship fallback content as if it were real).`
    );
  }

  const supabase = createSupabaseClient(url, anonKey);
  const { data, error } = await supabase.from("site_settings").select("id").eq("id", true).maybeSingle();
  if (error) {
    throw new Error(`[preflight] Supabase query failed: ${error.message} — refusing to export possibly-stale fallback content.`);
  }
  if (!data) {
    throw new Error(
      "[preflight] site_settings has no row — the project looks unconfigured/unseeded, not just empty. Refusing to export fallback content as if it were real."
    );
  }
}

/**
 * Refuses to build if NEXT_PUBLIC_SITE_URL isn't explicitly set, instead of
 * silently falling back to lib/seo.ts's bundled default — that default is
 * fine for local dev and the Vercel build (not yet in front of real
 * visitors on a confirmed domain), but baking it into a static export would
 * ship wrong canonical/hreflang/OG/sitemap URLs as if they were correct.
 * The final production domain hasn't been confirmed yet (2026-11-30 domain
 * audit) — this does not guess at or validate WHICH domain is right, only
 * that whoever runs this build has explicitly supplied one.
 *
 * `env` is injectable for scripts/build-static-export.test.mjs.
 */
export function preflightCheckSiteUrl({ env = process.env } = {}) {
  const url = env.NEXT_PUBLIC_SITE_URL;
  if (!url) {
    throw new Error(
      "[preflight] NEXT_PUBLIC_SITE_URL is not set — refusing to export using lib/seo.ts's bundled fallback as if it were the confirmed production domain. Set it explicitly once the domain is confirmed."
    );
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`[preflight] NEXT_PUBLIC_SITE_URL is not a valid absolute URL: ${JSON.stringify(url)}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`[preflight] NEXT_PUBLIC_SITE_URL must be an http(s) URL, got: ${JSON.stringify(url)}`);
  }
}

export function hide() {
  if (existsSync(adminDir)) renameSync(adminDir, adminHiddenDir);
  if (existsSync(proxyFile)) renameSync(proxyFile, proxyBackup);
  for (const file of FORCE_DYNAMIC_FILES) {
    const original = readFileSync(file, "utf8");
    if (!original.includes(DYNAMIC_LINE)) {
      throw new Error(`[build:export] expected to find ${JSON.stringify(DYNAMIC_LINE)} in ${file} — update FORCE_DYNAMIC_FILES/DYNAMIC_LINE.`);
    }
    writeFileSync(`${file}.orig`, original, "utf8");
    // `output: 'export'` wants an explicit "force-static" on these routes —
    // just removing the line isn't enough for sitemap.ts/robots.ts.
    writeFileSync(file, original.replace(DYNAMIC_LINE, 'export const dynamic = "force-static";'), "utf8");
  }
}

export function restore() {
  if (existsSync(adminHiddenDir)) renameSync(adminHiddenDir, adminDir);
  if (existsSync(proxyBackup)) renameSync(proxyBackup, proxyFile);
  for (const file of FORCE_DYNAMIC_FILES) {
    const backup = `${file}.orig`;
    if (existsSync(backup)) {
      writeFileSync(file, readFileSync(backup, "utf8"), "utf8");
      unlinkSync(backup);
    }
  }
}

/**
 * Builds the .htaccess content (pure string, no filesystem access) so
 * scripts/build-static-export.test.mjs can test the generated rules with
 * an injected fake Supabase client instead of a real one. `writeHtaccess()`
 * below is the real, disk-writing caller.
 *
 * Next's App Router static export writes every route as BOTH a sibling
 * `<route>.html` file AND a same-named directory (holding RSC/client-nav
 * payload files like `en/services/__next.$d$locale/services/__PAGE__.txt`
 * — never an index). Two Apache behaviors collide with that on its own:
 * mod_dir's default DirectorySlash 301s a clean URL like `/en/about` to
 * `/en/about/` just because that directory exists (landing on a directory
 * with no index -> 403), and a naive "serve sibling .html" rewrite that
 * excludes directories (`!-d`) skips itself for every single route, since
 * the directory always exists. `DirectorySlash Off` plus the two rewrite
 * rules below (verified live against production 2026-12-01) replace both
 * with explicit, correct handling in each direction.
 */
export async function buildHtaccess({ env = process.env, createSupabaseClient = createClient } = {}) {
  const lines = [
    "# Generated by scripts/build-static-export.mjs — do not edit by hand.",
    "",
    "# See the long comment on buildHtaccess() in build-static-export.mjs for",
    "# why this is required: every exported route has a same-named directory",
    "# alongside its .html file, which would otherwise make mod_dir redirect",
    "# clean URLs to a directory with no index (403). The rewrite rules below",
    "# handle both directions explicitly instead.",
    "DirectorySlash Off",
    "Options -Indexes",
    "",
    "RewriteEngine On",
    "",
    "# Non-www is canonical (confirmed production domain, 2026-11-30) — redirect",
    "# any www. host to the apex, whatever the actual host turns out to be, so",
    "# this rule doesn't need updating if the domain ever changes again.",
    "RewriteCond %{HTTP_HOST} ^www\\.(.+)$ [NC]",
    "RewriteRule ^ https://%1%{REQUEST_URI} [R=301,L]",
    "",
    "ErrorDocument 404 /404.html",
    "",
    "# A trailing-slash request whose no-slash form has a .html file -> 301 to",
    "# the canonical no-slash form. Deliberately ignores whether a same-named",
    "# directory also exists (it always does, see above) — that directory is",
    "# never a reason to treat the slash form as canonical.",
    "RewriteCond %{DOCUMENT_ROOT}/$1.html -f",
    "RewriteRule ^(.+)/$ /$1 [R=301,L]",
    "",
    "# Next exports clean URLs as sibling .html files (e.g. en/services.html",
    "# for /en/services), not dir/index.html. Serves the .html file even when",
    "# a same-named directory also exists on disk — it always does for every",
    "# route (see above), so excluding directories here would skip this rule",
    "# entirely and fall through to a 403 on every single page.",
    "RewriteCond %{REQUEST_FILENAME} !-f",
    "RewriteCond %{REQUEST_FILENAME}.html -f",
    "RewriteRule ^(.*)$ $1.html [L]",
    "",
    "# HTTP -> HTTPS is already handled upstream, at Hostinger's CDN/edge",
    "# (verified live 2026-12-01: curl -I http://<domain> already returns a",
    "# 301 to https:// before this .htaccess ever runs) — not duplicated",
    "# here, since a second redirect layer risks a loop if that ever changes",
    "# without this file being revisited at the same time.",
    "",
    "# Content-hashed assets (/_next/static/, /_img/) get their own",
    "# directory-scoped .htaccess (see writeAssetCacheHtaccess() below) with",
    "# a one-year immutable Cache-Control — never done here by extension",
    "# (.jpg/.png/etc), which would also match non-hashed static files like",
    "# /icon.png or /brand/logo-*.webp and cache a future legitimate change",
    "# to them for a year.",
    "<IfModule mod_headers.c>",
    "  <FilesMatch \"\\.html$\">",
    "    Header set Cache-Control \"public, max-age=0, must-revalidate\"",
    "  </FilesMatch>",
    "</IfModule>",
    "",
    "<IfModule mod_deflate.c>",
    "  AddOutputFilterByType DEFLATE text/html text/css application/javascript text/javascript application/json image/svg+xml application/xml",
    "</IfModule>",
    "",
  ];

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  let noindexAll = false;

  if (url && serviceKey) {
    const supabase = createSupabaseClient(url, serviceKey);

    const { data: redirects } = await supabase
      .from("redirects")
      .select("from_path, to_path, status_code")
      .eq("is_active", true);
    for (const r of redirects ?? []) {
      const flag = r.status_code === 301 ? "R=301,L" : "R=302,L";
      lines.push(`RewriteRule ^${escapePattern(r.from_path)}$ ${r.to_path} [${flag}]`);
    }

    const { data: settings } = await supabase
      .from("site_settings")
      .select("default_robots, default_language")
      .maybeSingle();
    noindexAll = Boolean(settings?.default_robots?.toLowerCase().includes("noindex"));
    // site_settings.default_language is the single source of truth (admin-
    // editable); "ar" here is only the code-level fallback for when that
    // column is unset — matches lib/i18n.ts's defaultLocale (2026-12-01:
    // Arabic is the default locale sitewide).
    const defaultLocale = settings?.default_language ?? "ar";

    lines.push("");
    lines.push(
      '# Bare "/" -> default locale, no trailing slash (matches the canonical no-slash form above) — proxy.ts does this dynamically, this is the static equivalent.'
    );
    lines.push(`RewriteRule ^$ /${defaultLocale} [R=302,L]`);
  }

  if (noindexAll) {
    lines.push("");
    lines.push("Header set X-Robots-Tag \"noindex, nofollow\"");
  }

  return lines.join("\n") + "\n";
}

export async function writeHtaccess() {
  const content = await buildHtaccess();
  writeFileSync(path.join(outDir, ".htaccess"), content, "utf8");
}

const ASSET_CACHE_HTACCESS =
  '<IfModule mod_headers.c>\n  Header set Cache-Control "public, max-age=31536000, immutable"\n</IfModule>\n';

/**
 * A directory-scoped .htaccess is how Apache cache rules get limited to
 * content-hashed paths without relying on `<If>`/`<LocationMatch>` (the
 * latter isn't even legal inside .htaccess) — placement in the directory
 * IS the scope. Only touches directories that exist; _img/ is absent when
 * optimizeImages() found nothing to optimize (e.g. an empty media library).
 */
export function writeAssetCacheHtaccess({ dirs = [path.join(outDir, "_next", "static"), path.join(outDir, "_img")] } = {}) {
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    writeFileSync(path.join(dir, ".htaccess"), ASSET_CACHE_HTACCESS, "utf8");
  }
}

export function escapePattern(p) {
  // from_path values are simple paths (e.g. "/old-services") — escape regex
  // metacharacters that could appear, keep it a literal match.
  return p.replace(/^\//, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function main() {
  try {
    preflightCheckSiteUrl();
    await preflightCheckSupabase();
  } catch (error) {
    console.error(error.message ?? error);
    process.exit(1);
  }

  // Must finish BEFORE `next build` starts: lib/cms/imageLoader.ts and
  // lib/cms/imageVariants.ts read the manifest this writes, synchronously,
  // while Next renders each page — the files and the manifest both have to
  // already exist by then. Never fails the build over a single broken
  // image (see optimizeImages()'s own per-image error handling) — only
  // over something that stops it running at all.
  try {
    await optimizeImages();
  } catch (error) {
    console.error("[build:export] image optimization step failed:", error.message ?? error);
    process.exit(1);
  }

  const nextBin = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "next.cmd" : "next");

  let buildExitCode = 1;
  try {
    hide();
    // A single pre-quoted command string (not an args array) with shell:true
    // — avoids Node's shell/argv-escaping warning, and .cmd files on Windows
    // need a shell to run at all.
    const result = spawnSync(`"${nextBin}" build`, {
      cwd: root,
      stdio: "inherit",
      shell: true,
      env: { ...process.env, STATIC_EXPORT: "1" },
    });
    buildExitCode = result.status ?? 1;
  } finally {
    restore();
  }

  if (buildExitCode !== 0) {
    console.error("[build:export] next build failed — not writing .htaccess.");
    process.exit(buildExitCode);
  }

  if (!existsSync(outDir)) {
    console.error("[build:export] next build succeeded but out/ is missing — aborting.");
    process.exit(1);
  }

  copyImageCacheToOut();
  writeAssetCacheHtaccess();
  await writeHtaccess();
  console.log("[build:export] done — static site is in out/, including a generated .htaccess.");
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
