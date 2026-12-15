import Image from "next/image";
import { Button } from "@/components/ui/Button";
import { HeroContactPanel } from "./HeroContactPanel";
import { getImageVariants } from "@/lib/cms/imageVariants";
import type { HeroContent } from "@/data/hero";
import { localeDirection, type Locale } from "@/lib/i18n";
import type { Localized } from "@/lib/types";
import type { ContactInfo } from "@/lib/cms/publicSettings";
import type { SocialLink } from "@/data/contact";
import { cn } from "@/lib/utils";

interface HeroCta {
  label: Localized;
  href: string;
}

interface HeroProps {
  locale: Locale;
  content: HeroContent;
  primaryCta: HeroCta;
  secondaryCta: HeroCta;
  compact?: boolean;
  showPanel?: boolean;
  contact?: ContactInfo;
  social?: SocialLink[];
  contactTitle?: Localized;
}

/**
 * The site's one Hero — full-bleed cover image, legibility scrim, ambient
 * glow, optional floating contact panel. Content, image and CTAs come from
 * the CMS (page_sections.hero); the design never changes.
 */
export function Hero({
  locale,
  content: data,
  primaryCta,
  secondaryCta,
  compact = false,
  showPanel = false,
  contact,
  social,
  contactTitle,
}: HeroProps) {
  const isRtl = localeDirection[locale] === "rtl";
  const mobileImage = data.imageMobile ?? data.image;
  // Pre-generated AVIF/WebP/JPEG variants exist only on the static-export
  // build (scripts/optimize-images.mjs never runs for the Vercel build) —
  // null there falls back to plain next/image below, letting Vercel's own
  // Image Optimization API handle it instead.
  const desktopVariants = getImageVariants(data.image.src);
  const mobileVariants = getImageVariants(mobileImage.src);
  const desktopPosition = data.image.position ?? "center";
  const mobilePosition = mobileImage.position ?? "center";

  return (
    <section className="mx-3 mt-3 sm:mx-6 sm:mt-4 lg:mx-8" aria-label="Hero">
      {/* Always laid out left-to-right, even in Arabic: the photo keeps the
          same crop in both locales, so the text column (and everything else
          positioned relative to it) can't flip sides with `dir` without
          landing on top of the subject. Arabic still reads correctly where
          it appears — h1/p below set their own `dir` for that. */}
      <div
        dir="ltr"
        className={cn(
          "relative isolate overflow-hidden rounded-[1.75rem] lg:rounded-[2.5rem]",
          compact ? "min-h-[380px] sm:min-h-[440px]" : "min-h-[540px] sm:min-h-[600px] lg:min-h-[640px]"
        )}
      >
        {/* Art-directed per breakpoint — independent crops, not just a
            resolution swap, so a portrait-friendly mobile photo can differ
            from the wide desktop one. A single <picture> with media-gated
            <source>s is what actually makes the browser fetch only ONE of
            the two images — CSS visibility (hidden/block) alone does not:
            the preloader fetches any <img> it finds regardless of
            display:none, which is why this used to download both. */}
        {desktopVariants && mobileVariants ? (
          <>
            {/* No <link rel=preload> here on purpose — tried it (media-gated
                the same way as the <source>s below) and verified live in a
                real browser (2026-12-01) that Chromium does NOT reliably
                honor `media` on preload links the way it does on <picture>
                <source>: the mobile variant kept fetching even at a desktop
                viewport, re-introducing a smaller version of the exact
                double-fetch bug this component exists to fix. fetchPriority
                + loading=eager on the <img> below is a weaker signal than a
                true preload, but a real, verified fix beats an unreliable
                one. */}
            <picture>
              <source media="(min-width: 640px)" type="image/avif" srcSet={desktopVariants.avifSrcSet} sizes="100vw" />
              <source media="(min-width: 640px)" type="image/webp" srcSet={desktopVariants.webpSrcSet} sizes="100vw" />
              <source media="(min-width: 640px)" srcSet={desktopVariants.jpgSrcSet} sizes="100vw" />
              <source type="image/avif" srcSet={mobileVariants.avifSrcSet} sizes="100vw" />
              <source type="image/webp" srcSet={mobileVariants.webpSrcSet} sizes="100vw" />
              {/* This is the ACTUAL rendered element (the matched <source>
                  only supplies its bytes) — one shared img means one shared
                  object-position, so the desktop crop's focal point is
                  applied via a CSS variable + an !important sm: override
                  instead of a second element, matching this file's existing
                  use of Tailwind arbitrary values (e.g. [animation-delay:…]
                  above). */}
              <img
                src={mobileVariants.fallbackSrc}
                srcSet={mobileVariants.jpgSrcSet}
                sizes="100vw"
                alt={mobileImage.alt[locale]}
                fetchPriority="high"
                loading="eager"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover sm:![object-position:var(--hero-desktop-pos)]"
                style={{ objectPosition: mobilePosition, "--hero-desktop-pos": desktopPosition } as React.CSSProperties}
              />
            </picture>
          </>
        ) : (
          <>
            <Image
              src={mobileImage.src}
              alt={mobileImage.alt[locale]}
              fill
              priority
              sizes="100vw"
              style={{ objectPosition: mobilePosition }}
              className="object-cover sm:hidden"
            />
            <Image
              src={data.image.src}
              alt={data.image.alt[locale]}
              fill
              priority
              sizes="100vw"
              style={{ objectPosition: desktopPosition }}
              className="hidden object-cover sm:block"
            />
          </>
        )}

        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-r from-[var(--color-hero-scrim)] from-[8%] via-[var(--color-hero-scrim)]/72 via-[42%] to-transparent"
        />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-brand-ink/45 via-transparent to-transparent" />

        <div aria-hidden className="glow-teal animate-float-slower absolute -top-16 end-[-4rem] h-64 w-64 rounded-full opacity-60" />
        <div aria-hidden className="glow-pink animate-float-slow absolute bottom-8 start-[-4rem] h-56 w-56 rounded-full opacity-45 [animation-delay:-3s]" />

        <div
          className={cn(
            "relative z-10 flex h-full flex-col justify-center px-6 sm:px-10 lg:px-16",
            compact ? "py-12 lg:max-w-xl" : "py-16 lg:max-w-2xl lg:py-24"
          )}
        >
          {/* Deliberately NOT wrapped in <Reveal> (see that component): this
              text sits over the LCP hero image, so it must paint in the
              first frame, not after JS hydrates and an IntersectionObserver
              fires. <Reveal> is still used for every other, non-LCP section
              on the site — this is the one place it's intentionally absent. */}
          <h1
            dir={isRtl ? "rtl" : "ltr"}
            className={cn(
              "text-balance font-extrabold leading-[1.12] text-brand-ink",
              isRtl && "text-right",
              compact ? "text-3xl sm:text-4xl lg:text-5xl" : "text-4xl sm:text-5xl lg:text-6xl"
            )}
          >
            {data.headline[locale]} <span className="text-gradient-brand">{data.headlineAccent[locale]}</span>
          </h1>

          <p
            dir={isRtl ? "rtl" : "ltr"}
            className={cn(
              "mt-5 max-w-lg text-pretty text-base leading-relaxed text-brand-ink-soft sm:text-lg",
              isRtl && "text-right"
            )}
          >
            {data.description[locale]}
          </p>

          {!compact && (
            <div className="mt-8 flex flex-wrap items-center gap-3 sm:gap-4">
              <Button href={primaryCta.href} size="lg" withArrow>
                {primaryCta.label[locale]}
              </Button>
              <Button href={secondaryCta.href} size="lg" variant="secondary">
                {secondaryCta.label[locale]}
              </Button>
            </div>
          )}
        </div>

        {showPanel && contact && social && (
          <HeroContactPanel
            locale={locale}
            contact={contact}
            social={social}
            contactTitle={contactTitle}
            className="relative z-10 mx-6 mb-8 sm:mx-10 lg:absolute lg:bottom-14 lg:end-10 lg:mx-0 lg:mb-0"
          />
        )}
      </div>
    </section>
  );
}
