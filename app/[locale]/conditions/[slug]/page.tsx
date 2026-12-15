import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale, locales, defaultLocale, type Locale } from "@/lib/i18n";
import { getConditions } from "@/lib/cms/publicContent";
import { buildItemMetadata } from "@/lib/cms/publicSeo";
import { getSiteBranding } from "@/lib/cms/publicSettings";
import { conditionToDetail } from "@/lib/careAdapters";
import { navigationItems } from "@/data/navigation";
import { siteContent } from "@/data/site";
import { JsonLd } from "@/components/seo/JsonLd";
import { buildWebPageJsonLd, buildBreadcrumbJsonLd } from "@/lib/structuredData";
import { CareDetailPage } from "@/components/cards/CareDetailPage";

export async function generateStaticParams() {
  const conditions = await getConditions();
  return locales.flatMap((locale) => conditions.map((c) => ({ locale, slug: c.slug })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale: Locale = isLocale(raw) ? raw : defaultLocale;
  const condition = (await getConditions()).find((c) => c.slug === slug);
  if (!condition) return {};

  return buildItemMetadata({
    locale,
    path: `conditions/${slug}`,
    table: "condition_seo",
    itemId: condition.id,
    fallbackTitle: condition.title[locale],
    fallbackDescription: condition.description[locale],
    fallbackImage: condition.image.src,
  });
}

export default async function ConditionDetailPage({ params }: PageProps<"/[locale]/conditions/[slug]">) {
  const { locale: raw, slug } = await params;
  if (!isLocale(raw)) notFound();
  const locale = raw;

  const [conditions, branding] = await Promise.all([getConditions(), getSiteBranding()]);
  const condition = conditions.find((c) => c.slug === slug);
  if (!condition) notFound();

  const nav = navigationItems.find((n) => n.key === "services");

  return (
    <>
      <JsonLd
        data={[
          buildWebPageJsonLd({
            locale,
            path: `conditions/${slug}`,
            name: condition.title[locale],
            description: condition.description[locale],
            siteUrl: branding.websiteUrl,
          }),
          buildBreadcrumbJsonLd([
            { name: navigationItems[0].label[locale], url: `${branding.websiteUrl}/${locale}` },
            { name: nav?.label[locale] ?? condition.title[locale], url: `${branding.websiteUrl}/${locale}/services` },
            { name: condition.title[locale], url: `${branding.websiteUrl}/${locale}/conditions/${slug}` },
          ]),
        ]}
      />
      <CareDetailPage
        item={conditionToDetail(condition)}
        locale={locale}
        backHref={`/${locale}/services#specialty-${condition.slug}`}
        backLabel={siteContent.actions.exploreTreatments}
      />
    </>
  );
}
