import type { EpisodeMarks } from "@/domain/media/episode-marks";
import type { EpisodeMarksSource } from "@/services/catalog/episode-marks-source";
import { useEffect, useMemo, useState } from "react";

/** The marks a list shows: what is saved at once, and the rest when it is found. */
export function useEpisodeMarks(source: EpisodeMarksSource | null): EpisodeMarks | null {
  const key = source?.key;
  const [found, setFound] = useState<{
    readonly key: string;
    readonly marks: EpisodeMarks | null;
  } | null>(null);
  // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- `key` names the list; the source is rebuilt with every render
  const saved = useMemo(() => source?.peek() ?? null, [key]);
  useEffect(() => {
    if (!source || !key) return undefined;
    let here = true;
    void source.load().then(
      (marks) => {
        if (here) setFound({ key, marks });
        return undefined;
      },
      () => undefined,
    );
    return () => {
      here = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps -- as above
  }, [key]);
  return found?.key === key ? (found?.marks ?? null) : saved;
}
