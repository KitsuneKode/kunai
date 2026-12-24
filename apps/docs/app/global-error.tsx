"use client";

const PAGE = {
  display: "grid",
  minHeight: "100dvh",
  margin: 0,
  placeContent: "center",
  justifyItems: "start",
  gap: "1rem",
  padding: "1.5rem",
  background: "#ebc95c",
  color: "#170d14",
  font: "1.125rem/1.5 system-ui, sans-serif",
} as const;

/** The last resort, when even the layout failed. It has no stylesheet, so it carries its own. */
export default function GlobalError({ reset }: { readonly reset: () => void }) {
  return (
    <html lang="en">
      <body style={PAGE}>
        <h1 style={{ margin: 0, fontSize: "2.5rem", lineHeight: 1 }}>This page did not load</h1>
        <p style={{ margin: 0 }}>Try again. If it keeps happening, the guides still work.</p>
        <button
          type="button"
          onClick={() => reset()}
          style={{ minHeight: 44, padding: "0 1.25rem", font: "inherit", cursor: "pointer" }}
        >
          Try again
        </button>
        <a href="/docs" style={{ color: "inherit" }}>
          Read the guides
        </a>
      </body>
    </html>
  );
}
