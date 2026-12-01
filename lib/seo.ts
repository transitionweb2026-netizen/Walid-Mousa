import { locales, defaultLocale, type Locale } from "@/lib/i18n";

/**
 * Absolute site origin — shared by sitemap.ts, robots.ts, layout metadata and
 * JSON-LD. Confirmed production domain (2026-11-30): non-www is canonical,
 * www redirects to it (see the www->apex rule in
 * scripts/build-static-export.mjs's generated .htaccess).
 */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://dr-waleedmoussa.com";

/**
 * Builds the canonical + hreflang `alternates` block for one page, given its
 * path relative to the locale root (e.g. "" for home, "about" for /about).
 */
export function buildAlternates(locale: Locale, path: string) {
  const suffix = path ? `/${path}` : "";
  const languages = Object.fromEntries(locales.map((loc) => [loc, `/${loc}${suffix}`]));

  return {
    canonical: `/${locale}${suffix}`,
    languages: { ...languages, "x-default": `/${defaultLocale}${suffix}` },
  };
}
