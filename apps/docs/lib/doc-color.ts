import type { Kind } from "./demo/titles";
import type { DocNavGroup } from "./doc-navigation";

/** A guide about one kind of video wears that kind's color. */
const KIND_GUIDES = new Map<string, Kind>([
  ["/docs/users/films-and-series", "films"],
  ["/docs/users/anime", "anime"],
  ["/docs/users/youtube", "youtube"],
]);

const GROUP_COLORS = {
  overview: "films",
  setup: "films",
  systems: "films",
  daily: "series",
  offline: "anime",
  trust: "anime",
  develop: "youtube",
  reference: "youtube",
} satisfies Record<DocNavGroup, Kind>;

/** The color of a guide's title: one for each part of the docs, so you can tell where you are. */
export const docColor = (href: string, group: DocNavGroup): Kind =>
  KIND_GUIDES.get(href) ?? GROUP_COLORS[group];
