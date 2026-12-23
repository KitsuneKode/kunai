import type { Kind } from "@/lib/demo/titles";
import type { ReactNode } from "react";

/** Kanna, printed in ink on one of the four colors. Made from her paintings. */
export type Print = "reading" | "transmitter" | "fireworks" | "boat" | "roof";

/** The top of a standalone page: one field of color, one big line, one short one, one print. */
export function PageHead({
  color,
  title,
  print,
  children,
}: {
  readonly color: Kind;
  readonly title: string;
  readonly print?: Print;
  readonly children?: ReactNode;
}) {
  return (
    <header className="head" data-kind={color}>
      <div className="band__in">
        <h1 className="big">{title}</h1>
        {children}
      </div>
      {print ? (
        <img
          className="head__print"
          src={`/brand/kanna/prints/${print}.avif`}
          alt=""
          width={1000}
          height={800}
          decoding="async"
        />
      ) : null}
    </header>
  );
}
