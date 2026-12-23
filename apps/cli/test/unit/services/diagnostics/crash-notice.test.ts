import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { crashNotice } from "@/services/diagnostics/crash-notice";

let directory = "";
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "crash-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const context = () => ({ version: "9.9.9", started: true, directory });
const linkIn = (notice: string) => new URL(/https:\S+/.exec(notice)?.[0] ?? "");

test("says what happened and how to report it, and keeps the stack in a file", () => {
  const error = new Error("the page could not be drawn");
  const notice = crashNotice(error, context());
  expect(notice).toContain("the page could not be drawn");
  expect(notice).toContain("Run kunai again to pick up where you were.");
  expect(notice).not.toContain(" at ");
  const report = readFileSync(join(directory, "crash.txt"), "utf8");
  expect(report).toContain("Kunai 9.9.9");
  expect(report).toContain("crash-notice.test.ts");

  const { pathname, searchParams } = linkIn(notice);
  expect(pathname).toBe("/KitsuneKode/kunai/issues/new");
  expect(searchParams.get("template")).toBe("bug_report.yml");
  expect(searchParams.get("version")).toBe("9.9.9");
});

test("neither the link nor the file carries a home folder or an address's secrets", () => {
  const home = process.env.HOME ?? homedir();
  const notice = crashNotice(
    new Error(`no ${home}/films/x.mkv from https://me:pw@cdn.example/v.m3u8?token=abc123`),
    context(),
  );
  const report = readFileSync(join(directory, "crash.txt"), "utf8");
  const [said = ""] = notice.split("and attach this file");
  for (const text of [said, decodeURIComponent(said), report]) {
    expect(text).not.toContain(`${home}/films`);
    expect(text).not.toContain("abc123");
    expect(text).not.toContain("me:pw");
  }
});

test("a crash before anything was saved claims nothing, and a full disk shows the stack", async () => {
  const blocked = join(directory, "file");
  await writeFile(blocked, "");
  const notice = crashNotice(new Error("no database"), {
    version: "9.9.9",
    started: false,
    directory: blocked,
  });
  expect(notice).not.toContain("saved");
  expect(notice).toContain("kunai doctor");
  expect(notice).toContain("crash-notice.test.ts");
  expect(existsSync(join(directory, "crash.txt"))).toBe(false);
});
