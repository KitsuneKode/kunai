import { describe, expect, test } from "bun:test";

import {
  applyLineEditorInput,
  createLineEditorState,
  getLineEditorViewport,
  type LineEditorState,
} from "@/app-shell/line-editor";

function edit(
  state: LineEditorState,
  input: string,
  key: Parameters<typeof applyLineEditorInput>[2],
) {
  return applyLineEditorInput(state, input, key).state;
}

describe("line editor", () => {
  test("inserts text at the cursor and preserves the tail", () => {
    let state = createLineEditorState("helo");
    state = edit(state, "", { leftArrow: true });
    state = edit(state, "l", {});

    expect(state.value).toBe("hello");
    expect(state.cursor).toBe(4);
  });

  test("supports readline start/end and character movement", () => {
    let state = createLineEditorState("abc");
    state = edit(state, "a", { ctrl: true });
    state = edit(state, "X", {});
    state = edit(state, "e", { ctrl: true });
    state = edit(state, "Y", {});
    state = edit(state, "b", { ctrl: true });
    state = edit(state, "Z", {});

    expect(state.value).toBe("XabcZY");
  });

  test("supports word movement and word deletion", () => {
    let state = createLineEditorState("alpha beta gamma");
    state = edit(state, "b", { meta: true });
    state = edit(state, "w", { ctrl: true });

    expect(state.value).toBe("alpha gamma");
    expect(state.cursor).toBe("alpha ".length);
    expect(state.killRing).toBe("beta ");
  });

  test("supports ctrl-arrow word movement", () => {
    let state = createLineEditorState("alpha beta gamma");
    state = edit(state, "", { leftArrow: true, ctrl: true });
    expect(state.cursor).toBe("alpha beta ".length);

    state = edit(state, "", { leftArrow: true, ctrl: true });
    expect(state.cursor).toBe("alpha ".length);

    state = edit(state, "", { rightArrow: true, ctrl: true });
    expect(state.cursor).toBe("alpha beta ".length);
  });

  test("supports kill and yank around the cursor", () => {
    let state = createLineEditorState("alpha beta");
    state = edit(state, "b", { meta: true });
    state = edit(state, "k", { ctrl: true });

    expect(state.value).toBe("alpha ");
    expect(state.killRing).toBe("beta");

    state = edit(state, "a", { ctrl: true });
    state = edit(state, "y", { ctrl: true });

    expect(state.value).toBe("betaalpha ");
  });

  test("deletes full graphemes instead of half surrogate pairs", () => {
    let state = createLineEditorState("a🦊b");
    state = edit(state, "", { leftArrow: true });
    state = edit(state, "", { backspace: true });

    expect(state.value).toBe("ab");
    expect(state.cursor).toBe(1);
  });

  test("ignores navigation keys it does not own", () => {
    const state = createLineEditorState("query");
    const result = applyLineEditorInput(state, "", { upArrow: true });

    expect(result.handled).toBe(false);
    expect(result.state.value).toBe("query");
  });

  test("ignores terminal device-attribute replies leaked into stdin", () => {
    let state = createLineEditorState("Breaking bad");

    state = edit(state, "\x1b[?62;22;52c", {});
    expect(state.value).toBe("Breaking bad");

    state = edit(state, "[:62;22;52c", {});
    expect(state.value).toBe("Breaking bad");
  });

  test("keeps the cursor visible inside a bounded text viewport", () => {
    expect(getLineEditorViewport("Demon Slayer", "Demon Slayer".length, 6)).toEqual({
      value: "Slayer",
      cursor: 6,
    });

    expect(getLineEditorViewport("Demon Slayer", 2, 6)).toEqual({
      value: "Demon ",
      cursor: 2,
    });
  });

  test("windows wide CJK and emoji text by display columns without splitting graphemes", () => {
    const cjk = "進撃の巨人進撃の巨人";
    const endView = getLineEditorViewport(cjk, cjk.length, 6);
    expect(endView).toEqual({
      value: "の巨人",
      cursor: "の巨人".length,
    });

    const startView = getLineEditorViewport(cjk, 1, 6);
    expect(startView).toEqual({
      value: "進撃の",
      cursor: 1,
    });

    const emoji = "a🦊b🦊c";
    const emojiView = getLineEditorViewport(emoji, emoji.length, 4);
    expect(emojiView).toEqual({
      value: "b🦊c",
      cursor: "b🦊c".length,
    });
  });

  test("flattens pasted line breaks and control characters in single-line input", () => {
    let state = createLineEditorState("");
    state = edit(state, "Attack\non\r\nTitan\n", {});
    expect(state.value).toBe("Attack on Titan");

    state = edit(createLineEditorState(""), "\x1b[200~Dune\n\x1b[201~", {});
    expect(state.value).toBe("Dune");

    state = edit(createLineEditorState("hi"), "\n", {});
    expect(state.value).toBe("hi");
  });
});
