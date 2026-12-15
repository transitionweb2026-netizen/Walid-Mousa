import Image from "next/image";
import Link from "next/link";
import { Icon } from "@/components/icons/Icon";
import { siteContent } from "@/data/site";
import { localeTag, type Locale } from "@/lib/i18n";
import { formatDate } from "@/lib/utils";
import type { Localized } from "@/lib/types";
import type { ArticleItem } from "@/data/articles";

interface ArticlePageProps {
  article: ArticleItem;
  locale: Locale;
  backHref: string;
  /** Reuses an existing nav/action label — never new copy. */
  backLabel: Localized;
}

/**
 * Full, real-URL rendering of an article — the exact same `ArticleItem`
 * fields `ArticleModal` shows inside its click-triggered modal, laid out as
 * a standalone indexable page. The modal (and its UX on /articles and the
 * Home featured-articles section) stays fully intact.
 */
export function ArticlePage({ article, locale, backHref, backLabel }: ArticlePageProps) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-teal-deep transition-colors hover:text-brand-pink-deep"
      >
        <Icon name="arrow" className="h-4 w-4 rotate-180 rtl:rotate-0" />
        {backLabel[locale]}
      </Link>

      <article className="glass-card-strong glass-sheen relative mt-6 overflow-hidden rounded-[2rem]">
        <div className="relative aspect-[16/9] w-full overflow-hidden">
          <Image
            src={article.image.src}
            alt={article.image.alt[locale]}
            fill
            sizes="(min-width:1024px) 48rem, 100vw"
            priority
            className="object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-brand-ink/65 via-brand-ink/10 to-transparent" />
        </div>

        <div className="p-6 sm:p-9">
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-brand-muted">
            <span className="chip-teal rounded-full px-3 py-1 font-semibold">{article.category[locale]}</span>
            <time dateTime={article.date}>{formatDate(article.date, localeTag[locale])}</time>
            <span aria-hidden>·</span>
            <span>
              {article.readTimeMinutes} {siteContent.actions.minRead[locale]}
            </span>
          </div>

          <h1 className="mt-4 text-2xl font-extrabold leading-tight text-brand-ink sm:text-[1.9rem]">
            {article.title[locale]}
          </h1>

          <div className="prose-article mt-6">
            {article.content[locale].map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </div>
      </article>
    </div>
  );
}
