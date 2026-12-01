// next/image custom loader for the static export (wired in next.config.ts
// only when STATIC_EXPORT=1 — the Vercel build keeps Next's default
// Optimization API, which this loader intentionally never touches).
//
// Must be free of Node-only APIs: Next bundles a custom loader for the
// CLIENT too (next/image can call it client-side, e.g. on a responsive
// re-render), and Turbopack hard-fails the whole build if a client chunk
// ends up importing something like `node:fs` (confirmed empirically
// 2026-12-01 — not a lint warning, a build panic). That's why this reads
// imageManifest — a plain generated data module, not a runtime file read —
// see scripts/optimize-images.mjs's writeGeneratedManifestModule().
//
// A loader is also a synchronous, pure function; the actual variant files
// already exist by the time this runs regardless, since
// scripts/optimize-images.mjs generates them before `next build` starts.
//
// Falls back to the original `src` unchanged whenever a URL isn't in the
// manifest (not a remote CMS image, or optimization skipped/failed for it)
// — an image that isn't optimized still renders, just without a srcset.
import { imageManifest } from "./imageManifest.generated";

export default function imageLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  const entry = (imageManifest as unknown as Record<string, { variants: { format: string; width: number; path: string }[] }>)[src];
  if (!entry) return src;
  const webpVariants = entry.variants.filter((v) => v.format === "webp").sort((a, b) => a.width - b.width);
  if (webpVariants.length === 0) return src;
  const match = webpVariants.find((v) => v.width >= width) ?? webpVariants[webpVariants.length - 1];
  return match.path;
}
