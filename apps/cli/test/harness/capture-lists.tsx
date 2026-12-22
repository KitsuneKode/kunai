import type { ListAction, ListRow } from "@/app-shell/lists/list-model";
import { StageList, type StageListProps } from "@/app-shell/lists/stage-list";
import React from "react";

import { InListHost, listHostFixture } from "../support/list-host-fixture";
import { captureSurface } from "./render-capture";

type FixtureRow = ListRow & { readonly id: string; readonly group?: string };

const HISTORY: readonly FixtureRow[] = [
  {
    id: "frieren",
    group: "Yesterday",
    title: "Frieren: Beyond Journey's End",
    part: "E12",
    end: "yesterday",
    kind: { label: "Anime", tint: "anime" },
    facts: "11 min left, downloaded",
    progress: 0.55,
    about: ["11 min left, downloaded"],
  },
  {
    id: "severance",
    group: "Yesterday",
    title: "Severance",
    part: "S2 E5",
    end: "yesterday",
    kind: { label: "Series", tint: "series" },
    facts: "New episode",
    tone: "accent",
    about: ["New episode"],
  },
  {
    id: "dune",
    group: "This week",
    title: "Dune: Part Two",
    end: "Saturday",
    kind: { label: "Film", tint: "movie" },
    facts: "Watched",
    quiet: true,
    about: ["Watched"],
  },
];

const DOWNLOADS: readonly FixtureRow[] = [
  {
    id: "running",
    title: "Severance",
    part: "S1 E5",
    end: "2 min left",
    kind: { label: "Series", tint: "series" },
    facts: "14 MB of 34 MB, 1.2 MB a second",
    progress: 0.42,
    about: ["14 MB of 34 MB, 1.2 MB a second", "2 min left"],
  },
  {
    id: "waiting",
    title: "Frieren: Beyond Journey's End",
    part: "E3",
    kind: { label: "Anime", tint: "anime" },
    facts: "Waiting",
    about: ["Waiting"],
  },
  {
    id: "failed",
    title: "Dune: Part Two",
    kind: { label: "Film", tint: "movie" },
    facts: "No space left on this disk",
    tone: "danger",
    about: ["No space left on this disk"],
  },
];

function actions(first: string, removal: string): readonly ListAction[] {
  return [
    { id: "play", label: first, run: () => {} },
    { id: "details", label: "Details", run: () => {} },
    { id: "queue", label: "Add to Up Next", run: () => {} },
    { id: "remove", label: removal, run: () => {} },
  ];
}

const base = {
  idOf: (row: FixtureRow) => row.id,
  textOf: (row: FixtureRow) => row.title.toLowerCase(),
  rowOf: (row: FixtureRow) => row,
  groupOf: (row: FixtureRow) => row.group,
  onTab: () => {},
} as const;

const SURFACES = {
  "list-history": {
    ...base,
    name: "History",
    tabs: [
      { id: "all", label: "All" },
      { id: "continue", label: "Continue" },
      { id: "new", label: "New episodes" },
      { id: "finished", label: "Finished" },
    ],
    tab: "all",
    items: HISTORY,
    actionsOf: (row) => actions(`Resume${row.part ? ` ${row.part}` : ""}`, "Remove from history"),
    empty: { title: "Nothing watched yet" },
  },
  "list-downloads": {
    ...base,
    name: "Downloads",
    aside: "4.1 GB used, 112 GB free",
    tabs: [
      { id: "library", label: "Downloaded" },
      { id: "queue", label: "In progress" },
    ],
    tab: "queue",
    items: DOWNLOADS,
    actionsOf: () => actions("Pause", "Cancel this download"),
    empty: { title: "Nothing downloading" },
  },
  "list-empty": {
    ...base,
    name: "Downloads",
    items: [],
    actionsOf: () => [],
    empty: {
      title: "Nothing downloaded yet",
      line: "Download a title and it plays here with no connection.",
    },
  },
} as const satisfies Record<string, StageListProps<FixtureRow>>;

export const LIST_SURFACES = ["list-history", "list-downloads", "list-empty"] as const;

export function ListCapture({ surface }: { readonly surface: (typeof LIST_SURFACES)[number] }) {
  const [host] = React.useState(() => listHostFixture());
  return (
    <InListHost host={host}>
      <StageList {...SURFACES[surface]} />
    </InListHost>
  );
}

if (import.meta.main) {
  process.env.KUNAI_POSTER = "0";
  process.env.KUNAI_PET = "off";
  process.env.KUNAI_REDUCED_MOTION = "1";
  for (const surface of LIST_SURFACES) {
    await captureSurface(surface, <ListCapture surface={surface} />);
  }
  console.log("captured lists");
  process.exit(0);
}
