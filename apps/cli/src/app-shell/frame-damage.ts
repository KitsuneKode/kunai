// Writing text around the pictures
//
// Sixel and inline images live in the cells, so writing over a cell removes that
// piece of the picture, and erasing to the end of a line removes a strip of it. Ink
// rewrites whole lines. Here each line it changed is cut at the pictures on it, so
// they stay on screen and are not sent again for a clock that ticked beside them.

type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** Rows from the top of the screen, or "all" when the whole frame was drawn again. */
export type FrameDamage = "all" | ReadonlySet<number>;

const WHOLE_FRAME = ["\x1b[2K", "\x1b[2J", "\x1b[J", "\x1b[0J"];
// oxlint-disable-next-line eslint/no-control-regex -- terminal sequences start with ESC
const TO_FIRST_ROW = /\x1b\[\d*A/;
// oxlint-disable-next-line eslint/no-control-regex -- terminal sequences start with ESC
const ROW_END = /(\x1b\[E|\n)/;
/** A line Ink changed: go to a column, erase the rest, write the rest. */
// oxlint-disable-next-line eslint/no-control-regex -- terminal sequences start with ESC
const CHANGED_LINE = /^\x1b\[(\d*)G\x1b\[K/;
const ERASE_TO_END = "\x1b[K";
const RESET = "\x1b[0m";
/** Ink ends a synchronized update with this; the terminal shows the frame when it arrives. */
const END_SYNCHRONIZED = "\x1b[?2026l";

const toColumn = (column: number): string => `\x1b[${column + 1}G`;

/** The line cut at its pictures, or null when it has something to say under one. */
function writeAround(line: string, pictures: readonly Rect[]): string | null {
  const head = CHANGED_LINE.exec(line);
  if (!head) return null;
  const start = Math.max(0, Number(head[1] || 1) - 1);
  const text = line.slice(head[0].length);
  let out = "";
  let column = start;
  for (const { x, width } of pictures) {
    const end = x + width;
    if (end <= column) continue;
    const from = Math.max(0, x - start);
    if (Bun.stripANSI(Bun.sliceAnsi(text, from, end - start)).trim() !== "") return null;
    if (x > column) {
      const words = Bun.sliceAnsi(text, column - start, from);
      out += `${toColumn(column)}\x1b[${x - column}X${words}${RESET}`;
    }
    column = end;
  }
  return `${out}${toColumn(column)}${ERASE_TO_END}${Bun.sliceAnsi(text, column - start)}`;
}

type KeptFrame = {
  readonly text: string;
  /** Rows where a picture could not be kept. Null when none was hit. */
  readonly damage: FrameDamage | null;
};

/** What to write so these pictures survive, and the rows where they could not. */
export function keepPictures(chunk: string, pictures: readonly Rect[]): KeptFrame {
  if (WHOLE_FRAME.some((sequence) => chunk.includes(sequence))) {
    return { text: chunk, damage: "all" };
  }
  const start = TO_FIRST_ROW.exec(chunk);
  if (!start) return { text: chunk, damage: chunk.includes("\n") ? "all" : null };

  const at = start.index + start[0].length;
  const across = [...pictures].sort((a, b) => a.x - b.x);
  const rows = new Set<number>();
  // Split keeps the separators, so every other part is a line.
  const parts = chunk.slice(at).split(ROW_END);
  for (let part = 0; part < parts.length; part += 2) {
    const line = parts[part] ?? "";
    if (!line.includes(ERASE_TO_END)) continue;
    const row = part / 2;
    const here = across.filter(({ y, height }) => row >= y && row < y + height);
    const around = here.length > 0 ? writeAround(line, here) : null;
    if (around === null) rows.add(row);
    else parts[part] = around;
  }
  return { text: chunk.slice(0, at) + parts.join(""), damage: rows.size > 0 ? rows : null };
}

export type FrameListener = {
  /** The pictures on screen that this frame should leave alone. */
  readonly pictures: () => readonly Rect[];
  /** A frame reached the terminal and rewrote these rows. */
  readonly damaged: (damage: FrameDamage) => void;
  /** The last chance to draw before the terminal shows a synchronized frame. */
  readonly settle: () => void;
};

/** Ink's output, written around the pictures, with the rows that hit one reported. */
export function watchFrames(
  stdout: NodeJS.WriteStream,
  listener: FrameListener,
): NodeJS.WriteStream {
  const write = (chunk: string | Uint8Array, done?: () => void): boolean => {
    if (chunk instanceof Uint8Array) {
      const sent = stdout.write(chunk, done);
      listener.damaged("all");
      return sent;
    }
    // Drawn inside the update, so the picture and the text change together.
    if (chunk === END_SYNCHRONIZED) listener.settle();
    const { text, damage } = keepPictures(chunk, listener.pictures());
    const sent = stdout.write(text, done);
    if (damage) listener.damaged(damage);
    return sent;
  };
  // Size and terminal facts are read through. Listeners go on the real stream,
  // which is the one that hears about a resize.
  return Object.create(stdout, {
    write: { value: write },
    on: { value: stdout.on.bind(stdout) },
    once: { value: stdout.once.bind(stdout) },
    prependListener: { value: stdout.prependListener.bind(stdout) },
    addListener: { value: stdout.addListener.bind(stdout) },
    off: { value: stdout.off.bind(stdout) },
    removeListener: { value: stdout.removeListener.bind(stdout) },
  });
}
