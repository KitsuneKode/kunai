import { expect, test } from "bun:test";

import { GET } from "@/app/phone/Kunai.scriptable/route";

test("the iPhone file is one Scriptable opens: a download with the script inside", async () => {
  const answer = await GET();
  expect(answer.headers.get("content-disposition")).toContain("Kunai.scriptable");
  expect(answer.headers.get("content-type")).toBe("application/octet-stream");
  const script = await Bun.file(`${import.meta.dir}/../../iphone/src/host/Kunai.js`).text();
  expect(await answer.json()).toEqual({
    always_run_in_app: true,
    icon: { color: "pink", glyph: "play-circle" },
    name: "Kunai",
    script,
    share_sheet_inputs: [],
  });
});
