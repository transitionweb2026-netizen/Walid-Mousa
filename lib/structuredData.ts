import { SITE_URL } from "@/lib/seo";
import type { Locale } from "@/lib/i18n";
import type { SiteBranding, ContactInfo } from "@/lib/cms/publicSettings";
import type { SocialLink } from "@/data/contact";
import type { ArticleItem } from "@/data/articles";
import type { VideoItem } from "@/data/videos";
import type { FaqItem } from "@/data/faq";
import type { ItemSeo } from "@/lib/cms/publicSeo";
import type { Localized } from "@/lib/types";

/**
 * Pure builders for the schema.org nodes the spec asks for — Physician,
 * MedicalOrganization, WebSite, WebPage, BreadcrumbList and Article. Every
 * value comes from already-fetched CMS data (site_settings, contact_settings,
 * page content) — nothing here is invented or hardcoded.
 */

function origin(url: string): string {
  return (url || SITE_URL).replace(/\/+$/, "");
}

function absoluteUrl(base: string, path: string): string {
  const root = origin(base);
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

export function buildPhysicianJsonLd(branding: SiteBranding, contact: ContactInfo, locale: Locale, address?: Localized) {
  const site = origin(branding.websiteUrl);
  return {
    "@type": "Physician",
    "@id": `${site}/#physician`,
    name: branding.name[locale],
    description: branding.credentials[locale],
    medicalSpecialty: branding.specialty[locale],
    url: absoluteUrl(site, `/${locale}`),
    image: branding.logo?.src || undefined,
    telephone: contact.phone || undefined,
    email: contact.email || undefined,
    address: address?.[locale] ? { "@type": "PostalAddress", streetAddress: address[locale] } : undefined,
  };
}

/**
 * A separate `Person` node for the doctor himself, distinct from
 * `Physician` (which describes his medical practice/service) — Google's
 * structured-data guidance treats these as different entities: `Person`
 * for "who he is," `Physician` for "the medical business." `@id` lets other
 * nodes (e.g. Physician.worksFor, or a future founder/author reference)
 * point at this same entity instead of repeating its fields.
 */
export function buildPersonJsonLd(branding: SiteBranding, locale: Locale) {
  const site = origin(branding.websiteUrl);
  return {
    "@type": "Person",
    "@id": `${site}/#person`,
    name: branding.name[locale],
    jobTitle: branding.credentials[locale] || undefined,
    description: branding.specialty[locale] || undefined,
    image: branding.logo?.src || undefined,
    url: absoluteUrl(site, `/${locale}`),
    worksFor: { "@id": `${site}/#organization` },
  };
}

export function buildMedicalOrganizationJsonLd(
  branding: SiteBranding,
  contact: ContactInfo,
  locale: Locale,
  socialLinks: SocialLink[] = [],
  address?: Localized
) {
  const site = origin(branding.websiteUrl);
  return {
    "@type": "MedicalOrganization",
    "@id": `${site}/#organization`,
    name: branding.orgName[locale],
    url: site,
    logo: branding.logo?.src || undefined,
    image: branding.logo?.src || undefined,
    telephone: contact.phone || undefined,
    email: contact.email || undefined,
    address: address?.[locale] ? { "@type": "PostalAddress", streetAddress: address[locale] } : undefined,
    sameAs: socialLinks.length > 0 ? socialLinks.map((s) => s.href) : undefined,
  };
}

export function buildWebSiteJsonLd(branding: SiteBranding, locale: Locale) {
  const site = origin(branding.websiteUrl);
  return {
    "@type": "WebSite",
    "@id": `${site}/#website`,
    name: branding.orgName[locale],
    url: site,
    inLanguage: locale,
  };
}

/**
 * `siteUrl` defaults to the build-time SITE_URL fallback — pass the live
 * `branding.websiteUrl` when the caller already has it in scope (see
 * app/[locale]/articles/page.tsx) so this stays consistent with the
 * admin-editable Website Settings value instead of silently diverging from it.
 */
export function buildWebPageJsonLd(opts: { locale: Locale; path: string; name: string; description?: string; siteUrl?: string }) {
  const base = opts.siteUrl || SITE_URL;
  const url = absoluteUrl(base, `/${opts.locale}${opts.path ? `/${opts.path}` : ""}`);
  return {
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: opts.name,
    description: opts.description || undefined,
    inLanguage: opts.locale,
    isPartOf: { "@id": `${origin(base)}/#website` },
  };
}

export function buildBreadcrumbJsonLd(items: { name: string; url: string }[]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function buildArticleJsonLd(opts: {
  locale: Locale;
  article: ArticleItem;
  seo?: ItemSeo | null;
  authorName: string;
  siteUrl?: string;
  /** Locale-relative path (no leading slash) this node's `@id`/`mainEntityOfPage` point at. Defaults to the articles listing page, for the aggregate JSON-LD rendered there; the per-article page passes its own `articles/<slug>` path instead. */
  path?: string;
}) {
  const { locale, article, seo, authorName, siteUrl, path = "articles" } = opts;
  const base = siteUrl || SITE_URL;
  const pageUrl = absoluteUrl(base, `/${locale}/${path}`);
  const headline = (seo?.title[locale] || article.title[locale]) as string;
  const description = (seo?.description[locale] || article.excerpt[locale]) as string | undefined;
  const image = seo?.ogImage || article.image.src;
  return {
    "@type": "Article",
    "@id": `${pageUrl}#article-${article.slug}`,
    headline,
    description: description || undefined,
    image: image ? [image] : undefined,
    author: { "@type": "Person", name: authorName },
    publisher: { "@id": `${origin(base)}/#organization` },
    datePublished: article.date,
    mainEntityOfPage: pageUrl,
    inLanguage: locale,
    articleSection: article.category[locale] || undefined,
  };
}

/**
 * Returns null (render nothing) rather than an empty FAQPage when there are
 * no active FAQs for this scope — an FAQPage with zero questions is invalid
 * structured data, not just unhelpful.
 */
export function buildFaqPageJsonLd(faqs: FaqItem[], locale: Locale) {
  if (faqs.length === 0) return null;
  return {
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question[locale],
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer[locale],
      },
    })),
  };
}

/**
 * VideoItem.duration is stored as a display label ("mm:ss" or "h:mm:ss"),
 * but schema.org's VideoObject.duration requires ISO 8601 ("PT5M30S") —
 * returns undefined for anything that doesn't parse rather than emitting an
 * invalid value.
 */
function toIsoDuration(label: string | undefined): string | undefined {
  if (!label) return undefined;
  const parts = label.split(":").map((p) => Number.parseInt(p, 10));
  if (parts.some((p) => Number.isNaN(p)) || parts.length === 0 || parts.length > 3) return undefined;
  const [h, m, s] = parts.length === 3 ? parts : parts.length === 2 ? [0, parts[0], parts[1]] : [0, 0, parts[0]];
  if (h === 0 && m === 0 && s === 0) return undefined;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${s ? `${s}S` : ""}`;
}

/**
 * One VideoObject per video, all sharing the /videos listing page's own
 * URL as `@id`/the implicit page context — there's no dedicated per-video
 * route (videos play inline, in a modal, not at their own URL). This is
 * standard, valid practice for a video LISTING page specifically (unlike
 * Article, schema.org's VideoObject doesn't presume the described entity
 * has its own canonical page — `embedUrl`/`contentUrl` are the entity's
 * real locations, not the page the JSON-LD is attached to).
 */
export function buildVideoObjectJsonLd(video: VideoItem, locale: Locale, siteUrl?: string) {
  const base = siteUrl || SITE_URL;
  const thumbnailUrl = video.thumbnail.src.startsWith("http") ? video.thumbnail.src : absoluteUrl(base, video.thumbnail.src);
  return {
    "@type": "VideoObject",
    "@id": `${absoluteUrl(base, `/${locale}/videos`)}#video-${video.slug}`,
    name: video.title[locale],
    description: video.description[locale] || video.title[locale],
    thumbnailUrl: [thumbnailUrl],
    uploadDate: video.publishedAt,
    duration: toIsoDuration(video.duration),
    embedUrl: video.youtubeId ? `https://www.youtube.com/embed/${video.youtubeId}` : undefined,
    contentUrl: video.fileUrl || undefined,
    inLanguage: locale,
  };
}
