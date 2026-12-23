// Lists load on first use, so starting Kunai never pays for them

import { Box, Text, useInput } from "ink";
import React, { useEffect, useState } from "react";

import { cancelRootOverlay } from "../cancel-root-overlay";
import { palette } from "../shell-theme";
import { useStageMounted } from "../stage/stage-store";
import type { ListOverlayProps } from "./list-overlay-state";

type ListOverlayModule = typeof import("./list-overlay");

let loaded: ListOverlayModule | null = null;

export async function loadListOverlay(): Promise<ListOverlayModule> {
  loaded ??= await import("./list-overlay");
  return loaded;
}

export function ListOverlayLoader(props: ListOverlayProps): React.ReactElement {
  const [module, setModule] = useState(loaded);
  const [failed, setFailed] = useState(false);
  useStageMounted(true);
  // The list takes the keys over once it is here.
  useInput(
    (_input, key) => {
      if (key.escape) cancelRootOverlay(props.overlay, props.container.stateManager);
    },
    { isActive: module === null },
  );
  useEffect(() => {
    if (module) return undefined;
    let active = true;
    void loadListOverlay().then(
      (list) => {
        if (active) setModule(list);
        return undefined;
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [module]);

  if (module) return <module.ListOverlay {...props} />;
  return (
    <Box paddingX={1}>
      {failed ? (
        <Text color={palette.dangerText}>This list did not open. Esc closes it.</Text>
      ) : null}
    </Box>
  );
}
