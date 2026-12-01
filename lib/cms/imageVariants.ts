// Shared manifest reader for components that need multi-format (AVIF/WebP)
// <picture> markup directly — currently just Hero.tsx, which needs real
// art-direction (a different image per breakpoint) and format fallback,
// neither of which next/image's single-format custom loader (imageLoader.ts)
// can express on its own.
//
// Reads the same generated data module imageLoader.ts does (see
// scripts/optimize-images.mjs's writeGeneratedManifestModule()) rather than
// the filesystem directly — not just for consistency, but because Hero.tsx
// is reachable from every page, and a stray Node API here risks the exact
// client-bundling failure the loader itself had to be rewritten to avoid
// (see imageLoader.ts's header comment).
//
// Returns null when there's no entry for this src — true on the Vercel
// build (scripts/optimize-images.mjs never runs there, so the generated
// module stays the committed empty placeholder) and for any image
// optimization skipped/failed for. Callers fall back to plain next/image in
// that case, which still renders correctly (just without hand-rolled art
// direction).
import { imageManifest } from "./imageManifest.generated";

export interface ManifestVariant {
  format: "avif" | "webp" | "jpg";
  width: number;
  path: string;
}
type Manifest = Record<string, { hash: string; width: number; height: number; variants: ManifestVariant[] }>;

export interface ImageVariants {
  avifSrcSet: string;
  webpSrcSet: string;
  jpgSrcSet: string;
  /** A single mid-size JPEG, for the plain <img> fallback's bare `src`. */
  fallbackSrc: string;
}

function toSrcSet(variants: ManifestVariant[], format: ManifestVariant["format"]): string {
  return variants
    .filter((v) => v.format === format)
    .sort((a, b) => a.width - b.width)
    .map((v) => `${v.path} ${v.width}w`)
    .join(", ");
}

export function getImageVariants(src: string): ImageVariants | null {
  const entry = (imageManifest as unknown as Manifest)[src];
  if (!entry) return null;
  const jpgVariants = entry.variants.filter((v) => v.format === "jpg").sort((a, b) => a.width - b.width);
  if (jpgVariants.length === 0) return null;
  const mid = jpgVariants[Math.floor(jpgVariants.length / 2)];
  return {
    avifSrcSet: toSrcSet(entry.variants, "avif"),
    webpSrcSet: toSrcSet(entry.variants, "webp"),
    jpgSrcSet: toSrcSet(jpgVariants, "jpg"),
    fallbackSrc: mid.path,
  };
}
