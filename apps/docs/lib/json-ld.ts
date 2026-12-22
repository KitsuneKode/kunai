import { docsSiteUrl } from "./site";

/**
 * JSON-LD is authored text inside a raw script sink: `JSON.stringify` alone
 * lets a `</script>` inside any string close the tag early. Escape `<` so the
 * payload can never leave the script element.
 */
export function serializeJsonLd<T>(data: T): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

// No SearchAction potentialAction: the target would be /api/search, a JSON
// endpoint — schema.org expects an HTML results page, and Google retired the
// sitelinks search box the action fed anyway.
export function websiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Kunai",
    url: docsSiteUrl,
    description: "Watch anime, films, series and YouTube from your terminal, in mpv.",
  };
}

/**
 * The home page describes an installable application, not just a website.
 *
 * This tells a search engine the platforms, the price, the licence and where to
 * get it, which `WebSite` alone does not. It does not promise a rich result:
 * Google's software-app result also asks for a rating or review, and there are
 * deliberately none here because there are none to claim. Every field is a fact
 * the repo already asserts elsewhere; nothing is invented.
 */
export function softwareApplicationJsonLd(input: {
  readonly version?: string;
  readonly description: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Kunai",
    url: docsSiteUrl,
    description: input.description,
    // The same card the site shares, so a crawler that wants a picture of the
    // app is handed the one a person would see.
    image: `${docsSiteUrl}/opengraph-image`,
    applicationCategory: "MultimediaApplication",
    applicationSubCategory: "Command Line Media Player",
    operatingSystem: "Linux, macOS, Windows",
    ...(input.version ? { softwareVersion: input.version } : null),
    softwareRequirements: "mpv for desktop playback; yt-dlp for YouTube and downloads",
    downloadUrl: "https://github.com/KitsuneKode/kunai/releases/latest",
    license: "https://github.com/KitsuneKode/kunai/blob/main/LICENSE",
    isAccessibleForFree: true,
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    author: {
      "@type": "Organization",
      name: "Kunai",
      url: "https://github.com/KitsuneKode/kunai",
      // Where else the project verifiably lives, so the entity is one thing to
      // a crawler rather than three unconnected pages.
      sameAs: [
        "https://github.com/KitsuneKode/kunai",
        "https://www.npmjs.com/package/@kitsunekode/kunai",
      ],
    },
  };
}

export function techArticleJsonLd(input: {
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly dateModified?: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: input.title,
    description: input.description,
    url: input.url,
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
    publisher: {
      "@type": "Organization",
      name: "Kunai",
    },
  };
}

export function breadcrumbListJsonLd(
  items: readonly { readonly name: string; readonly url: string }[],
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** The trail for a page one step below home. */
export function pageBreadcrumbJsonLd(name: string, path: string) {
  return breadcrumbListJsonLd([
    { name: "Kunai", url: docsSiteUrl },
    { name, url: `${docsSiteUrl}${path}` },
  ]);
}

/**
 * The clip at the top of the home page. Google shows a video result only for a
 * page whose main subject is the video, so this describes, it does not promise.
 */
export function videoObjectJsonLd(input: {
  readonly name: string;
  readonly description: string;
  readonly recordedOn: string;
  readonly seconds: number;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: input.name,
    description: input.description,
    thumbnailUrl: `${docsSiteUrl}/stage/recording.webp`,
    contentUrl: `${docsSiteUrl}/stage/recording.mp4`,
    uploadDate: input.recordedOn,
    duration: `PT${Math.round(input.seconds)}S`,
  };
}

export function faqPageJsonLd(
  entries: readonly { readonly question: string; readonly answer: string }[],
) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: entries.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: entry.answer,
      },
    })),
  };
}
