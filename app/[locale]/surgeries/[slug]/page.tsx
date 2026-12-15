import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale, locales, defaultLocale, type Locale } from "@/lib/i18n";
import { getSurgeries } from "@/lib/cms/publicContent";
import { buildItemMetadata } from "@/lib/cms/publicSeo";
import { getSiteBranding } from "@/lib/cms/publicSettings";
import { surgeryToDetail } from "@/lib/careAdapters";
import { navigationItems } from "@/data/navigation";
import { siteContent } from "@/data/site";
import { JsonLd } from "@/components/seo/JsonLd";
import { buildWebPageJsonLd, buildBreadcrumbJsonLd } from "@/lib/structuredData";
import { CareDetailPage } from "@/components/cards/CareDetailPage";

export async function generateStaticParams() {
  const surgeries = await getSurgeries();
  return locales.flatMap((locale) => surgeries.map((s) => ({ locale, slug: s.slug })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale: Locale = isLocale(raw) ? raw : defaultLocale;
  const surgery = (await getSurgeries()).find((s) => s.slug === slug);
  if (!surgery) return {};

  return buildItemMetadata({
    locale,
    path: `surgeries/${slug}`,
    table: "surgery_seo",
    itemId: surgery.id,
    fallbackTitle: surgery.title[locale],
    fallbackDescription: surgery.shortDescription[locale],
    fallbackImage: surgery.image.src,
  });
}

export default async function SurgeryDetailPage({ params }: PageProps<"/[locale]/surgeries/[slug]">) {
  const { locale: raw, slug } = await params;
  if (!isLocale(raw)) notFound();
  const locale = raw;

  const [surgeries, branding] = await Promise.all([getSurgeries(), getSiteBranding()]);
  const surgery = surgeries.find((s) => s.slug === slug);
  if (!surgery) notFound();

  const nav = navigationItems.find((n) => n.key === "services");

  return (
    <>
      <JsonLd
        data={[
          buildWebPageJsonLd({
            locale,
            path: `surgeries/${slug}`,
            name: surgery.title[locale],
            description: surgery.shortDescription[locale],
            siteUrl: branding.websiteUrl,
          }),
          buildBreadcrumbJsonLd([
            { name: navigationItems[0].label[locale], url: `${branding.websiteUrl}/${locale}` },
            { name: nav?.label[locale] ?? surgery.title[locale], url: `${branding.websiteUrl}/${locale}/services` },
            { name: surgery.title[locale], url: `${branding.websiteUrl}/${locale}/surgeries/${slug}` },
          ]),
        ]}
      />
      <CareDetailPage
        item={surgeryToDetail(surgery)}
        locale={locale}
        backHref={`/${locale}/services#surgeries`}
        backLabel={siteContent.actions.viewAllSurgeries}
      />
    </>
  );
}
