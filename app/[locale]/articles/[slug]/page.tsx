import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale, locales, defaultLocale, type Locale } from "@/lib/i18n";
import { getArticles } from "@/lib/cms/publicContent";
import { buildItemMetadata } from "@/lib/cms/publicSeo";
import { getSiteBranding } from "@/lib/cms/publicSettings";
import { navigationItems } from "@/data/navigation";
import { siteContent } from "@/data/site";
import { JsonLd } from "@/components/seo/JsonLd";
import { buildWebPageJsonLd, buildBreadcrumbJsonLd, buildArticleJsonLd } from "@/lib/structuredData";
import { getItemSeo } from "@/lib/cms/publicSeo";
import { ArticlePage } from "@/components/articles/ArticlePage";

export async function generateStaticParams() {
  const articles = await getArticles();
  return locales.flatMap((locale) => articles.map((a) => ({ locale, slug: a.slug })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale: Locale = isLocale(raw) ? raw : defaultLocale;
  const article = (await getArticles()).find((a) => a.slug === slug);
  if (!article) return {};

  return buildItemMetadata({
    locale,
    path: `articles/${slug}`,
    table: "article_seo",
    itemId: article.id,
    fallbackTitle: article.title[locale],
    fallbackDescription: article.excerpt[locale],
    fallbackImage: article.image.src,
  });
}

export default async function ArticleDetailPage({ params }: PageProps<"/[locale]/articles/[slug]">) {
  const { locale: raw, slug } = await params;
  if (!isLocale(raw)) notFound();
  const locale = raw;

  const [articles, branding] = await Promise.all([getArticles(), getSiteBranding()]);
  const article = articles.find((a) => a.slug === slug);
  if (!article) notFound();

  const seo = await getItemSeo("article_seo", "article_id", article.id);
  const nav = navigationItems.find((n) => n.key === "articles");

  return (
    <>
      <JsonLd
        data={[
          buildWebPageJsonLd({
            locale,
            path: `articles/${slug}`,
            name: article.title[locale],
            description: article.excerpt[locale],
            siteUrl: branding.websiteUrl,
          }),
          buildBreadcrumbJsonLd([
            { name: navigationItems[0].label[locale], url: `${branding.websiteUrl}/${locale}` },
            { name: nav?.label[locale] ?? article.title[locale], url: `${branding.websiteUrl}/${locale}/articles` },
            { name: article.title[locale], url: `${branding.websiteUrl}/${locale}/articles/${slug}` },
          ]),
          buildArticleJsonLd({
            locale,
            article,
            seo,
            authorName: branding.name[locale],
            siteUrl: branding.websiteUrl,
            path: `articles/${slug}`,
          }),
        ]}
      />
      <ArticlePage
        article={article}
        locale={locale}
        backHref={`/${locale}/articles`}
        backLabel={siteContent.actions.viewAllArticles}
      />
    </>
  );
}
