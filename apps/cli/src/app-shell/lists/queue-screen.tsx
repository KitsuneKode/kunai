// Up Next and the playlists that feed it, one screen with two lists

import type { Container } from "@/container";
import type { SessionState } from "@/domain/session/SessionState";
import React from "react";

import type { StageTab } from "../stage/stage-parts";
import { useRemembered } from "./list-host-context";
import { PlaylistsList } from "./playlists-list";
import { UpNextList } from "./up-next-list";

const TABS: readonly StageTab[] = [
  { id: "up-next", label: "Up Next" },
  { id: "playlists", label: "Playlists" },
];
const TAB_IDS = ["up-next", "playlists"] as const;

export function QueueScreen({
  container,
  state,
  initialTab,
}: {
  readonly container: Container;
  readonly state: SessionState;
  readonly initialTab: (typeof TAB_IDS)[number];
}) {
  const [tab, setTab] = useRemembered("tab", TAB_IDS, initialTab);
  return tab === "playlists" ? (
    <PlaylistsList container={container} tabs={TABS} tab={tab} onTab={setTab} />
  ) : (
    <UpNextList container={container} state={state} tabs={TABS} tab={tab} onTab={setTab} />
  );
}
