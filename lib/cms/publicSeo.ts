import "server-only";
import type { Metadata } from "next";
import { getPublicClient } from "./publicClient";
import { getSiteBranding } from "./publicSettings";
import { buildAlternates } from "@/lib/seo";
import type { Locale } from "@/lib/i18n";
import type { Localized } from "@/lib/types";

/**
 * Merges a page's / content item's CMS SEO row over sensible defaults and
 * returns a Next.js `Metadata` object. Falls back to the given title/
 * description when Supabase is unconfigured or a row is empty.
 */

interface SeoInput {
  locale: Locale;
  path: string; // "" | "about" | "services/#..." etc — locale-relative, no leading slash
  fallbackTitle: string;
  fallbackDescription: string;
}

function mediaUrl(row: { external_url: string | null; bucket_id: string | null; storage_path: string | null } | null): string | undefined {
  if (!row) return undefined;
  if (row.external_url) return row.external_url;
  if (row.bucket_id && row.storage_path && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${row.bucket_id}/${row.storage_path}`;
  }
  return undefined;
}

const pick = (loc: Locale, en: string | null | undefined, ar: string | null | undefined) => (loc === "ar" ? ar : en) || undefined;

async function ogImageUrl(supabase: NonNullable<Awaited<ReturnType<typeof getPublicClient>>>, id: string | null | undefined): Promise<string | undefined> {
  if (!id) return undefined;
  const { data } = await supabase.from("media").select("external_url, bucket_id, storage_path").eq("id", id).maybeSingle();
  return mediaUrl(data ?? null);
}

export async function buildPageMetadata(input: SeoInput): Promise<Metadata> {
  const { locale, path, fallbackTitle, fallbackDescription } = input;
  const base: Metadata = {
    title: fallbackTitle,
    description: fallbackDescription,
    alternates: buildAlternates(locale, path),
  };

  const supabase = await getPublicClient();
  if (!supabase) return base;

  try {
    const { data: page } = await supabase.from("pages").select("id").eq("slug", path).maybeSingle();
    if (!page) return base;
    const { data: seo } = await supabase.from("page_seo").select("*").eq("page_id", page.id).maybeSingle();
    if (!seo) return base;

    const branding = await getSiteBranding();
    const title = pick(locale, seo.seo_title_en, seo.seo_title_ar) ?? fallbackTitle;
    const description = pick(locale, seo.meta_description_en, seo.meta_description_ar) ?? fallbackDescription;
    const ogTitle = pick(locale, seo.og_title_en, seo.og_title_ar) ?? title;
    const ogDescription = pick(locale, seo.og_description_en, seo.og_description_ar) ?? description;
    const [og, tw] = await Promise.all([ogImageUrl(supabase, seo.og_image_id), ogImageUrl(supabase, seo.twitter_image_id)]);
    const ogImage = og ?? branding.defaultOgImage ?? undefined;

    return {
      title,
      description,
      alternates: { ...buildAlternates(locale, path), canonical: seo.canonical_url || buildAlternates(locale, path).canonical },
      robots: { index: seo.is_indexed, follow: seo.is_followed },
      openGraph: { title: ogTitle, description: ogDescription, images: ogImage ? [ogImage] : undefined },
      twitter: {
        card: "summary_large_image",
        title: pick(locale, seo.twitter_title_en, seo.twitter_title_ar) ?? ogTitle,
        description: pick(locale, seo.twitter_description_en, seo.twitter_description_ar) ?? ogDescription,
        images: tw ? [tw] : ogImage ? [ogImage] : undefined,
      },
    };
  } catch (e) {
    console.error("[cms] buildPageMetadata failed:", e);
    return base;
  }
}

/** Per-item SEO (condition / treatment / surgery / article) for OG tags. */
export interface ItemSeo {
  title: Localized;
  description: Localized;
  canonical: string | null;
  ogImage: string | null;
  isIndexed: boolean;
  isFollowed: boolean;
}
export async function getItemSeo(
  table: "condition_seo" | "treatment_seo" | "surgery_seo" | "article_seo",
  fkColumn: string,
  id: string
): Promise<ItemSeo | null> {
  const supabase = await getPublicClient();
  if (!supabase) return null;
  try {
    const { data } = await supabase.from(table).select("*").eq(fkColumn, id).maybeSingle();
    if (!data) return null;
    const og = await ogImageUrl(supabase, data.og_image_id);
    return {
      title: { en: data.seo_title_en ?? "", ar: data.seo_title_ar ?? "" },
      description: { en: data.meta_description_en ?? "", ar: data.meta_description_ar ?? "" },
      canonical: data.canonical_url ?? null,
      ogImage: og ?? null,
      isIndexed: data.is_indexed,
      isFollowed: data.is_followed,
    };
  } catch (e) {
    console.error(`[cms] getItemSeo(${table}) failed:`, e);
    return null;
  }
}

const ITEM_SEO_FK: Record<"condition_seo" | "treatment_seo" | "surgery_seo" | "article_seo", string> = {
  condition_seo: "condition_id",
  treatment_seo: "treatment_id",
  surgery_seo: "surgery_id",
  article_seo: "article_id",
};

/**
 * Metadata for a single condition / treatment / surgery / article detail
 * page — merges that item's `*_seo` row (edited in the admin SEO screens,
 * previously collected but never rendered anywhere) over the item's own
 * title/description as the fallback. Mirrors `buildPageMetadata` above but
 * keyed by item id instead of a page slug.
 */
export async function buildItemMetadata(input: {
  locale: Locale;
  path: string; // locale-relative, no leading slash, e.g. "surgeries/<slug>"
  table: "condition_seo" | "treatment_seo" | "surgery_seo" | "article_seo";
  itemId: string;
  fallbackTitle: string;
  fallbackDescription: string;
  fallbackImage?: string;
}): Promise<Metadata> {
  const { locale, path, table, itemId, fallbackTitle, fallbackDescription, fallbackImage } = input;
  const base: Metadata = {
    title: fallbackTitle,
    description: fallbackDescription,
    alternates: buildAlternates(locale, path),
    openGraph: {
      title: fallbackTitle,
      description: fallbackDescription,
      images: fallbackImage ? [fallbackImage] : undefined,
    },
  };

  const seo = await getItemSeo(table, ITEM_SEO_FK[table], itemId);
  if (!seo) return base;

  const title = pick(locale, seo.title.en, seo.title.ar) ?? fallbackTitle;
  const description = pick(locale, seo.description.en, seo.description.ar) ?? fallbackDescription;
  const image = seo.ogImage ?? fallbackImage;

  return {
    title,
    description,
    alternates: { ...buildAlternates(locale, path), canonical: seo.canonical || buildAlternates(locale, path).canonical },
    robots: { index: seo.isIndexed, follow: seo.isFollowed },
    openGraph: { title, description, images: image ? [image] : undefined },
    twitter: { card: "summary_large_image", title, description, images: image ? [image] : undefined },
  };
}

/** Batched per-article SEO overrides, keyed by article id — used for Article JSON-LD on the articles page. */
export async function getArticleSeoMap(articleIds: string[]): Promise<Map<string, ItemSeo>> {
  const map = new Map<string, ItemSeo>();
  if (articleIds.length === 0) return map;
  const supabase = await getPublicClient();
  if (!supabase) return map;
  try {
    const { data } = await supabase.from("article_seo").select("*").in("article_id", articleIds);
    if (!data) return map;
    for (const row of data) {
      const og = await ogImageUrl(supabase, row.og_image_id);
      map.set(row.article_id, {
        title: { en: row.seo_title_en ?? "", ar: row.seo_title_ar ?? "" },
        description: { en: row.meta_description_en ?? "", ar: row.meta_description_ar ?? "" },
        canonical: row.canonical_url ?? null,
        ogImage: og ?? null,
        isIndexed: row.is_indexed,
        isFollowed: row.is_followed,
      });
    }
  } catch (e) {
    console.error("[cms] getArticleSeoMap failed:", e);
  }
  return map;
}
