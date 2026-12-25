import { expect, test } from "bun:test";

import * as fs from "../src/page/stand-ins/fs";
import { open, rename } from "../src/page/stand-ins/fs-promises";

test("settings are saved the way Kunai saves them: a new file, then a rename", async () => {
  fs.mkdirSync("/kunai/a/b");
  const file = await open("/kunai/a/b/new", "wx");
  await file.writeFile("{}");
  await rename("/kunai/a/b/new", "/kunai/a/b/config.json");
  expect(fs.readFileSync("/kunai/a/b/config.json", "utf8")).toBe("{}");
  expect(fs.readdirSync("/kunai/a/b")).toEqual(["config.json"]);
  await expect(open("/kunai/a/b/config.json", "wx")).rejects.toMatchObject({ code: "EEXIST" });
});

test("a missing file fails with the code Kunai looks for", () => {
  expect(() => fs.readFileSync("/kunai/none")).toThrow(expect.objectContaining({ code: "ENOENT" }));
});
