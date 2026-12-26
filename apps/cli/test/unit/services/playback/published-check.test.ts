import { beforeEach, describe, expect, test } from "bun:test";

import {
  forgetPublishedCheckForTest,
  loadPublishedCheck,
  peekPublishedCheck,
  usePublishedCheckWhen,
} from "@/services/playback/published-check";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const HOUR = 60 * 60 * 1_000;

function answering(body: string, status = 200) {
  const asked: string[] = [];
  const fetchImpl = async (input: string | URL | Request) => {
    asked.push(String(input));
    return new Response(body, { status });
  };
  return { asked, fetchImpl };
}

const published = (generatedAt: string) =>
  JSON.stringify({
    generatedAt,
    providers: [
      { id: "vidlink", effectiveStatus: "healthy" },
      { id: "movy", effectiveStatus: "down" },
      { id: "vidrock", effectiveStatus: "blocked" },
      { effectiveStatus: "healthy" },
    ],
  });

beforeEach(forgetPublishedCheckForTest);

describe("Kunai's daily check, as the app reads it", () => {
  test("says which sources worked, and asks once an hour at most", async () => {
    const { asked, fetchImpl } = answering(published("2026-12-20T04:00:00.000Z"));
    const check = await loadPublishedCheck(fetchImpl, NOW);
    expect([...(check ?? [])]).toEqual([
      ["vidlink", true],
      ["movy", false],
    ]);
    await loadPublishedCheck(fetchImpl, NOW + HOUR / 2);
    expect(asked).toHaveLength(1);
    await loadPublishedCheck(fetchImpl, NOW + HOUR);
    expect(asked).toHaveLength(2);
  });

  test("orders nothing while Fix sources automatically is off, and does again once it is on", async () => {
    const { fetchImpl } = answering(published("2026-12-20T04:00:00.000Z"));
    let on = false;
    usePublishedCheckWhen(() => on);
    await loadPublishedCheck(fetchImpl, NOW);
    expect(peekPublishedCheck(NOW)).toBeNull();
    on = true;
    expect(peekPublishedCheck(NOW)?.check.get("movy")).toBe(false);
  });

  test("a check from last week says nothing about today", async () => {
    const { fetchImpl } = answering(published("2026-12-13T04:00:00.000Z"));
    expect(await loadPublishedCheck(fetchImpl, NOW)).toBeNull();
  });

  test("an unreadable file is no check, and the next visit asks again", async () => {
    const broken = answering("<html>");
    expect(await loadPublishedCheck(broken.fetchImpl, NOW)).toBeNull();
    const good = answering(published("2026-12-20T04:00:00.000Z"));
    expect(await loadPublishedCheck(good.fetchImpl, NOW)).not.toBeNull();
  });
});
