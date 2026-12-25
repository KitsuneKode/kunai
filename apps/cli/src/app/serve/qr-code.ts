/**
 * A QR code for one short address, drawn in the terminal.
 *
 * Byte mode, error correction L, versions 1 to 5: up to 106 bytes, which is
 * twice what a home address with its secret needs, and the sizes where the
 * whole code is a single block.
 */

/** Data and error-correction codewords for versions 1 to 5 at level L. */
const BLOCKS = [
  { data: 19, ec: 7 },
  { data: 34, ec: 10 },
  { data: 55, ec: 15 },
  { data: 80, ec: 20 },
  { data: 108, ec: 26 },
] as const;

type Grid = (boolean | undefined)[][];

const LOG = new Uint8Array(256);
const EXP = new Uint8Array(512);
for (let power = 0, value = 1; power < 255; power += 1) {
  EXP[power] = value;
  EXP[power + 255] = value;
  LOG[value] = power;
  value = value & 0x80 ? (value << 1) ^ 0x11d : value << 1;
}

const at = (values: ArrayLike<number>, index: number) => values[index] ?? 0;
const multiply = (a: number, b: number) =>
  a === 0 || b === 0 ? 0 : at(EXP, at(LOG, a) + at(LOG, b));

function errorCorrection(data: readonly number[], count: number): number[] {
  let generator = [1];
  for (let root = 0; root < count; root += 1) {
    const next = Array.from({ length: generator.length + 1 }, () => 0);
    generator.forEach((term, index) => {
      next[index] = at(next, index) ^ term;
      next[index + 1] = at(next, index + 1) ^ multiply(term, at(EXP, root));
    });
    generator = next;
  }
  const remainder = [...data, ...Array.from({ length: count }, () => 0)];
  data.forEach((_, index) => {
    const lead = at(remainder, index);
    generator.forEach((term, offset) => {
      remainder[index + offset] = at(remainder, index + offset) ^ multiply(term, lead);
    });
  });
  return remainder.slice(data.length);
}

function codewords(bytes: Uint8Array, block: (typeof BLOCKS)[number]): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit -= 1) bits.push((value >> bit) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, block.data * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data = Array.from({ length: bits.length / 8 }, (_, index) =>
    bits.slice(index * 8, index * 8 + 8).reduce((value, bit) => (value << 1) | bit, 0),
  );
  for (let pad = 0; data.length < block.data; pad += 1) data.push(pad % 2 === 0 ? 0xec : 0x11);
  return [...data, ...errorCorrection(data, block.ec)];
}

/** Everything whose place is fixed by the version, so data must go around it. */
function frame(version: number): Grid {
  const size = 17 + version * 4;
  const grid: Grid = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => undefined),
  );
  const set = (row: number, column: number, dark: boolean) => {
    const line = grid[row];
    if (line && column >= 0 && column < size) line[column] = dark;
  };
  for (const [top, left] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let row = -1; row <= 7; row += 1)
      for (let column = -1; column <= 7; column += 1) {
        const ring = Math.max(Math.abs(row - 3), Math.abs(column - 3));
        set(top + row, left + column, ring !== 2 && ring < 4);
      }
  }
  for (let index = 8; index < size - 8; index += 1) {
    set(6, index, index % 2 === 0);
    set(index, 6, index % 2 === 0);
  }
  if (version > 1) {
    const centre = size - 7;
    for (let row = -2; row <= 2; row += 1)
      for (let column = -2; column <= 2; column += 1)
        set(centre + row, centre + column, Math.max(Math.abs(row), Math.abs(column)) !== 1);
  }
  return grid;
}

/** The two copies of the format bits: which cell holds bit 14 down to 0. */
function formatCells(size: number): readonly (readonly [number, number])[][] {
  const first: [number, number][] = [
    ...[0, 1, 2, 3, 4, 5, 7, 8].map((column): [number, number] => [8, column]),
    ...[7, 5, 4, 3, 2, 1, 0].map((row): [number, number] => [row, 8]),
  ];
  const second: [number, number][] = [
    ...Array.from({ length: 7 }, (_, index): [number, number] => [size - 1 - index, 8]),
    ...Array.from({ length: 8 }, (_, index): [number, number] => [8, size - 8 + index]),
  ];
  return [first, second];
}

function formatBits(mask: number): number {
  const data = (0b01 << 3) | mask;
  let remainder = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1)
    if ((remainder >> bit) & 1) remainder ^= 0x537 << (bit - 10);
  return ((data << 10) | remainder) ^ 0x5412;
}

const MASKS: readonly ((row: number, column: number) => boolean)[] = [
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_row, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
];

/** How hard a pattern is to read: long runs, solid squares, false corners, too much of one shade. */
function penalty(code: readonly (readonly boolean[])[]): number {
  const size = code.length;
  const dark = (row: number, column: number) => code[row]?.[column] === true;
  let score = 0;
  let total = 0;
  for (const across of [true, false])
    for (let line = 0; line < size; line += 1) {
      const cells = Array.from({ length: size }, (_, index) =>
        across ? dark(line, index) : dark(index, line),
      );
      const text = cells.map(Number).join("");
      for (const run of text.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      score += 40 * (text.match(/(?=10111010000|00001011101)/g)?.length ?? 0);
      if (across) total += cells.filter(Boolean).length;
    }
  for (let row = 0; row < size - 1; row += 1)
    for (let column = 0; column < size - 1; column += 1) {
      const same = [dark(row, column + 1), dark(row + 1, column), dark(row + 1, column + 1)];
      if (same.every((cell) => cell === dark(row, column))) score += 3;
    }
  return score + 10 * Math.floor(Math.abs((total * 100) / size ** 2 - 50) / 5);
}

/** The code as rows of dark cells, or null for text longer than 106 bytes. */
export function qrCode(text: string): readonly (readonly boolean[])[] | null {
  const bytes = new TextEncoder().encode(text);
  const index = BLOCKS.findIndex(({ data }) => bytes.length <= data - 2);
  const block = BLOCKS[index];
  if (!block) return null;
  const grid = frame(index + 1);
  const size = grid.length;
  const reserved = new Set(
    formatCells(size).flatMap((cells) => cells.map(([r, c]) => r * size + c)),
  );
  reserved.add((size - 8) * size + 8);

  const bits = codewords(bytes, block).flatMap((word) =>
    Array.from({ length: 8 }, (_, bit) => ((word >> (7 - bit)) & 1) === 1),
  );
  const place = new Map<number, boolean>();
  let next = 0;
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = up ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        const cell = row * size + column;
        if (grid[row]?.[column] !== undefined || reserved.has(cell)) continue;
        // A few cells are left over; they count as light before the mask.
        place.set(cell, bits[next] ?? false);
        next += 1;
      }
    }
    up = !up;
  }

  const drawn = MASKS.map((mask, number) => {
    const code = grid.map((line, row) =>
      line.map((cell, column) => {
        if (cell !== undefined) return cell;
        return (place.get(row * size + column) ?? false) !== mask(row, column);
      }),
    );
    const format = formatBits(number);
    for (const cells of formatCells(size))
      cells.forEach(([row, column], bit) => {
        const line = code[row];
        if (line) line[column] = ((format >> (14 - bit)) & 1) === 1;
      });
    const line = code[size - 8];
    if (line) line[8] = true;
    return code;
  });
  return drawn.reduce((best, code) => (penalty(code) < penalty(best) ? code : best));
}

const MARGIN = 2;

/**
 * Two rows of cells per line of text, black on white whatever the terminal's
 * colours are: phones do not read a light code on a dark ground.
 */
export function drawQrCode(code: readonly (readonly boolean[])[]): string {
  const dark = (row: number, column: number) => code[row]?.[column] === true;
  const span = Array.from({ length: code.length + MARGIN * 2 }, (_, index) => index - MARGIN);
  return span
    .filter((_, index) => index % 2 === 0)
    .map((row) => {
      const cells = span.map((column) => {
        const top = dark(row, column);
        const bottom = dark(row + 1, column);
        return top ? (bottom ? "█" : "▀") : bottom ? "▄" : " ";
      });
      return `\u001b[38;2;0;0;0;48;2;255;255;255m${cells.join("")}\u001b[0m`;
    })
    .join("\n");
}
