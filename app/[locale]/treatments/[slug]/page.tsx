import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale, locales, defaultLocale, type Locale } from "@/lib/i18n";
import { getSpecialties } from "@/lib/cms/publicContent";
import { buildItemMetadata } from "@/lib/cms/publicSeo";
import { getSiteBranding } from "@/lib/cms/publicSettings";
import { specialtyTreatmentToDetail } from "@/lib/careAdapters";
import { navigationItems } from "@/data/navigation";
import { siteContent } from "@/data/site";
import { JsonLd } from "@/components/seo/JsonLd";
import { buildWebPageJsonLd, buildBreadcrumbJsonLd } from "@/lib/structuredData";
import { CareDetailPage } from "@/components/cards/CareDetailPage";
import type { Specialty, SpecialtyTreatment } from "@/data/specialties";

async function findTreatment(slug: string): Promise<{ specialty: Specialty; treatment: SpecialtyTreatment } | null> {
  const specialties = await getSpecialties();
  for (const specialty of specialties) {
    const treatment = specialty.treatments.find((t) => t.slug === slug);
    if (treatment) return { specialty, treatment };
  }
  return null;
}

export async function generateStaticParams() {
  const specialties = await getSpecialties();
  const slugs = specialties.flatMap((s) => s.treatments.map((t) => t.slug));
  return locales.flatMap((locale) => slugs.map((slug) => ({ locale, slug })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale: Locale = isLocale(raw) ? raw : defaultLocale;
  const found = await findTreatment(slug);
  if (!found) return {};
  const { treatment } = found;

  return buildItemMetadata({
    locale,
    path: `treatments/${slug}`,
    table: "treatment_seo",
    itemId: treatment.id,
    fallbackTitle: treatment.title[locale],
    fallbackDescription: treatment.shortDescription[locale],
    fallbackImage: treatment.image.src,
  });
}

export default async function TreatmentDetailPage({ params }: PageProps<"/[locale]/treatments/[slug]">) {
  const { locale: raw, slug } = await params;
  if (!isLocale(raw)) notFound();
  const locale = raw;

  const [found, branding] = await Promise.all([findTreatment(slug), getSiteBranding()]);
  if (!found) notFound();
  const { specialty, treatment } = found;

  const nav = navigationItems.find((n) => n.key === "services");

  return (
    <>
      <JsonLd
        data={[
          buildWebPageJsonLd({
            locale,
            path: `treatments/${slug}`,
            name: treatment.title[locale],
            description: treatment.shortDescription[locale],
            siteUrl: branding.websiteUrl,
          }),
          buildBreadcrumbJsonLd([
            { name: navigationItems[0].label[locale], url: `${branding.websiteUrl}/${locale}` },
            { name: nav?.label[locale] ?? treatment.title[locale], url: `${branding.websiteUrl}/${locale}/services` },
            { name: treatment.title[locale], url: `${branding.websiteUrl}/${locale}/treatments/${slug}` },
          ]),
        ]}
      />
      <CareDetailPage
        item={specialtyTreatmentToDetail(treatment)}
        locale={locale}
        backHref={`/${locale}/services#specialty-${specialty.slug}`}
        backLabel={siteContent.actions.exploreTreatments}
      />
    </>
  );
}
