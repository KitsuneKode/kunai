import type { SceneSlot } from "@/lib/scene-slots";

/** A full-width picture behind words. The wrapper decides its size and shade. */
export function Scene({
  slot,
  art,
  className,
  first = false,
}: {
  readonly slot?: SceneSlot | null;
  readonly art: SceneSlot;
  readonly className?: string;
  /** True for the picture at the top of a page, which is fetched at once. */
  readonly first?: boolean;
}) {
  const scene = slot ?? art;
  return (
    <picture className={className}>
      {scene.tall ? <source media="(max-width: 860px)" srcSet={scene.tall} /> : null}
      <img
        src={scene.wide}
        alt={scene.alt ?? ""}
        width={1920}
        height={1080}
        decoding="async"
        {...(first ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
      />
    </picture>
  );
}
