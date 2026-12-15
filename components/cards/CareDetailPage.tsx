import Image from "next/image";
import Link from "next/link";
import { Icon } from "@/components/icons/Icon";
import { IconBadge } from "@/components/ui/IconBadge";
import { Section } from "@/components/ui/Section";
import type { Locale } from "@/lib/i18n";
import type { Localized } from "@/lib/types";
import type { CareDetailItem } from "@/components/cards/CareDetailModal";

interface CareDetailPageProps {
  item: CareDetailItem;
  locale: Locale;
  /** Where "back" returns to — e.g. `/${locale}/services#surgeries`. */
  backHref: string;
  /** Reuses an existing nav/action label — never new copy. */
  backLabel: Localized;
}

/**
 * Full, real-URL rendering of a Surgery / Treatment / Condition detail —
 * the exact same `CareDetailItem` fields `CareDetailModal` shows inside its
 * hash-triggered modal, laid out as a standalone indexable page instead.
 * Keeps the modal (and its UX on /services and /) fully intact; this is an
 * additional entry point for crawlers, direct links and no-JS visitors.
 */
export function CareDetailPage({ item, locale, backHref, backLabel }: CareDetailPageProps) {
  return (
    <Section tint="neutral" glow="teal">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-teal-deep transition-colors hover:text-brand-pink-deep"
      >
        <Icon name="arrow" className="h-4 w-4 rotate-180 rtl:rotate-0" />
        {backLabel[locale]}
      </Link>

      <article className="glass-card-strong glass-sheen relative mt-6 overflow-hidden rounded-[2rem]">
        <div className="relative aspect-[16/9] w-full overflow-hidden sm:aspect-[21/9]">
          <Image
            src={item.image.src}
            alt={item.image.alt[locale]}
            fill
            sizes="(min-width:1024px) 64rem, 100vw"
            priority
            className="object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-brand-ink/60 via-brand-ink/10 to-transparent" />
          <div className="absolute bottom-5 start-5">
            <IconBadge icon={item.icon} size="lg" />
          </div>
        </div>

        <div className="p-6 sm:p-10">
          <h1 className="text-2xl font-extrabold leading-tight text-brand-ink sm:text-4xl">{item.title[locale]}</h1>
          <p className="mt-4 text-base leading-relaxed text-brand-muted sm:text-lg">{item.description[locale]}</p>

          <div className="prose-article mt-8">
            {item.paragraphs[locale].map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>

          {item.sections.map((section, si) => (
            <div key={si} className="mt-7">
              <h2
                className={
                  "text-xs font-bold uppercase tracking-wider " +
                  (section.tone === "teal" ? "text-brand-teal-deep" : "text-brand-pink-deep")
                }
              >
                {section.label[locale]}
              </h2>
              <ul className="mt-3 space-y-2.5">
                {section.items[locale].map((it, ii) => (
                  <li key={ii} className="flex items-start gap-3 text-sm leading-relaxed text-brand-ink-soft">
                    <span
                      className={
                        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full " +
                        (section.tone === "teal" ? "chip-teal" : "chip-pink")
                      }
                    >
                      <Icon name={section.tone === "teal" ? "check" : "sparkle"} className="h-3 w-3" />
                    </span>
                    {it}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {item.footnote && (
            <div className="mt-7 flex items-start gap-3 rounded-2xl bg-brand-teal-tint/70 p-4">
              <Icon name="clock" className="mt-0.5 h-4 w-4 shrink-0 text-brand-teal-deep" />
              <p className="text-sm text-brand-ink-soft">
                <span className="font-semibold text-brand-ink">{item.footnote.label[locale]}: </span>
                {item.footnote.value[locale]}
              </p>
            </div>
          )}
        </div>
      </article>
    </Section>
  );
}
