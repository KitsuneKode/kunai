import { describe, expect, test } from "bun:test";

import {
  adjacentSectionSelectableIndex,
  annotateCurrentTrackFailure,
  anyTrackSelectable,
  buildTrackCapabilities,
  buildTrackPanelRows,
  composeTrackPanelGroups,
  decodeTrackSelection,
  encodeTrackSelection,
  filterTrackCapabilityGroups,
  initialSelectableIndexForSection,
  selectableCapabilityAt,
  selectableTrackCount,
  sectionForSelectableIndex,
} from "@/domain/playback/track-capabilities";
import type {
  PlaybackQualityOptionView,
  PlaybackSourceGroupView,
  PlaybackSourceInventoryView,
  PlaybackSubtitleOptionView,
} from "@/services/playback/PlaybackSourceInventoryView";

const PROVIDER = "vidking";

function sourceGroup(over: Partial<PlaybackSourceGroupView>): PlaybackSourceGroupView {
  return {
    id: "src-1",
    label: "mb-flix",
    state: "available",
    providerId: PROVIDER,
    sourceIds: ["s1"],
    streamIds: ["st1"],
    nativeLabels: [],
    audioLanguages: [],
    subtitleLanguages: [],
    candidateCount: 1,
    hints: [],
    ...over,
  };
}

function quality(over: Partial<PlaybackQualityOptionView>): PlaybackQualityOptionView {
  return {
    id: "q-1080",
    label: "1080p",
    state: "available",
    sourceIds: ["s1"],
    streamIds: ["st1"],
    candidateCount: 1,
    restartRequired: false,
    hints: [],
    ...over,
  };
}

function subtitle(over: Partial<PlaybackSubtitleOptionView>): PlaybackSubtitleOptionView {
  return {
    id: "sub-en",
    label: "English",
    state: "available",
    delivery: "external",
    nativeLabels: [],
    sourceIds: ["s1"],
    streamIds: ["st1"],
    subtitleIds: ["su1"],
    candidateCount: 1,
    restartRequired: false,
    ...over,
  };
}

function view(over: Partial<PlaybackSourceInventoryView>): PlaybackSourceInventoryView {
  return {
    providerId: PROVIDER,
    status: "resolved",
    sourceGroups: [],
    languageOptions: [],
    qualityOptions: [],
    subtitleOptions: [],
    recoveryActions: [],
    warnings: [],
    ...over,
  };
}

describe("buildTrackCapabilities", () => {
  test("selected and failed sources never claim decoded playback or repeat host evidence", () => {
    const groups = buildTrackCapabilities(
      view({
        sourceGroups: [
          sourceGroup({
            label: "YouTube",
            state: "selected",
            hints: ["selected", "host youtube.com"],
            nativeLabels: ["YouTube", "youtube.com"],
          }),
        ],
      }),
    );
    const current = groups[0]?.rows[0];
    expect(current?.detail).toBe("selected · host youtube.com");
    const failed = annotateCurrentTrackFailure(groups, "Playback failed on this stream.")[0]
      ?.rows[0];
    expect(failed).toMatchObject({ selected: true, risk: "failed", enabled: false });
    expect(failed?.detail).not.toContain("playing");
  });

  test("returns nothing for a missing view", () => {
    expect(buildTrackCapabilities(null)).toEqual([]);
    expect(buildTrackCapabilities(undefined)).toEqual([]);
  });

  test("groups rows into ordered sections and skips empty sections", () => {
    const groups = buildTrackCapabilities(
      view({
        sourceGroups: [
          sourceGroup({ state: "selected" }),
          sourceGroup({ id: "src-2", label: "mirror" }),
        ],
        qualityOptions: [quality({ state: "selected" }), quality({ id: "q-720", label: "720p" })],
      }),
    );
    expect(groups.map((g) => g.section)).toEqual(["source", "quality"]);
    expect(groups[0]?.title).toBe("Server");
  });

  test("marks the current row selected and only switchable alternatives enabled", () => {
    const [source] = buildTrackCapabilities(
      view({
        sourceGroups: [
          sourceGroup({ id: "a", state: "selected" }),
          sourceGroup({ id: "b", state: "available" }),
        ],
      }),
    );
    const current = source?.rows.find((r) => r.value === "a");
    const alt = source?.rows.find((r) => r.value === "b");
    expect(current?.selected).toBe(true);
    expect(current?.enabled).toBe(false); // current is a fact, not a switch target
    expect(alt?.enabled).toBe(true);
    expect(source?.selectable).toBe(true);
  });

  test("keeps source hints visible in unified track rows", () => {
    const [source] = buildTrackCapabilities(
      view({
        sourceGroups: [
          sourceGroup({
            id: "chopper",
            label: "Chopper",
            state: "available",
            hints: ["Hindi · dub", "Fresh resolve required"],
            nativeLabels: ["HindiCast"],
          }),
        ],
      }),
    );

    expect(source?.rows[0]).toMatchObject({
      label: "Chopper",
      detail: "Hindi · dub · Fresh resolve required · HindiCast",
    });
  });

  test("a single-option section is not selectable (renders as facts)", () => {
    const [source] = buildTrackCapabilities(
      view({ sourceGroups: [sourceGroup({ state: "selected" })] }),
    );
    expect(source?.selectable).toBe(false);
    expect(source?.rows[0]?.enabled).toBe(false);
  });

  test("maps inventory state to risk", () => {
    const [source] = buildTrackCapabilities(
      view({
        sourceGroups: [
          sourceGroup({ id: "f", state: "failed" }),
          sourceGroup({ id: "s", state: "skipped" }),
          sourceGroup({ id: "d", state: "disabled", disabledReason: "geo-blocked" }),
        ],
      }),
    );
    expect(source?.rows.find((r) => r.value === "f")?.risk).toBe("failed");
    expect(source?.rows.find((r) => r.value === "s")?.risk).toBe("fallback");
    const disabled = source?.rows.find((r) => r.value === "d");
    expect(disabled?.risk).toBe("unavailable");
    expect(disabled?.reason).toBe("geo-blocked");
  });

  test("allows manual switch for auto-skipped and failed sources", () => {
    const [source] = buildTrackCapabilities(
      view({
        sourceGroups: [
          sourceGroup({ id: "current", state: "selected" }),
          sourceGroup({ id: "skipped", label: "Zoro", state: "skipped" }),
          sourceGroup({ id: "failed", label: "Nami", state: "failed" }),
          sourceGroup({ id: "disabled", label: "Sanji", state: "disabled" }),
        ],
      }),
    );
    expect(source?.rows.find((r) => r.value === "current")?.enabled).toBe(false);
    expect(source?.rows.find((r) => r.value === "skipped")?.enabled).toBe(true);
    expect(source?.rows.find((r) => r.value === "failed")?.enabled).toBe(true);
    expect(source?.rows.find((r) => r.value === "disabled")?.enabled).toBe(false);
    expect(source?.selectable).toBe(true);
  });

  test("external subtitles switch live; embedded ones need a restartable choice", () => {
    // External tracks and "off" are applied to the running player via
    // sub-add/sid — no restart — so they are real rows.
    const live = buildTrackCapabilities(
      view({ subtitleOptions: [subtitle({ restartRequired: false })] }),
    )[0];
    expect(live?.selectable).toBe(true);
    expect(live?.rows[0]?.enabled).toBe(true);

    // An embedded track that is not a pre-play stream choice stays a fact —
    // picking it could not change anything.
    const informational = buildTrackCapabilities(
      view({
        subtitleOptions: [subtitle({ restartRequired: false, delivery: "embedded" })],
      }),
    )[0];
    expect(informational?.selectable).toBe(false);
    expect(informational?.rows[0]?.enabled).toBe(false);
    expect(informational?.rows[0]?.reason).toContain("in the player");

    const preplay = buildTrackCapabilities(
      view({ subtitleOptions: [subtitle({ restartRequired: true, state: "available" })] }),
    )[0];
    expect(preplay?.rows[0]?.enabled).toBe(true);
    expect(preplay?.selectable).toBe(true);
  });
});

describe("composeTrackPanelGroups", () => {
  test("keeps a provider group with only an emptyReason so the panel can explain itself", () => {
    const groups = composeTrackPanelGroups(
      {
        section: "provider",
        title: "Provider",
        rows: [],
        selectable: false,
        emptyReason: "No compatible providers for this mode",
      },
      [],
      "movie",
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.emptyReason).toBe("No compatible providers for this mode");
    expect(groups[0]?.selectable).toBe(false);
  });

  test("drops a provider group that has neither rows nor a reason", () => {
    const groups = composeTrackPanelGroups(
      { section: "provider", title: "Provider", rows: [], selectable: false },
      [],
      "movie",
    );
    expect(groups).toEqual([]);
  });
});

describe("track selection encoding", () => {
  test("round-trips section and value, including values containing colons", () => {
    const encoded = encodeTrackSelection("subtitle", "https://cdn/sub.vtt?x=1");
    const decoded = decodeTrackSelection(encoded);
    expect(decoded).toEqual({ section: "subtitle", value: "https://cdn/sub.vtt?x=1" });
  });

  test("rejects malformed or unknown-section payloads", () => {
    expect(decodeTrackSelection("no-delimiter")).toBeNull();
    expect(decodeTrackSelection(encodeTrackSelection("source", ""))).toBeNull();
    expect(decodeTrackSelection("bogusvalue")).toBeNull();
  });
});

describe("track panel rows + navigation", () => {
  const groups = buildTrackCapabilities(
    view({
      sourceGroups: [
        sourceGroup({ id: "a", state: "selected" }),
        sourceGroup({ id: "b", state: "available" }),
        sourceGroup({ id: "c", state: "failed" }),
      ],
      qualityOptions: [
        quality({ id: "q1080", state: "selected" }),
        quality({ id: "q720", label: "720p", state: "available", streamIds: ["stream-720"] }),
      ],
    }),
  );

  test("flattens into headers + rows with contiguous selectable indices", () => {
    const rows = buildTrackPanelRows(groups);
    expect(rows.filter((r) => r.kind === "header").map((r) => r.group.section)).toEqual([
      "source",
      "quality",
    ]);
    const selectable = rows.filter((r) => r.kind === "row" && r.selectableIndex !== undefined);
    // b (available) + c (failed retry) + q720 (quality) are switchable.
    expect(selectable.map((r) => (r.kind === "row" ? r.selectableIndex : -1))).toEqual([0, 1, 2]);
    expect(selectableTrackCount(groups)).toBe(3);
    expect(anyTrackSelectable(groups)).toBe(true);
  });

  test("deep-links to the first switchable row of a section", () => {
    expect(initialSelectableIndexForSection(groups, "source")).toBe(0);
    expect(initialSelectableIndexForSection(groups, "quality")).toBe(2);
    expect(initialSelectableIndexForSection(groups, "audio")).toBe(0);
    expect(initialSelectableIndexForSection(groups)).toBe(0);
  });

  test("resolves the capability at a selectable index", () => {
    expect(selectableCapabilityAt(groups, 0)?.value).toBe("b");
    expect(selectableCapabilityAt(groups, 1)?.value).toBe("c");
    expect(selectableCapabilityAt(groups, 2)?.value).toBe("stream-720");
    expect(selectableCapabilityAt(groups, 3)).toBeNull();
  });

  test("filters rows without making facts selectable", () => {
    const filtered = filterTrackCapabilityGroups(groups, "720");
    expect(filtered.map((group) => group.section)).toEqual(["quality"]);
    expect(selectableTrackCount(filtered)).toBe(1);
    expect(selectableCapabilityAt(filtered, 0)?.value).toBe("stream-720");

    const failedOnly = filterTrackCapabilityGroups(groups, "failed");
    expect(failedOnly.map((group) => group.section)).toEqual(["source"]);
    expect(selectableTrackCount(failedOnly)).toBe(1);
    expect(failedOnly[0]?.rows[0]).toMatchObject({ value: "c", enabled: true });
  });

  test("reports and jumps between selectable sections", () => {
    expect(sectionForSelectableIndex(groups, 0)).toBe("source");
    expect(sectionForSelectableIndex(groups, 1)).toBe("source");
    expect(sectionForSelectableIndex(groups, 2)).toBe("quality");
    expect(sectionForSelectableIndex(groups, 3)).toBeUndefined();
    expect(adjacentSectionSelectableIndex(groups, 0, 1)).toBe(2);
    expect(adjacentSectionSelectableIndex(groups, 2, -1)).toBe(0);
    expect(adjacentSectionSelectableIndex(groups, 2, 1)).toBe(0);
  });

  test("annotates current failed playback evidence without enabling dead rows", () => {
    const annotated = annotateCurrentTrackFailure(groups, "Playback did not start on this stream.");
    const source = annotated.find((group) => group.section === "source");
    const qualityGroup = annotated.find((group) => group.section === "quality");

    expect(source?.rows.find((row) => row.value === "a")).toMatchObject({
      selected: true,
      enabled: false,
      risk: "failed",
      reason: "Playback did not start on this stream.",
    });
    expect(qualityGroup?.rows.find((row) => row.value === "stream-720")?.risk).toBe("normal");
    expect(selectableTrackCount(annotated)).toBe(3);
    expect(filterTrackCapabilityGroups(annotated, "did not start")[0]?.section).toBe("source");
  });

  test("quality choices without concrete streams render as facts", () => {
    const [qualityGroup] = buildTrackCapabilities(
      view({
        qualityOptions: [
          quality({
            id: "quality:720p",
            label: "720p",
            state: "available",
            streamIds: [],
            disabledReason: "No playable stream for this quality",
          }),
        ],
      }),
    );

    expect(qualityGroup?.selectable).toBe(false);
    expect(qualityGroup?.rows[0]).toMatchObject({
      enabled: false,
      reason: "No playable stream for this quality",
      value: "quality:720p",
    });
  });

  test("a fact-only inventory has no selectable rows", () => {
    const factGroups = buildTrackCapabilities(
      view({ sourceGroups: [sourceGroup({ state: "selected" })] }),
    );
    expect(anyTrackSelectable(factGroups)).toBe(false);
    expect(selectableCapabilityAt(factGroups, 0)).toBeNull();
  });
});

test("shows distinct dub languages, preserves stream targets and offers an unresolved sub switch", () => {
  const [audio] = buildTrackCapabilities(
    view({
      languageOptions: ["hi", "ko"].map((language) => ({
        role: "audio",
        id: "audio:" + language,
        label: "Audio " + language,
        language,
        presentation: "dub",
        streamIds: [language + "-2160"],
        sourceIds: [],
        nativeLabels: [],
        state: language === "hi" ? "selected" : "available",
        candidateCount: 1,
        restartRequired: language !== "hi",
      })),
    }),
    { availableAudioModes: ["sub", "dub"], currentPresentation: "dub" },
  );
  expect(audio?.rows.map((r) => [r.value, r.enabled])).toEqual([
    ["hi-2160", false],
    ["ko-2160", true],
    ["audio-mode:sub", true],
  ]);
  expect(audio?.rows[2]?.detail).toBeUndefined();
});

test("an English first entry does not hide Hindi and Korean audio", () => {
  const [sources] = buildTrackCapabilities(
    view({ sourceGroups: [sourceGroup({ audioLanguages: ["en", "hi", "ko"] })] }),
  );
  expect(sources?.rows[0]?.detail).toContain("English, Hindi, Korean audio");
});

test("a failed language does not hide the generic dub switch", () => {
  const [audio] = buildTrackCapabilities(
    view({
      languageOptions: [
        {
          role: "audio",
          id: "audio:hi",
          label: "Hindi",
          language: "hi",
          presentation: "dub",
          streamIds: ["failed-hi"],
          sourceIds: [],
          nativeLabels: [],
          state: "failed",
          candidateCount: 1,
          restartRequired: true,
        },
      ],
    }),
    { availableAudioModes: ["dub"], currentPresentation: "sub" },
  );
  expect(audio?.rows.map((r) => [r.value, r.enabled])).toEqual([
    ["failed-hi", false],
    ["audio-mode:dub", true],
  ]);
});
