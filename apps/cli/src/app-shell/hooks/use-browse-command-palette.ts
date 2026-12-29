import type { ResolvedAppCommand } from "@/app-shell/commands";
import { useLineEditor, type LineEditorKey } from "@/app-shell/line-editor";
import { defaultPaletteSelectionIndex } from "@/app-shell/palette-ranking";
import { matchLocalTitles, type LocalTitleEntry } from "@/domain/palette/local-title-index";
import { useCallback, useMemo, useRef, useState } from "react";

import {
  getCommandAutocompleteTarget,
  getCommandMatches,
  movePaletteSelection,
  paletteSelectableCount,
  resolveHighlightedPaletteRow,
} from "../shell-command-model";

export type BrowsePaletteCatalogOptions = Parameters<typeof paletteSelectableCount>[3];
export type BrowsePaletteRow = NonNullable<ReturnType<typeof resolveHighlightedPaletteRow>>;

const EMPTY_TITLE_ENTRIES: readonly LocalTitleEntry[] = [];

export function useBrowseCommandPalette(input: {
  readonly commandsRef: { readonly current: readonly ResolvedAppCommand[] };
  readonly catalogSearchOptions: BrowsePaletteCatalogOptions;
  readonly localTitles?: () => readonly LocalTitleEntry[];
  readonly onActivateRow: (row: BrowsePaletteRow) => void;
}) {
  const { commandsRef, catalogSearchOptions, localTitles, onActivateRow } = input;
  const [commandMode, setCommandModeState] = useState(false);
  const commandModeRef = useRef(false);
  const setCommandMode = useCallback((next: boolean) => {
    commandModeRef.current = next;
    setCommandModeState(next);
  }, []);
  const [commandInput, setCommandInput] = useState("");
  const [highlightedCommandIndex, setHighlightedCommandIndex] = useState(0);
  const [titleEntries, setTitleEntries] = useState<readonly LocalTitleEntry[]>([]);
  const titleMatches = useMemo(
    () => matchLocalTitles(titleEntries, commandInput),
    [titleEntries, commandInput],
  );

  const commandEditor = useLineEditor({
    value: commandInput,
    onChange: (nextValue) => {
      setCommandInput(nextValue);
      setHighlightedCommandIndex(
        defaultPaletteSelectionIndex(
          nextValue,
          commandsRef.current,
          matchLocalTitles(titleEntries, nextValue),
          catalogSearchOptions,
        ),
      );
    },
  });

  const closePalette = useCallback(() => {
    setCommandMode(false);
    setCommandInput("");
    setHighlightedCommandIndex(0);
  }, [setCommandMode]);

  const dismissPalette = useCallback(() => {
    setCommandMode(false);
    setHighlightedCommandIndex(0);
  }, [setCommandMode]);

  const openPalette = useCallback(
    (initialCommandInput?: string) => {
      const entries = localTitles?.() ?? EMPTY_TITLE_ENTRIES;
      const nextCommandInput = initialCommandInput ?? commandEditor.getValue();
      setTitleEntries(entries);
      // Flip synchronously before React commits `commandMode`: Ink delivers
      // every useInput handler on the same tick.
      setCommandMode(true);
      if (initialCommandInput !== undefined) {
        commandEditor.setValue(initialCommandInput);
      }
      setHighlightedCommandIndex(
        defaultPaletteSelectionIndex(
          nextCommandInput,
          commandsRef.current,
          matchLocalTitles(entries, nextCommandInput),
          catalogSearchOptions,
        ),
      );
    },
    [catalogSearchOptions, commandEditor, commandsRef, localTitles, setCommandMode],
  );

  const activateAt = useCallback(
    (index: number) => {
      const submittedInput = commandEditor.getValue();
      const submittedTitles =
        submittedInput === commandInput
          ? titleMatches
          : matchLocalTitles(titleEntries, submittedInput);
      const row = resolveHighlightedPaletteRow(
        submittedInput,
        commandsRef.current,
        submittedTitles,
        index,
        catalogSearchOptions,
      );
      if (row) onActivateRow(row);
    },
    [
      catalogSearchOptions,
      commandEditor,
      commandInput,
      commandsRef,
      onActivateRow,
      titleEntries,
      titleMatches,
    ],
  );

  const handlePaletteKey = useCallback(
    (rawInput: string, key: LineEditorKey): boolean => {
      if (!commandMode && !commandModeRef.current) return false;
      const liveCommandInput = commandEditor.getValue();
      const liveTitleMatches =
        liveCommandInput === commandInput
          ? titleMatches
          : matchLocalTitles(titleEntries, liveCommandInput);
      const matches = getCommandMatches(liveCommandInput, commandsRef.current);

      if (key.escape) {
        dismissPalette();
        return true;
      }
      if (key.return) {
        activateAt(liveCommandInput === commandInput ? highlightedCommandIndex : 0);
        return true;
      }
      if (key.tab) {
        const target = getCommandAutocompleteTarget(
          liveCommandInput,
          commandsRef.current,
          highlightedCommandIndex,
        );
        if (target) {
          commandEditor.setValue(target.aliases[0] ?? target.id);
          const nextIndex = matches.findIndex((candidate) => candidate.id === target.id);
          setHighlightedCommandIndex(nextIndex >= 0 ? nextIndex : 0);
        }
        return true;
      }
      const selectable = paletteSelectableCount(
        liveCommandInput,
        commandsRef.current,
        liveTitleMatches,
        catalogSearchOptions,
      );
      if (key.upArrow) {
        setHighlightedCommandIndex((current) => movePaletteSelection(selectable, current, -1));
        return true;
      }
      if (key.downArrow) {
        setHighlightedCommandIndex((current) => movePaletteSelection(selectable, current, 1));
        return true;
      }
      commandEditor.handleInput(rawInput, key);
      return true;
    },
    [
      activateAt,
      catalogSearchOptions,
      commandEditor,
      commandInput,
      commandMode,
      commandsRef,
      dismissPalette,
      highlightedCommandIndex,
      titleEntries,
      titleMatches,
    ],
  );

  return {
    commandMode,
    commandModeRef,
    commandInput,
    commandCursor: commandEditor.cursor,
    highlightedCommandIndex,
    setHighlightedCommandIndex,
    titleMatches,
    openPalette,
    closePalette,
    dismissPalette,
    setCommandMode,
    setCommandInput,
    activateAt,
    handlePaletteKey,
  };
}
