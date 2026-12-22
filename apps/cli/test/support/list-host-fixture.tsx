import { ListHostProvider, type ListHost } from "@/app-shell/lists/list-host-context";
import React, { type ReactNode } from "react";

/** The screen a list lives in, without a container: what it closed, and where it was. */
export function listHostFixture(overrides: Partial<ListHost> = {}): ListHost & {
  readonly calls: string[];
  readonly places: Map<string, string>;
} {
  const calls: string[] = [];
  const places = new Map<string, string>();
  return {
    calls,
    places,
    online: true,
    commandMode: false,
    palettePanel: null,
    undo: undefined,
    rowCommands: { current: null },
    recall: (key) => places.get(key),
    remember: (key, value) => void places.set(key, value),
    onClose: () => calls.push("close"),
    onHelp: () => calls.push("help"),
    ...overrides,
  };
}

export function InListHost({
  host,
  children,
}: {
  readonly host: ListHost;
  readonly children: ReactNode;
}) {
  return <ListHostProvider value={host}>{children}</ListHostProvider>;
}
