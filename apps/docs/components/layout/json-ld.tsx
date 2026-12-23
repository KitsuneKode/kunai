import { serializeJsonLd } from "@/lib/json-ld";

/** Structured data for search engines. `serializeJsonLd` keeps it inside its own tag. */
export function JsonLd({ data }: { readonly data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
