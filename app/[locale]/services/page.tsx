import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale, defaultLocale, type Locale } from "@/lib/i18n";
import { heroes } from "@/data/hero";
import { buildPageMetadata } from "@/lib/cms/publicSeo";
import { getServicesSections } from "@/lib/cms/publicSections";
import { getSpecialties, getSurgeries, getTechnologies, getOtherServices, getFaqs } from "@/lib/cms/publicContent";
import { getContactInfo, getSocialLinks, getSiteBranding } from "@/lib/cms/publicSettings";
import { surgeryToCard, surgeryToDetail, technologyToCard, technologyToDetail } from "@/lib/careAdapters";
import { navigationItems } from "@/data/navigation";
import { JsonLd } from "@/components/seo/JsonLd";
import { buildWebPageJsonLd, buildBreadcrumbJsonLd, buildFaqPageJsonLd } from "@/lib/structuredData";

import { Hero } from "@/components/layout/Hero";
import { SpecialtySelector } from "@/components/services/SpecialtySelector";
import { SpecialtyTreatmentsSection } from "@/components/services/SpecialtyTreatmentsSection";
import { CareAnchorSection } from "@/components/sections/CareAnchorSection";
import { OtherServices } from "@/components/sections/OtherServices";
import { ServicesFaq } from "@/components/services/ServicesFaq";
import { CtaSection } from "@/components/sections/CtaSection";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale: Locale = isLocale(raw) ? raw : defaultLocale;
  const h = heroes.services;
  return buildPageMetadata({
    locale,
    path: "services",
    fallbackTitle: `${h.headline[locale]} ${h.headlineAccent[locale]}`,
    fallbackDescription: h.description[locale],
  });
}

export default async function ServicesPage({ params }: PageProps<"/[locale]/services">) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale = raw;

  const [sections, specialties, surgeries, technologies, otherServices, faqs, contact, social, branding] = await Promise.all([
    getServicesSections(),
    getSpecialties(),
    getSurgeries(),
    getTechnologies(),
    getOtherServices(),
    getFaqs("services"),
    getContactInfo(),
    getSocialLinks(),
    getSiteBranding(),
  ]);

  const cref = (c: { url: string }) => `/${locale}${c.url}`;
  const surgeryItems = surgeries.map((s) => ({
    id: s.id,
    slug: s.slug,
    card: surgeryToCard(s),
    detail: surgeryToDetail(s),
    href: `/${locale}/surgeries/${s.slug}`,
  }));
  const techItems = technologies.map((t) => ({ id: t.id, slug: t.slug, card: technologyToCard(t), detail: technologyToDetail(t) }));
  const h = heroes.services;
  const nav = navigationItems.find((n) => n.key === "services");

  return (
    <>
      <JsonLd
        data={[
          buildWebPageJsonLd({
            locale,
            path: "services",
            name: `${h.headline[locale]} ${h.headlineAccent[locale]}`,
            description: h.description[locale],
            siteUrl: branding.websiteUrl,
          }),
          buildBreadcrumbJsonLd([
            { name: navigationItems[0].label[locale], url: `${branding.websiteUrl}/${locale}` },
            { name: nav?.label[locale] ?? h.headline[locale], url: `${branding.websiteUrl}/${locale}/services` },
          ]),
          buildFaqPageJsonLd(faqs, locale),
        ]}
      />
      <Hero
        locale={locale}
        content={sections.hero.content}
        primaryCta={{ label: sections.hero.primaryCta.label, href: cref(sections.hero.primaryCta) }}
        secondaryCta={{ label: sections.hero.secondaryCta.label, href: cref(sections.hero.secondaryCta) }}
        showPanel
        contact={contact}
        social={social}
      />

      <SpecialtySelector locale={locale} specialties={specialties} intro={sections.specialtiesIntro} />

      {specialties.map((specialty, i) => (
        <SpecialtyTreatmentsSection key={specialty.id} specialty={specialty} locale={locale} index={i} />
      ))}

      {sections.surgeriesIntro && (
        <CareAnchorSection
          id="surgeries"
          hashPrefix="surgery"
          locale={locale}
          eyebrow={sections.surgeriesIntro.eyebrow}
          title={sections.surgeriesIntro.title}
          description={sections.surgeriesIntro.description}
          tone="teal"
          tint="teal"
          glow="teal"
          framed
          columns={3}
          items={surgeryItems}
        />
      )}

      {sections.technologiesIntro && (
        <CareAnchorSection
          id="technologies"
          hashPrefix="technology"
          locale={locale}
          eyebrow={sections.technologiesIntro.eyebrow}
          title={sections.technologiesIntro.title}
          description={sections.technologiesIntro.description}
          tone="teal"
          tint="neutral"
          columns={4}
          items={techItems}
        />
      )}

      {sections.otherServicesIntro && (
        <OtherServices locale={locale} items={otherServices} intro={sections.otherServicesIntro} />
      )}
      <ServicesFaq locale={locale} faqs={faqs} intro={sections.faqIntro} />
      {sections.finalCta && <CtaSection locale={locale} cta={sections.finalCta} contact={contact} />}
    </>
  );
}
