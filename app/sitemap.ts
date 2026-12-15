import type { MetadataRoute } from "next";
import { locales, defaultLocale } from "@/lib/i18n";
import { SITE_URL } from "@/lib/seo";
import { getPublicClient } from "@/lib/cms/publicClient";
import { getSiteBranding } from "@/lib/cms/publicSettings";
import { getConditions, getSpecialties, getSurgeries, getArticles } from "@/lib/cms/publicContent";

const FALLBACK_PATHS = ["", "about", "services", "videos", "articles", "contact"];

// A page hidden from search (page_seo.is_indexed = false) or a status-code
// change in `redirects` must appear without a rebuild — same reasoning as
// `[locale]/layout.tsx`'s `force-dynamic` (see that file — this exact line is
// patched out for the static export build the same way).
export const dynamic = "force-dynamic";

/**
 * Dynamic sitemap — reads `pages` + `page_seo` from Supabase so a page an
 * admin sets to noindex (or renames) drops out automatically; falls back to
 * the fixed 6-route list when Supabase is unconfigured/unreachable. Every
 * condition / treatment / surgery / article also has its own real route
 * (app/[locale]/{conditions,treatments,surgeries,articles}/[slug]) now, so
 * those are listed too — each item's own `*_seo.is_indexed` (surfaced via
 * `buildItemMetadata`) still governs whether it's actually indexed; this
 * sitemap only helps it get crawled.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [pageEntries, itemEntries, branding] = await Promise.all([getPageEntries(), getItemEntries(), getSiteBranding()]);
  const entries = [...pageEntries, ...itemEntries];
  // Prefer the live, admin-editable website_url over the build-time
  // SITE_URL fallback, consistent with canonical/OG/JSON-LD elsewhere.
  const site = (branding.websiteUrl || SITE_URL).replace(/\/+$/, "");
  return locales.flatMap((locale) =>
    entries.map(({ path, lastModified }) => ({
      url: `${site}/${locale}${path ? `/${path}` : ""}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: path === "" ? 1 : 0.8,
      alternates: {
        languages: {
          ...Object.fromEntries(locales.map((l) => [l, `${site}/${l}${path ? `/${path}` : ""}`])),
          "x-default": `${site}/${defaultLocale}${path ? `/${path}` : ""}`,
        },
      },
    }))
  );
}

async function getPageEntries(): Promise<{ path: string; lastModified: Date }[]> {
  const fallback = FALLBACK_PATHS.map((path) => ({ path, lastModified: new Date() }));
  const supabase = await getPublicClient();
  if (!supabase) return fallback;
  try {
    const { data: pages } = await supabase.from("pages").select("id, slug, updated_at");
    if (!pages || pages.length === 0) return fallback;
    const { data: seoRows } = await supabase.from("page_seo").select("page_id, is_indexed");
    const indexed = new Map((seoRows ?? []).map((r) => [r.page_id, r.is_indexed]));
    return pages
      .filter((p) => indexed.get(p.id) !== false)
      .map((p) => ({ path: p.slug, lastModified: new Date(p.updated_at) }));
  } catch (e) {
    console.error("[cms] sitemap failed:", e);
    return fallback;
  }
}

/** One URL per condition / treatment / surgery / article — same getters the
 * pages themselves use, so this list always matches what's actually routable. */
async function getItemEntries(): Promise<{ path: string; lastModified: Date }[]> {
  const now = new Date();
  try {
    const [conditions, specialties, surgeries, articles] = await Promise.all([
      getConditions(),
      getSpecialties(),
      getSurgeries(),
      getArticles(),
    ]);
    const treatmentSlugs = specialties.flatMap((s) => s.treatments.map((t) => t.slug));
    return [
      ...conditions.map((c) => ({ path: `conditions/${c.slug}`, lastModified: now })),
      ...treatmentSlugs.map((slug) => ({ path: `treatments/${slug}`, lastModified: now })),
      ...surgeries.map((s) => ({ path: `surgeries/${s.slug}`, lastModified: now })),
      ...articles.map((a) => ({ path: `articles/${a.slug}`, lastModified: new Date(a.date) })),
    ];
  } catch (e) {
    console.error("[cms] sitemap item entries failed:", e);
    return [];
  }
}
