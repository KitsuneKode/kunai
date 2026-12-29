import { afterEach, describe, expect, test } from "bun:test";

import type { ListAction } from "@/app-shell/lists/list-model";
import { StageList, type StageListProps } from "@/app-shell/lists/stage-list";
import { act, useState } from "react";

import { InListHost, listHostFixture } from "../../../support/list-host-fixture";
import { renderWithPointer } from "../../../support/pointer-render";

type Row = { readonly id: string; readonly title: string };

const KEYS = {
  up: "\u001b[A",
  down: "\u001b[B",
  right: "\u001b[C",
  shiftDown: "\u001b[1;2B",
  del: "\u001b[3~",
  backspace: "\u007f",
  enter: "\r",
  tab: "\t",
  pageDown: "\u001b[6~",
  end: "\u001b[F",
  undo: "\u001a",
  // The unambiguous form terminals send with the keyboard protocol on: no wait for more bytes.
  escape: "\u001b[27u",
} as const;

const rows = (count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({ id: `r${index}`, title: `Title ${index}` }));

let unmount = () => {};
afterEach(() => unmount());

function open(
  options: {
    readonly items?: readonly Row[];
    readonly actions?: (row: Row, calls: string[]) => readonly ListAction[];
    readonly host?: Parameters<typeof listHostFixture>[0];
    readonly rowOf?: StageListProps<Row>["rowOf"];
    readonly rows?: number;
    readonly columns?: number;
  } & Partial<Omit<StageListProps<Row>, "items" | "actionsOf" | "rowOf">> = {},
) {
  const { items = rows(5), actions, host: hostOptions, columns = 110, ...rest } = options;
  const { rows: height = 30, rowOf, ...list } = rest;
  const host = listHostFixture(hostOptions);
  const { calls } = host;
  const orders: string[][] = [];
  function Harness() {
    const [order, setOrder] = useState(items);
    return (
      <InListHost host={host}>
        <StageList
          name="Things"
          items={order}
          idOf={(row) => row.id}
          textOf={(row) => row.title.toLowerCase()}
          rowOf={rowOf ?? ((row) => ({ title: row.title }))}
          actionsOf={(row) =>
            actions?.(row, calls) ?? [
              { id: "play", label: "Play", run: () => void calls.push(`play:${row.id}`) },
              { id: "details", label: "Details", run: () => void calls.push(`details:${row.id}`) },
              { id: "remove", label: "Remove", run: () => void calls.push(`remove:${row.id}`) },
            ]
          }
          empty={{ title: "Nothing here" }}
          {...list}
          onReorder={
            list.onReorder
              ? (ids, moved) => {
                  orders.push([...ids]);
                  list.onReorder?.(ids, moved);
                  setOrder(ids.flatMap((id) => order.find((row) => row.id === id) ?? []));
                }
              : undefined
          }
        />
      </InListHost>
    );
  }
  const ui = renderWithPointer(<Harness />, { columns, rows: height });
  ({ unmount } = ui);
  return { ui, host, calls, orders, press: (...keys: string[]) => ui.stdin.enqueue(keys) };
}

test("a running action says Opening until it has words of its own", async () => {
  const work = Promise.withResolvers<void>();
  let say = (_words: string) => {};
  function Notices() {
    const [notice, setNotice] = useState("3 new");
    say = setNotice;
    return (
      <InListHost host={listHostFixture()}>
        <StageList
          name="Things"
          items={rows(1)}
          idOf={(row) => row.id}
          textOf={(row) => row.title}
          rowOf={(row) => ({ title: row.title })}
          actionsOf={() => [{ id: "go", label: "Go", run: () => work.promise }]}
          empty={{ title: "Nothing here" }}
          notice={notice}
        />
      </InListHost>
    );
  }
  const ui = renderWithPointer(<Notices />, { columns: 110, rows: 30 });
  ({ unmount } = ui);
  ui.stdin.enqueue([KEYS.enter]);
  expect(ui.lastFrame()).toContain("Opening");
  act(() => say("Downloading, 15 of 30 MB"));
  expect(ui.lastFrame()).toContain("Downloading, 15 of 30 MB");
  expect(ui.lastFrame()).not.toContain("Opening");
  await act(async () => work.resolve());
});

test("Escape in the same input burst as expand folds Queue without closing", () => {
  const { calls, press, ui } = open({ queueSheet: true, items: rows(3) });
  press("\x05", KEYS.escape);
  expect(ui.lastFrame()).toContain("expand");
  expect(calls).toEqual([]);
});

test("Queue expands and folds without losing the selected row, and Ctrl+N removes it", () => {
  const { calls, press, ui } = open({ queueSheet: true, items: rows(3) });
  expect(ui.lastFrame()).toContain("expand");
  press(KEYS.down, "\x05");
  expect(ui.lastFrame()).toContain("compact");
  press(KEYS.escape);
  expect(ui.lastFrame()).toContain("expand");
  press("\x0e");
  expect(calls).toEqual(["remove:r1"]);
});

describe("keys", () => {
  test("Enter does the first thing for the row in focus, and arrows wrap", () => {
    const { calls, press } = open();
    press(KEYS.down, KEYS.enter);
    press(KEYS.up, KEYS.up, KEYS.enter);
    expect(calls).toEqual(["play:r1", "play:r4"]);
  });

  test("right arrow opens the row's actions; they run by name and Esc goes back first", () => {
    const { calls, press } = open();
    press(KEYS.right, KEYS.down, KEYS.enter);
    expect(calls).toEqual(["details:r0"]);
    press(KEYS.right);
    press(KEYS.escape);
    expect(calls).toEqual(["details:r0"]);
    press(KEYS.escape);
    expect(calls).toEqual(["details:r0", "close"]);
  });

  test("typing finds, Backspace edits what was typed and never removes a row", () => {
    const { calls, press, ui } = open();
    press("t", "i", "t", " ", "3");
    expect(ui.lastFrame()).toContain("Title 3");
    expect(ui.lastFrame()).not.toContain("Title 2");
    press(KEYS.backspace, "2", KEYS.enter);
    expect(calls).toEqual(["play:r2"]);
    press(KEYS.escape);
    expect(ui.lastFrame()).toContain("Title 0");
    expect(calls).toEqual(["play:r2"]);
    press(KEYS.backspace);
    expect(calls).toEqual(["play:r2"]);
  });

  test("typing on an empty list does not enter an invisible filter or trap Esc", () => {
    const { calls, press, ui } = open({ items: [] });
    expect(ui.lastFrame()).toContain("Nothing here");
    press("a", "b", "c");
    expect(ui.lastFrame()).toContain("Nothing here");
    expect(ui.lastFrame()).not.toContain("Nothing here called");
    press(KEYS.escape);
    expect(calls).toEqual(["close"]);
  });

  test("Delete runs the removal of the row, from the list and from its actions", () => {
    const { calls, press } = open();
    press(KEYS.del);
    press(KEYS.right, KEYS.del);
    expect(calls).toEqual(["remove:r0", "remove:r0"]);
  });

  test("what cannot be undone asks once, and any answer but Enter keeps it", () => {
    const { calls, press, ui } = open({
      actions: (row, log) => [
        {
          id: "remove",
          label: "Delete the file",
          confirm: "Delete this file?",
          run: () => void log.push(`gone:${row.id}`),
        },
      ],
    });
    press(KEYS.del);
    expect(ui.lastFrame()).toContain("Delete this file?");
    press("n");
    expect(ui.lastFrame()).not.toContain("Delete this file?");
    press(KEYS.del);
    press(KEYS.escape);
    expect(calls).toEqual([]);
    press(KEYS.del, KEYS.enter);
    expect(calls).toEqual(["gone:r0"]);
  });

  test("Ctrl+Z undoes, and does nothing when there is nothing to undo", () => {
    let live = false;
    let undone = 0;
    const { press } = open({
      host: {
        undo: {
          hasLiveUndo: () => live,
          undoLatest: () => {
            undone += 1;
            return { kind: "empty" };
          },
        },
      },
    });
    press(KEYS.undo);
    live = true;
    press(KEYS.undo);
    expect(undone).toBe(1);
  });

  test("Tab changes the list and starts at its top", () => {
    const seen: string[] = [];
    const { press } = open({
      tabs: [
        { id: "a", label: "First" },
        { id: "b", label: "Second" },
      ],
      tab: "a",
      onTab: (id) => seen.push(id),
    });
    press(KEYS.tab);
    expect(seen).toEqual(["b"]);
  });

  test("Shift and an arrow move the row and keep it in focus", () => {
    const { orders, calls, press } = open({ items: rows(3), onReorder: () => {} });
    press(KEYS.shiftDown);
    press(KEYS.shiftDown);
    // Already last: nothing to save.
    press(KEYS.shiftDown);
    press(KEYS.enter);
    expect(orders).toEqual([
      ["r1", "r0", "r2"],
      ["r1", "r2", "r0"],
    ]);
    expect(calls).toEqual(["play:r0"]);
  });

  test("a filtered list cannot be reordered: the hidden rows have places too", () => {
    const { orders, press } = open({ items: rows(3), onReorder: () => {} });
    press("t", KEYS.shiftDown);
    expect(orders).toEqual([]);
  });
});

describe("what went wrong", () => {
  test("a failure is said in its own words and the list stays usable", async () => {
    const { ui, press, calls } = open({
      actions: (row, log) => [
        {
          id: "play",
          label: "Play",
          run: async () => {
            log.push(`try:${row.id}`);
            throw new Error("That file is gone. Download it again.");
          },
        },
      ],
    });
    press(KEYS.enter);
    await act(async () => {});
    expect(ui.lastFrame()).toContain("That file is gone. Download it again.");
    press(KEYS.down, KEYS.enter);
    await act(async () => {});
    expect(calls).toEqual(["try:r0", "try:r1"]);
  });

  test("a second Enter while the first is still opening starts nothing twice", async () => {
    let finish = () => {};
    const { ui, press, calls } = open({
      actions: (row, log) => [
        {
          id: "play",
          label: "Play",
          run: () => {
            log.push(row.id);
            return new Promise<void>((resolve) => {
              finish = resolve;
            });
          },
        },
      ],
    });
    press(KEYS.enter, KEYS.enter, KEYS.down, KEYS.enter);
    expect(calls).toEqual(["r0"]);
    expect(ui.lastFrame()).toContain("Opening");
    await act(async () => finish());
    expect(ui.lastFrame()).not.toContain("Opening");
  });
});

describe("mouse", () => {
  test("one click chooses, the second opens, and a click elsewhere starts over", () => {
    const { ui, calls } = open();
    ui.click("list:row:r2");
    expect(calls).toEqual([]);
    ui.click("list:row:r3");
    expect(calls).toEqual([]);
    ui.click("list:row:r3");
    expect(calls).toEqual(["play:r3"]);
  });

  test("a click on the row already in focus still only chooses it", () => {
    const { ui, calls } = open();
    ui.click("list:row:r0");
    expect(calls).toEqual([]);
  });

  test("right click opens that row's actions and never runs one", () => {
    const { ui, calls, press } = open();
    ui.rightClick("list:row:r2");
    ui.rightClick("list:row:r2");
    expect(calls).toEqual([]);
    ui.click("list:action:details");
    expect(calls).toEqual(["details:r2"]);
    press(KEYS.enter);
    expect(calls).toEqual(["details:r2", "play:r2"]);
  });

  test("the wheel moves one row and stops at the ends", () => {
    const { ui, calls, press } = open({ items: rows(2) });
    ui.wheel("list:row:r0", "up");
    ui.wheel("list:row:r0", "down");
    ui.wheel("list:row:r0", "down");
    press(KEYS.enter);
    expect(calls).toEqual(["play:r1"]);
  });

  test("a drag moves the row live and saves the order once, on release", () => {
    const { ui, orders, calls } = open({ items: rows(4), onReorder: () => {} });
    ui.drag("list:row:r0", "list:row:r1", "list:row:r2");
    expect(orders).toHaveLength(1);
    expect(orders[0]?.indexOf("r0")).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  test("without a reorder a drag changes nothing", () => {
    const { ui, orders } = open({ items: rows(4) });
    ui.drag("list:row:r0", "list:row:r2");
    expect(orders).toEqual([]);
  });
});

describe("size", () => {
  test("five thousand rows build only the ones on screen, for every key", () => {
    let built = 0;
    const { press, ui, calls } = open({
      items: rows(5_000),
      rowOf: (row) => {
        built += 1;
        return { title: row.title };
      },
    });
    expect(built).toBeLessThan(80);
    built = 0;
    press(KEYS.down);
    expect(built).toBeLessThan(80);
    press(KEYS.end);
    expect(ui.lastFrame()).toContain("Title 4999");
    press(KEYS.enter);
    expect(calls).toEqual(["play:r4999"]);
  });

  test("a small terminal shows the actions in place of the list", () => {
    const { ui, press } = open({ columns: 60, rows: 20 });
    expect(ui.lastFrame()).not.toContain("Details");
    press(KEYS.right);
    expect(ui.lastFrame()).toContain("Details");
    expect(ui.lastFrame()).not.toContain("Title 1");
  });
});

describe("the whole list", () => {
  test("tools sit after the row's actions, and are what an empty list offers", () => {
    const tool = (calls: string[]): ListAction => ({
      id: "retry",
      label: "Load it again",
      run: () => void calls.push("retry"),
    });
    const log: string[] = [];
    const full = open({ tools: [tool(log)] });
    full.press(KEYS.right, KEYS.up, KEYS.enter);
    expect(log).toEqual(["retry"]);
    unmount();
    const empty = open({ items: [], tools: [tool(log)] });
    expect(empty.ui.lastFrame()).toContain("Nothing here");
    empty.press(KEYS.enter);
    expect(log).toEqual(["retry", "retry"]);
  });

  test("Esc on a list opened from another goes back to it, not out", () => {
    let back = 0;
    const { press, calls } = open({ onBack: () => (back += 1) });
    press(KEYS.escape);
    expect(back).toBe(1);
    expect(calls).toEqual([]);
  });

  test("the row in focus is kept for when a picker over the list closes", () => {
    const first = open();
    first.press(KEYS.down, KEYS.down);
    const { places } = first.host;
    unmount();
    const again = open({ host: { recall: (key) => places.get(key) } });
    again.press(KEYS.enter);
    expect(again.calls).toEqual(["play:r2"]);
  });

  test("the palette can reach the row in focus, and only for what it can do", () => {
    const { host, calls, press } = open();
    press(KEYS.down);
    const target = host.rowCommands.current;
    expect(target?.can("details")).toBe(true);
    expect(target?.can("download")).toBe(false);
    act(() => target?.run("details"));
    expect(calls).toEqual(["details:r1"]);
  });
});
