import { measureColumns } from "@/domain/text-display";
import { useCallback, useEffect, useRef, useState } from "react";

export type LineEditorKey = {
  backspace?: boolean;
  delete?: boolean;
  leftArrow?: boolean;
  rightArrow?: boolean;
  upArrow?: boolean;
  downArrow?: boolean;
  return?: boolean;
  tab?: boolean;
  escape?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  home?: boolean;
  end?: boolean;
};

export type LineEditorState = {
  value: string;
  cursor: number;
  killRing: string;
};

export type LineEditorResult = {
  state: LineEditorState;
  handled: boolean;
  submitted: boolean;
};

export type LineEditorViewport = {
  value: string;
  cursor: number;
};

type SegmenterSegment = {
  index: number;
  segment: string;
};

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function graphemeBoundaries(value: string): number[] {
  if (value.length === 0) return [0];

  if (segmenter) {
    const boundaries = [0];
    for (const segment of segmenter.segment(value) as Iterable<SegmenterSegment>) {
      boundaries.push(segment.index + segment.segment.length);
    }
    return Array.from(new Set(boundaries)).sort((left, right) => left - right);
  }

  const boundaries = [0];
  let offset = 0;
  for (const char of Array.from(value)) {
    offset += char.length;
    boundaries.push(offset);
  }
  return boundaries;
}

export function clampCursor(value: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return value.length;
  return Math.min(Math.max(0, Math.trunc(cursor)), value.length);
}

export function previousGrapheme(value: string, cursor: number): number {
  const current = clampCursor(value, cursor);
  const boundaries = graphemeBoundaries(value);
  for (let index = boundaries.length - 1; index >= 0; index--) {
    const boundary = boundaries[index] ?? 0;
    if (boundary < current) return boundary;
  }
  return 0;
}

function nextGrapheme(value: string, cursor: number): number {
  const current = clampCursor(value, cursor);
  for (const boundary of graphemeBoundaries(value)) {
    if (boundary > current) return boundary;
  }
  return value.length;
}

function isWhitespace(char: string | undefined): boolean {
  return !char || /\s/u.test(char);
}

export function previousWordBoundary(value: string, cursor: number): number {
  const chars = Array.from(value);
  const boundaries = graphemeBoundaries(value);
  let boundaryIndex = boundaries.findIndex((boundary) => boundary >= clampCursor(value, cursor));
  if (boundaryIndex < 0) boundaryIndex = boundaries.length - 1;

  while (boundaryIndex > 0 && isWhitespace(chars[boundaryIndex - 1])) {
    boundaryIndex--;
  }
  while (boundaryIndex > 0 && !isWhitespace(chars[boundaryIndex - 1])) {
    boundaryIndex--;
  }

  return boundaries[boundaryIndex] ?? 0;
}

export function nextWordBoundary(value: string, cursor: number): number {
  const chars = Array.from(value);
  const boundaries = graphemeBoundaries(value);
  let boundaryIndex = boundaries.findIndex((boundary) => boundary >= clampCursor(value, cursor));
  if (boundaryIndex < 0) boundaryIndex = boundaries.length - 1;

  while (boundaryIndex < chars.length && !isWhitespace(chars[boundaryIndex])) {
    boundaryIndex++;
  }
  while (boundaryIndex < chars.length && isWhitespace(chars[boundaryIndex])) {
    boundaryIndex++;
  }

  return boundaries[boundaryIndex] ?? value.length;
}

function replaceRange(value: string, start: number, end: number, replacement = ""): string {
  return `${value.slice(0, start)}${replacement}${value.slice(end)}`;
}

function sanitizePrintableInput(input: string): string {
  return stripCsiSequences(input)
    .replace(/^\[[:?>]?\d+(?:;\d+)*c$/u, "")
    .replace(/^[\r\n]+|[\r\n]+$/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\p{Cc}+/gu, "");
}

function stripCsiSequences(input: string): string {
  const escape = String.fromCharCode(27);
  let output = "";
  for (let index = 0; index < input.length; index++) {
    if (input[index] !== escape || input[index + 1] !== "[") {
      output += input[index];
      continue;
    }

    index += 2;
    while (index < input.length) {
      const code = input.charCodeAt(index);
      if (code >= 0x40 && code <= 0x7e) break;
      index++;
    }
  }
  return output;
}

export function createLineEditorState(value = ""): LineEditorState {
  return {
    value,
    cursor: value.length,
    killRing: "",
  };
}

export function applyLineEditorInput(
  state: LineEditorState,
  input: string,
  key: LineEditorKey,
): LineEditorResult {
  const cursor = clampCursor(state.value, state.cursor);
  const current: LineEditorState = { ...state, cursor };
  const safeInput = sanitizePrintableInput(input);
  const lowerInput = safeInput.toLowerCase();

  if (key.return) {
    return { state: current, handled: true, submitted: true };
  }

  if (key.home || (key.ctrl && lowerInput === "a") || input === "\x01") {
    return { state: { ...current, cursor: 0 }, handled: true, submitted: false };
  }

  if (key.end || (key.ctrl && lowerInput === "e") || input === "\x05") {
    return {
      state: { ...current, cursor: current.value.length },
      handled: true,
      submitted: false,
    };
  }

  if ((key.leftArrow && key.ctrl) || (key.meta && lowerInput === "b")) {
    return {
      state: { ...current, cursor: previousWordBoundary(current.value, cursor) },
      handled: true,
      submitted: false,
    };
  }

  if ((key.rightArrow && key.ctrl) || (key.meta && lowerInput === "f")) {
    return {
      state: { ...current, cursor: nextWordBoundary(current.value, cursor) },
      handled: true,
      submitted: false,
    };
  }

  if (key.leftArrow || (key.ctrl && lowerInput === "b") || input === "\x02") {
    return {
      state: { ...current, cursor: previousGrapheme(current.value, cursor) },
      handled: true,
      submitted: false,
    };
  }

  if (key.rightArrow || (key.ctrl && lowerInput === "f") || input === "\x06") {
    return {
      state: { ...current, cursor: nextGrapheme(current.value, cursor) },
      handled: true,
      submitted: false,
    };
  }

  if ((key.ctrl && lowerInput === "u") || input === "\x15") {
    return {
      state: {
        value: current.value.slice(cursor),
        cursor: 0,
        killRing: current.value.slice(0, cursor),
      },
      handled: true,
      submitted: false,
    };
  }

  if ((key.ctrl && lowerInput === "k") || input === "\x0b") {
    return {
      state: {
        value: current.value.slice(0, cursor),
        cursor,
        killRing: current.value.slice(cursor),
      },
      handled: true,
      submitted: false,
    };
  }

  if ((key.ctrl && lowerInput === "w") || input === "\x17") {
    const start = previousWordBoundary(current.value, cursor);
    return {
      state: {
        value: replaceRange(current.value, start, cursor),
        cursor: start,
        killRing: current.value.slice(start, cursor),
      },
      handled: true,
      submitted: false,
    };
  }

  if ((key.ctrl && lowerInput === "y") || input === "\x19") {
    if (!current.killRing) {
      return { state: current, handled: true, submitted: false };
    }
    return {
      state: {
        ...current,
        value: replaceRange(current.value, cursor, cursor, current.killRing),
        cursor: cursor + current.killRing.length,
      },
      handled: true,
      submitted: false,
    };
  }

  if (key.backspace) {
    const start = previousGrapheme(current.value, cursor);
    return {
      state: {
        ...current,
        value: replaceRange(current.value, start, cursor),
        cursor: start,
      },
      handled: true,
      submitted: false,
    };
  }

  if (key.delete) {
    const end = nextGrapheme(current.value, cursor);
    return {
      state: {
        ...current,
        value: replaceRange(current.value, cursor, end),
      },
      handled: true,
      submitted: false,
    };
  }

  if (
    input &&
    !key.ctrl &&
    !key.meta &&
    !key.upArrow &&
    !key.downArrow &&
    !key.tab &&
    !key.escape
  ) {
    if (!safeInput) {
      return { state: current, handled: true, submitted: false };
    }
    return {
      state: {
        ...current,
        value: replaceRange(current.value, cursor, cursor, safeInput),
        cursor: cursor + safeInput.length,
      },
      handled: true,
      submitted: false,
    };
  }

  return { state: current, handled: false, submitted: false };
}

export function splitCursor(
  value: string,
  cursor: number,
): {
  before: string;
  cursorChar: string;
  after: string;
} {
  const safeCursor = clampCursor(value, cursor);
  const end = nextGrapheme(value, safeCursor);

  return {
    before: value.slice(0, safeCursor),
    cursorChar: value.slice(safeCursor, end),
    after: value.slice(end),
  };
}

export function getLineEditorViewport(
  value: string,
  cursor: number,
  maxWidth?: number,
): LineEditorViewport {
  const safeCursor = clampCursor(value, cursor);
  if (!maxWidth || maxWidth <= 0 || measureColumns(value) <= maxWidth) {
    return { value, cursor: safeCursor };
  }

  const width = Math.max(1, Math.trunc(maxWidth));
  const boundaries = graphemeBoundaries(value);
  const graphemes: { readonly start: number; readonly end: number; readonly cols: number }[] = [];
  for (let index = 0; index < boundaries.length - 1; index++) {
    const start = boundaries[index] ?? 0;
    const end = boundaries[index + 1] ?? start;
    graphemes.push({ start, end, cols: measureColumns(value.slice(start, end)) });
  }
  if (graphemes.length === 0) {
    return { value, cursor: safeCursor };
  }

  let cursorIndex = graphemes.length;
  for (let index = 0; index < graphemes.length; index++) {
    const grapheme = graphemes[index];
    if (grapheme && safeCursor < grapheme.end) {
      cursorIndex = index;
      break;
    }
  }

  // Keep the cursor grapheme inside [startIndex, endIndex) within `width` columns.
  const requiredEnd = cursorIndex < graphemes.length ? cursorIndex + 1 : graphemes.length;
  let colsToCursor = 0;
  for (let index = 0; index < requiredEnd; index++) {
    colsToCursor += graphemes[index]?.cols ?? 0;
  }

  let startIndex = 0;
  let endIndex = 0;
  let usedCols = 0;

  if (colsToCursor <= width) {
    while (endIndex < graphemes.length) {
      const cols = graphemes[endIndex]?.cols ?? 0;
      if (endIndex > 0 && usedCols + cols > width) break;
      usedCols += cols;
      endIndex += 1;
    }
  } else {
    endIndex = requiredEnd;
    startIndex = endIndex;
    while (startIndex > 0) {
      const cols = graphemes[startIndex - 1]?.cols ?? 0;
      if (startIndex < endIndex && usedCols + cols > width) break;
      usedCols += cols;
      startIndex -= 1;
    }
    while (endIndex < graphemes.length) {
      const cols = graphemes[endIndex]?.cols ?? 0;
      if (usedCols + cols > width) break;
      usedCols += cols;
      endIndex += 1;
    }
  }

  const sliceStart = graphemes[startIndex]?.start ?? 0;
  const sliceEnd = graphemes[endIndex - 1]?.end ?? sliceStart;
  return {
    value: value.slice(sliceStart, sliceEnd),
    cursor: Math.max(0, safeCursor - sliceStart),
  };
}

export function useLineEditor({
  value,
  onChange,
  onSubmit,
  focus = true,
}: {
  value: string;
  onChange: (nextValue: string) => void;
  onSubmit?: (value: string) => void;
  /** Regaining focus puts the caret back at the end of the text. */
  focus?: boolean;
}) {
  const [cursor, setCursor] = useState(value.length);
  const [killRing, setKillRing] = useState("");
  const [initialState] = useState(() => createLineEditorState(value));
  const stateRef = useRef(initialState);
  const wasFocused = useRef(focus);

  useEffect(() => {
    // An external value change (not from handleInput) puts the caret at the
    // end so Ctrl+U clears the whole field instead of nothing at cursor 0.
    const nextCursor =
      value !== stateRef.current.value ? value.length : clampCursor(value, stateRef.current.cursor);
    stateRef.current = {
      value,
      cursor: nextCursor,
      killRing: stateRef.current.killRing,
    };
    setCursor(nextCursor);
  }, [value]);

  // Leaving the field for the list and coming back used to restore the caret
  // wherever it happened to be sitting — often mid-word, so the next keystroke
  // landed inside the existing text instead of continuing it. Returning to a
  // filled field means "keep typing", so snap to the end. Only on the
  // unfocused → focused edge, so it never fights arrow keys while focused.
  useEffect(() => {
    if (focus && !wasFocused.current) {
      const end = stateRef.current.value.length;
      stateRef.current = { ...stateRef.current, cursor: end };
      setCursor(end);
    }
    wasFocused.current = focus;
  }, [focus]);

  const handleInput = useCallback(
    (input: string, key: LineEditorKey): boolean => {
      const current = stateRef.current;
      const result = applyLineEditorInput(current, input, key);
      if (!result.handled) return false;

      stateRef.current = result.state;
      setCursor(result.state.cursor);
      setKillRing(result.state.killRing);
      if (result.state.value !== current.value) {
        onChange(result.state.value);
      }
      if (result.submitted) {
        onSubmit?.(result.state.value);
      }

      return true;
    },
    [onChange, onSubmit],
  );

  const setValue = useCallback(
    (nextValue: string, nextCursor = nextValue.length) => {
      stateRef.current = {
        value: nextValue,
        cursor: clampCursor(nextValue, nextCursor),
        killRing: stateRef.current.killRing,
      };
      onChange(nextValue);
      setCursor(stateRef.current.cursor);
    },
    [onChange],
  );

  // Input events can arrive before React commits the displayed value. Submit
  // from the editor's event-owned draft, never from a previous render.
  const getValue = useCallback(() => stateRef.current.value, []);

  return {
    cursor: clampCursor(value, cursor),
    killRing,
    handleInput,
    getValue,
    setCursor,
    setValue,
  };
}
