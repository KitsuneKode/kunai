/** A full-width picture behind words. The wrapper decides its size and shade. */
export function Scene({
  art,
  first = false,
}: {
  readonly art: {
    /** At least 1600 px wide, with the quiet part on the left for the words. */
    readonly wide: string;
    /** Portrait, about 800 px wide, for phones. Leave out to crop the wide one. */
    readonly tall?: string;
  };
  /** True for the picture at the top of a page, which is fetched at once. */
  readonly first?: boolean;
}) {
  return (
    <picture>
      {art.tall ? <source media="(max-width: 860px)" srcSet={art.tall} /> : null}
      <img
        src={art.wide}
        alt=""
        width={1920}
        height={1080}
        decoding="async"
        {...(first ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
      />
    </picture>
  );
}
