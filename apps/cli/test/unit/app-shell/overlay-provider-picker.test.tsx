import { afterEach, describe, expect, test } from "bun:test";

import {
  providerOptionsForListShell,
  providerPickerSources,
} from "@/app-shell/overlay-provider-picker";
import { buildProviderPickerOptions } from "@/app-shell/panel-data";
import { setPlainModePreferenceSource } from "@/app-shell/plain-mode";
import { SourcePicker } from "@/app-shell/source-picker";
import { lanternRack, moveOnRack } from "@/app-shell/stage/stage-lanterns";
import { sceneForChecks } from "@/app-shell/use-source-rack";
import type { ProviderMetadata } from "@/domain/types";
import type { SourceCheck } from "@/services/playback/source-check";
import type { ProviderHealth } from "@kunai/types";
import type { ComponentProps } from "react";

import { captureFrame } from "../../harness/render-capture";

const NOW = new Date("2026-11-27T12:00:00.000Z");

function provider(
  id: string,
  name: string,
  extra: Partial<ProviderMetadata> = {},
): ProviderMetadata {
  return {
    id,
    name,
    description: `${name} description`,
    isAnimeProvider: false,
    isYoutubeProvider: false,
    providerLane: "series",
    ...extra,
  };
}

const HEALTH = new Map<string, ProviderHealth>([
  [
    "steady",
    {
      providerId: "steady",
      status: "healthy",
      checkedAt: "2026-11-27T11:54:00.000Z",
      consecutiveFailures: 0,
    },
  ],
  [
    "broken",
    {
      providerId: "broken",
      status: "down",
      checkedAt: "2026-11-27T11:48:00.000Z",
      consecutiveFailures: 5,
    },
  ],
]);

function rows(compact = false) {
  return buildProviderPickerOptions({
    currentProvider: "steady",
    providers: [
      provider("steady", "Steady"),
      provider("broken", "Broken"),
      provider("untested", "Untested"),
      provider("audited", "Audited", {
        knownIssue: { since: "2026-11-27", summary: "streams answer HTTP 502" },
      }),
    ],
    getProviderHealth: (providerId) => HEALTH.get(providerId),
    compact,
    now: NOW,
  });
}

/** Too short for lanterns, so the same sources read as a list. */
const LIST_ROWS = 12;

function pickerFrame(
  columns: number,
  index = 0,
  find = "",
  {
    height = LIST_ROWS,
    ...known
  }: { height?: number } & Partial<
    Pick<ComponentProps<typeof SourcePicker>, "checks" | "published">
  > = {},
) {
  return captureFrame(
    <SourcePicker
      options={find ? [] : rows(columns < 72)}
      index={index}
      find={{ value: find, cursor: find.length }}
      {...known}
    />,
    { columns, rows: height },
  );
}

afterEach(() => {
  setPlainModePreferenceSource(() => false);
});

describe("the source picker", () => {
  test("every source says how it has been doing, in words", () => {
    const frame = pickerFrame(120);
    expect(frame).toMatch(/Steady +in use, worked 6m ago/);
    expect(frame).toMatch(/Broken +not working/);
    expect(frame).toMatch(/Untested +not tried yet/);
    expect(frame).toMatch(/Audited +known problem/);
  });

  test("Enter says keep on the source in use and use this one on the rest", () => {
    expect(pickerFrame(120, 0)).toContain("Enter keep");
    expect(pickerFrame(120, 1)).toContain("Enter use this one");
  });

  test("at 40 columns every row keeps its name and its state", () => {
    const frame = pickerFrame(40);
    for (const name of ["Steady", "Broken", "Untested", "Audited"]) expect(frame).toContain(name);
    for (const state of ["works", "down", "not tried", "problem"]) expect(frame).toContain(state);
  });

  test("a word that matches nothing says so, and Esc clears it first", () => {
    const frame = pickerFrame(100, 0, "zzz");
    expect(frame).toContain("No source called zzz");
    expect(frame).toContain("Esc clear");
    expect(frame).not.toContain("Enter");
  });

  test("plain mode marks the row in focus in words", () => {
    setPlainModePreferenceSource(() => true);
    expect(pickerFrame(80, 1)).toMatch(/> Broken/);
  });
});

describe("sources as lanterns", () => {
  const HIGH = { height: 30 };

  test("each lantern has its name and its state under it", () => {
    const frame = pickerFrame(120, 0, "", HIGH);
    expect(frame).toMatch(/Steady +Broken +Untested +Audited/);
    expect(frame).toMatch(/in use, works +not working, 12m ago +not tried yet +known problem/);
    expect(frame).toContain("1 of 4 lit");
  });

  test("trying them shows each answer as it comes, then the quickest", () => {
    const asking = pickerFrame(120, 0, "", {
      ...HIGH,
      checks: new Map([
        ["steady", { state: "works", ms: 3_200 }],
        ["broken", { state: "checking" }],
      ]),
    });
    expect(asking).toContain("3.2 s");
    expect(asking).toContain("trying it");
    expect(asking).toContain("Asking each one");

    const done = pickerFrame(120, 0, "", {
      ...HIGH,
      checks: new Map([
        ["steady", { state: "works", ms: 3_200 }],
        ["broken", { state: "works", ms: 1_400 }],
        ["untested", { state: "failed" }],
      ]),
    });
    expect(done).toContain("2 of 3 work. Broken was quickest, 1.4 s");
    expect(done).toContain("no answer now");
  });

  test("when nothing answers it points at the connection", () => {
    const frame = pickerFrame(120, 0, "", {
      ...HIGH,
      checks: new Map([
        ["steady", { state: "failed" }],
        ["broken", { state: "failed" }],
      ]),
    });
    expect(frame).toContain("Your connection may be the problem");
  });

  test("the daily check speaks for the source in focus only", () => {
    const published = new Map([["steady", false]]);
    expect(pickerFrame(120, 0, "", { ...HIGH, published })).toContain(
      "It did not work in Kunai's daily check",
    );
    expect(pickerFrame(120, 1, "", { ...HIGH, published })).not.toContain("daily check");
  });

  test("a rack splits evenly, and gives way to the list when it can't fit", () => {
    expect(lanternRack({ width: 110, rows: 30 }, 8, 3)?.columns).toBe(4);
    expect(lanternRack({ width: 116, rows: 30 }, 8, 3)?.lines).toBe(1);
    expect(lanternRack({ width: 110, rows: 16 }, 8, 3)).toBeNull();
    expect(lanternRack({ width: 30, rows: 60 }, 8, 3)).toBeNull();
    expect(lanternRack({ width: 110, rows: 30 }, 0, 3)).toBeNull();
    setPlainModePreferenceSource(() => true);
    expect(lanternRack({ width: 110, rows: 30 }, 8, 3)).toBeNull();
  });

  test("lanterns grow when the window is tall enough for them", () => {
    expect(lanternRack({ width: 110, rows: 30 }, 6, 3)?.large).toBe(true);
    expect(lanternRack({ width: 110, rows: 12 }, 6, 3)?.large).toBe(false);
  });

  test("the seconds are on the lantern once, and not again under it", () => {
    const checks = new Map([["broken", { state: "works", ms: 1_400 } as const]]);
    const frame = pickerFrame(120, 0, "", { height: 40, checks });
    expect(frame.match(/1\.4 s/g)).toHaveLength(1);
  });

  test("arrows walk the rack, and a short last line catches the ones above it", () => {
    // Seven on lines of four: 0 1 2 3 / 4 5 6
    expect(moveOnRack(6, "right", 7, 4)).toBe(0);
    expect(moveOnRack(0, "left", 7, 4)).toBe(6);
    expect(moveOnRack(1, "down", 7, 4)).toBe(5);
    expect(moveOnRack(3, "down", 7, 4)).toBe(6);
    expect(moveOnRack(5, "down", 7, 4)).toBe(5);
    expect(moveOnRack(5, "up", 7, 4)).toBe(1);
    expect(moveOnRack(1, "up", 7, 4)).toBe(1);
  });
});

test("Kanna looks about while sources are tried, and takes the result to heart", () => {
  const scene = (...checks: SourceCheck[]) =>
    sceneForChecks(new Map(checks.map((check, index) => [`source ${index}`, check])));
  expect(scene()).toBeNull();
  expect(scene({ state: "works", ms: 900 }, { state: "checking" })).toBe("searching");
  expect(scene({ state: "works", ms: 900 }, { state: "failed" })).toBe("found");
  expect(scene({ state: "failed" })).toBe("failed");
});

test("the list shell gets the state at the front of the detail", () => {
  for (const [index, option] of providerOptionsForListShell(rows()).entries()) {
    expect(option.detail).toStartWith(rows()[index]?.badge ?? "");
  }
});

describe("provider picker sources", () => {
  test("reads global health, quarantine counts, and the title's failure streak", () => {
    const titleLookups: string[] = [];
    const sources = providerPickerSources(
      // SAFETY: providerPickerSources reads exactly these three methods; the
      // real services need a database this reader test does not.
      {
        providerHealth: { get: (providerId: string) => HEALTH.get(providerId) },
        endpointHealth: { countQuarantinedByProvider: () => new Map([["broken", 2]]) },
        titleProviderHealth: {
          getFailure: (titleId: string, providerId: string) => {
            titleLookups.push(`${titleId}:${providerId}`);
            return providerId === "steady" ? { consecutiveFailures: 2 } : null;
          },
        },
      } as never,
      "tmdb:1396",
      100,
    );

    expect(sources.getProviderHealth?.("broken")?.status).toBe("down");
    expect(sources.getQuarantinedEndpoints?.("broken")).toBe(2);
    expect(sources.getQuarantinedEndpoints?.("steady")).toBe(0);
    expect(sources.getTitleFailure?.("steady")).toEqual({ consecutiveFailures: 2 });
    expect(titleLookups).toEqual(["tmdb:1396:steady"]);
    expect(sources.compact).toBe(false);
  });

  test("without a title there is no title lookup, and a narrow terminal asks for compact rows", () => {
    const sources = providerPickerSources(
      // SAFETY: same three-method surface as above; nothing else is read.
      {
        providerHealth: { get: () => undefined },
        endpointHealth: { countQuarantinedByProvider: () => new Map() },
        titleProviderHealth: {
          getFailure: () => {
            throw new Error("no title is open");
          },
        },
      } as never,
      undefined,
      60,
    );
    expect(sources.getTitleFailure?.("steady")).toBeNull();
    expect(sources.compact).toBe(true);
  });
});
