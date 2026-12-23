import { afterEach, describe, expect, test } from "bun:test";

import {
  providerOptionsForListShell,
  providerPickerSources,
} from "@/app-shell/overlay-provider-picker";
import { buildProviderPickerOptions } from "@/app-shell/panel-data";
import { setPlainModePreferenceSource } from "@/app-shell/plain-mode";
import { SourcePicker } from "@/app-shell/source-picker";
import type { ProviderMetadata } from "@/domain/types";
import type { ProviderHealth } from "@kunai/types";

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

function pickerFrame(columns: number, index = 0, find = "") {
  return captureFrame(
    <SourcePicker
      options={find ? [] : rows(columns < 72)}
      index={index}
      find={{ value: find, cursor: find.length }}
    />,
    { columns, rows: 24 },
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
