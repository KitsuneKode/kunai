/**
 * Where Kanna can stand on a page.
 *
 * She only uses real edges: the top of a card, a figure, a table, the install
 * box, the footer. A stretch of an edge counts when nothing you could read or
 * press sits in the space her body would take, so she never covers either.
 */
import type { KannaLedge } from "@kunai/design/kanna";

export type Box = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

/** Every element with a top edge you can see. */
const EDGES = [
  "footer.kunai-site-footer",
  ".stage-install__row",
  ".stage-kinds article",
  ".stage figure",
  ".stage details",
  "[data-kanna-edge]",
  "article figure",
  "article table",
  "article blockquote",
  "article [data-card]",
  "article [class*='card']",
  ".kunai-fox-banner",
  "main > section",
].join(",");

/** What she must never stand in front of. */
const CONTENT =
  "h1,h2,h3,h4,h5,h6,p,a,button,summary,code,pre,img,picture,video,canvas,li,label,input,select,td,th,dt,dd,svg";

/** Chrome that stays put while the page moves under it. */
const FIXED = "header,#nd-nav,#nd-subnav,#nd-sidebar,#nd-toc,[role='dialog'],.kanna";

/** Her body is narrower than her frame; this much of it needs clear air. */
const BODY_WIDTH = 0.72;
const BODY_HEIGHT = 0.86;
/** She turns and naps in her own space, so a stretch has to be longer than her. */
const SHORTEST = 1.7;

/** The parts of an edge with nothing standing in the air above it. */
export function openStretches(
  edge: Box,
  content: readonly Box[],
  size: number,
): readonly (readonly [left: number, right: number])[] {
  const air = { top: edge.top - size * BODY_HEIGHT, bottom: edge.top - 1 };
  const taken = content
    .filter((box) => box.bottom > air.top && box.top < air.bottom)
    .filter((box) => box.right > edge.left && box.left < edge.right)
    .toSorted((a, b) => a.left - b.left);
  const open: [number, number][] = [];
  let from = edge.left;
  for (const box of taken) {
    if (box.left > from) open.push([from, box.left]);
    from = Math.max(from, box.right);
  }
  if (from < edge.right) open.push([from, edge.right]);
  return open.filter(([left, right]) => right - left >= size * SHORTEST);
}

export function toLedges(
  edges: readonly Box[],
  content: readonly Box[],
  size: number,
  page: string,
): readonly KannaLedge[] {
  const inset = (size * BODY_WIDTH) / 2 + 4;
  return edges.flatMap((edge, index) =>
    openStretches(edge, content, size).map(([left, right], part) => ({
      id: `${page}#${index}.${part}`,
      left: left + inset,
      right: right - inset,
      y: edge.top,
    })),
  );
}

function boxOf(rect: DOMRect): Box {
  const { scrollX: dx, scrollY: dy } = window;
  return {
    left: rect.left + dx,
    right: rect.right + dx,
    top: rect.top + dy,
    bottom: rect.bottom + dy,
  };
}

/** Words take the lines they are set on, not the column they are set in. */
function textBoxes(element: Element, range: Range): readonly Box[] {
  range.selectNodeContents(element);
  return [...range.getClientRects()].map(boxOf);
}

const TEXT = /^(H[1-6]|P|LI|DT|DD|SUMMARY)$/;

/** Read the page once. Call it when the page is idle, never while it scrolls. */
export function findLedges(size: number): readonly KannaLedge[] {
  const width = document.documentElement.clientWidth;
  const edges: { readonly element: Element; readonly box: Box }[] = [];
  for (const element of document.querySelectorAll(EDGES)) {
    if (element.closest(FIXED)) continue;
    const box = boxOf(element.getBoundingClientRect());
    if (box.right - box.left < size * 2 || box.bottom - box.top < 8) continue;
    edges.push({
      element,
      box: { ...box, left: Math.max(0, box.left), right: Math.min(width, box.right) },
    });
  }
  const near = (box: Box) =>
    edges.some((edge) => box.bottom > edge.box.top - size && box.top < edge.box.top);
  const range = document.createRange();
  const content: Box[] = [];
  for (const element of document.querySelectorAll(CONTENT)) {
    const box = boxOf(element.getBoundingClientRect());
    if (box.right <= box.left || !near(box) || element.closest(FIXED)) continue;
    if (TEXT.test(element.tagName)) content.push(...textBoxes(element, range));
    else content.push(box);
  }
  range.detach();
  return toLedges(
    edges.map((edge) => edge.box),
    content,
    size,
    window.location.pathname,
  );
}
