import type { Category, CategorySection, CategorySectionId } from "@/domain/search/categories";

export type CategoryCell =
  | {
      readonly kind: "category";
      readonly id: string;
      readonly label: string;
      readonly category: Category;
      readonly index: number;
    }
  | {
      readonly kind: "surprise";
      readonly id: "surprise";
      readonly label: "Surprise me";
      readonly index: number;
    };

export type CategoryGridLine =
  | {
      readonly kind: "header";
      readonly id: string;
      readonly section: CategorySectionId;
      readonly label: string;
    }
  | {
      readonly kind: "row";
      readonly id: string;
      readonly section: CategorySectionId;
      readonly cells: readonly CategoryCell[];
    };

const COLUMN_GAP = 2;

export function categoryColumnsFor(
  section: CategorySectionId,
  width: number,
  plain: boolean,
): number {
  if (plain || width < 48) return 1;
  if (section === "genre" || section === "decade" || section === "type") {
    if (width >= 88) return 4;
    if (width >= 66) return 3;
    return 2;
  }
  if (width >= 72) return 3;
  return 2;
}

export function cellWidthFor(width: number, columns: number): number {
  if (columns <= 1) return width;
  return Math.max(12, Math.floor((width - COLUMN_GAP * (columns - 1)) / columns));
}

export type CategoryGrid = {
  readonly lines: readonly CategoryGridLine[];
  readonly items: readonly CategoryCell[];
  readonly itemLineIndex: readonly number[];
  readonly itemCoords: readonly { readonly line: number; readonly col: number }[];
};

export function buildCategoryGrid(input: {
  readonly sections: readonly CategorySection[];
  readonly width: number;
  readonly plain: boolean;
  readonly includeSurprise: boolean;
}): CategoryGrid {
  const { sections, width, plain, includeSurprise } = input;
  const lines: CategoryGridLine[] = [];
  const items: CategoryCell[] = [];
  const itemLineIndex: number[] = [];
  const itemCoords: { readonly line: number; readonly col: number }[] = [];

  for (const section of sections) {
    lines.push({
      kind: "header",
      id: `header:${section.id}`,
      section: section.id,
      label: section.label,
    });

    const sectionCells: CategoryCell[] = section.items.map((category) => {
      const index = items.length;
      const cell: CategoryCell = {
        kind: "category",
        id: category.id,
        label: category.name,
        category,
        index,
      };
      items.push(cell);
      return cell;
    });

    if (includeSurprise && section.id === "start") {
      sectionCells.push({
        kind: "surprise",
        id: "surprise",
        label: "Surprise me",
        index: items.length,
      });
      const surprise = sectionCells[sectionCells.length - 1];
      if (surprise) items.push(surprise);
    }

    const columns = categoryColumnsFor(section.id, width, plain);
    for (let offset = 0; offset < sectionCells.length; offset += columns) {
      const cells = sectionCells.slice(offset, offset + columns);
      const lineIdx = lines.length;
      lines.push({
        kind: "row",
        id: `row:${section.id}:${offset}`,
        section: section.id,
        cells,
      });
      for (let col = 0; col < cells.length; col += 1) {
        const cell = cells[col];
        if (!cell) continue;
        itemLineIndex[cell.index] = lineIdx;
        itemCoords[cell.index] = { line: lineIdx, col };
      }
    }
  }

  return { lines, items, itemLineIndex, itemCoords };
}

/** Move selection in a mixed-column grid using arrow keys. */
export function moveCategorySelection(
  grid: ReturnType<typeof buildCategoryGrid>,
  current: number,
  direction: "up" | "down" | "left" | "right",
): number {
  const count = grid.items.length;
  if (count === 0) return 0;
  const at = Math.max(0, Math.min(current, count - 1));

  if (direction === "left") return (at - 1 + count) % count;
  if (direction === "right") return (at + 1) % count;

  const coord = grid.itemCoords[at];
  if (!coord) return at;
  const step = direction === "down" ? 1 : -1;

  for (
    let lineIdx = coord.line + step;
    lineIdx >= 0 && lineIdx < grid.lines.length;
    lineIdx += step
  ) {
    const line = grid.lines[lineIdx];
    if (line?.kind !== "row" || line.cells.length === 0) continue;
    const targetCol = Math.min(coord.col, line.cells.length - 1);
    return line.cells[targetCol]?.index ?? at;
  }

  // Wrap around when stepping past the first or last row.
  const wrappedRows = grid.lines.filter(
    (line): line is Extract<CategoryGridLine, { kind: "row" }> =>
      line.kind === "row" && line.cells.length > 0,
  );
  const edgeRow = direction === "down" ? wrappedRows[0] : wrappedRows[wrappedRows.length - 1];
  if (!edgeRow) return at;
  const targetCol = Math.min(coord.col, edgeRow.cells.length - 1);
  return edgeRow.cells[targetCol]?.index ?? at;
}

export const CATEGORY_COLUMN_GAP = COLUMN_GAP;
