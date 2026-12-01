import path from "node:path";
import type { NextConfig } from "next";

// next/image only renders remote hosts explicitly allow-listed here. Unsplash
// backs the original placeholder imagery; YouTube backs video thumbnails; the
// Supabase Storage host (derived from NEXT_PUBLIC_SUPABASE_URL) is where every
// image uploaded through the CMS is served from.
const supabaseHostname = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : undefined;

// Set by scripts/build-static-export.mjs only — the normal `next build` used
// for the Vercel (admin + dynamic) deployment never sets this.
const isStaticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(isStaticExport ? { output: "export" as const } : {}),
  ...(isStaticExport
    ? {
        // scripts/build-static-export.mjs renames app/admin out of the route
        // tree for this build, but Next's own build-time typecheck still
        // walks the whole project (not just the active routes) and chokes on
        // admin-support modules (components/admin/*, lib/cms/admin*.ts) that
        // import from the now-missing `@/app/admin/...` path. That's a build
        // artifact, not a real error — `npx tsc --noEmit` against the
        // UNMODIFIED tree is what actually guards correctness.
        typescript: { ignoreBuildErrors: true },
      }
    : {}),
  images: {
    // The static export has no server to run Next's built-in Optimization
    // API, so it needs a custom loader instead of the default one — NOT
    // `unoptimized: true` (which would mean every image ships at its full
    // original resolution, with no srcset at all: see the 2026-12-01
    // performance audit). lib/cms/imageLoader.ts reads the manifest
    // scripts/optimize-images.mjs writes BEFORE this build runs, handing
    // back already-generated WebP variant paths. The Vercel build is
    // unaffected — it keeps Next's own on-demand Optimization API.
    ...(isStaticExport
      ? { loader: "custom" as const, loaderFile: "./lib/cms/imageLoader.ts" }
      : {}),
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "img.youtube.com" },
      { protocol: "https", hostname: "i.ytimg.com" },
      // Any Supabase project's public storage — independent of whichever
      // NEXT_PUBLIC_SUPABASE_URL was set when this build ran.
      { protocol: "https", hostname: "**.supabase.co", pathname: "/storage/v1/object/public/**" },
      ...(supabaseHostname
        ? [
            {
              protocol: "https" as const,
              hostname: supabaseHostname,
              pathname: "/storage/v1/object/public/**",
            },
          ]
        : []),
    ],
  },
  turbopack: {
    // Pin the workspace root to THIS project. The parent Desktop folder
    // contains its own package.json and sibling projects carry lockfiles —
    // without this, Turbopack walks up and adopts the wrong workspace root.
    root: path.resolve(__dirname),
  },
  // Same reasoning for the production build's file-tracing root.
  outputFileTracingRoot: path.resolve(__dirname),
};

export default nextConfig;
