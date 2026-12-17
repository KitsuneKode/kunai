import { describe, expect, test } from "bun:test";

import {
  clearMpvNetworkBackendCapabilityCache,
  parseMpvListOptionsCurlBackendEnabled,
  probeMpvNetworkBackend,
} from "@/infra/player/mpv-network-backend";
import { runMpvProbeCommand } from "@/infra/player/mpv-probe-command";
import { resolveMpvRuntimeOptions } from "@/infra/player/mpv-runtime-probe";
import { buildPersistentLoadfileOptions } from "@/infra/player/mpv-stream-http-headers";
import { buildMpvArgs } from "@/mpv";

describe("mpv network backend probe", () => {
  test("parses curl backend support only when mpv defaults it on", () => {
    expect(
      parseMpvListOptionsCurlBackendEnabled(
        " --curl-enabled                   Flag (default: yes)\n --demuxer-lavf-o Key/value list",
      ),
    ).toBe(true);
    expect(
      parseMpvListOptionsCurlBackendEnabled(
        " --curl-enabled                   Flag (default: no)\n",
      ),
    ).toBe(false);
    expect(parseMpvListOptionsCurlBackendEnabled(" --cache yes\n")).toBe(false);
  });

  test("probe caches completed and failed results because lavf fallback is safe", async () => {
    const invocation = { argv: ["flatpak", "run", "io.mpv.Mpv"], via: "flatpak" } as const;
    let calls = 0;
    let next = { ok: false, stdout: "" };
    const runListOptions = async () => {
      calls += 1;
      return next;
    };

    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("lavf");
    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("lavf");
    expect(calls).toBe(1);

    clearMpvNetworkBackendCapabilityCache();
    next = { ok: true, stdout: " --curl-enabled                   Flag (default: yes)\n" };
    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("curl");
    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("curl");
    expect(calls).toBe(2);
  });

  test("null invocation and missing probe executable fail closed to lavf", async () => {
    expect(await probeMpvNetworkBackend(null)).toBe("lavf");
    expect(
      await runMpvProbeCommand(["kunai-nonexistent-mpv-probe-binary"], "--list-options"),
    ).toEqual({
      ok: false,
      stdout: "",
    });
    expect(await resolveMpvRuntimeOptions(undefined, null)).toEqual({ networkBackend: "lavf" });
    expect(
      await resolveMpvRuntimeOptions({ networkBackend: "curl", hdrMode: "passthrough" }, null),
    ).toEqual({ networkBackend: "curl", hdrMode: "passthrough" });
    expect(
      await resolveMpvRuntimeOptions(
        { networkBackend: "curl", hdrMode: "auto" },
        { argv: ["kunai-nonexistent-mpv-probe-binary"], via: "path" },
      ),
    ).toEqual({ networkBackend: "curl", hdrMode: "auto" });
  });
});

describe("curl backend playback options", () => {
  test("balanced VOD launch selects curl and emits no dead lavf reconnect hints", () => {
    const args = buildMpvArgs(
      {
        url: "https://cdn.example/stream.m3u8",
        headers: {},
        subtitle: null,
        displayTitle: "VOD",
      },
      null,
      { mpv: { networkBackend: "curl" } },
    );

    expect(args).toContain("--curl-enabled=yes");
    expect(args.some((arg) => arg.startsWith("--curl-max-retries="))).toBe(false);
    expect(args.filter((arg) => arg.startsWith("--demuxer-lavf-o="))).toEqual([]);
    expect(args.some((arg) => arg.includes("reconnect="))).toBe(false);
  });

  test("fast and live launches leave curl retry policy to mpv", () => {
    const fast = buildMpvArgs(
      { url: "https://cdn.example/vod.mp4", headers: {}, subtitle: null, displayTitle: "Fast" },
      null,
      { mpv: { networkBackend: "curl", startupPriority: "fast" } },
    );
    const live = buildMpvArgs(
      {
        url: "https://cdn.example/live.m3u8",
        headers: {},
        subtitle: null,
        displayTitle: "Live",
        isLive: true,
      },
      null,
      { mpv: { networkBackend: "curl" } },
    );

    expect(fast.some((arg) => arg.startsWith("--curl-max-retries="))).toBe(false);
    expect(live.some((arg) => arg.startsWith("--curl-max-retries="))).toBe(false);
  });

  test("legacy lavf backend keeps the reconnect ladder", () => {
    const args = buildMpvArgs(
      { url: "https://cdn.example/vod.mp4", headers: {}, subtitle: null, displayTitle: "Legacy" },
      null,
      { mpv: { networkBackend: "lavf" } },
    );

    expect(args.some((arg) => arg.startsWith("--curl-enabled="))).toBe(false);
    expect(args.some((arg) => arg.includes("reconnect_max_retries=8"))).toBe(true);
  });

  test("curl loadfiles omit lavf reconnect noise", () => {
    const options = buildPersistentLoadfileOptions(
      "https://cdn.example/live.m3u8",
      0,
      {},
      { isLive: true, networkBackend: "curl" },
    );

    expect(options).not.toHaveProperty("curl-max-retries");
    expect(options["demuxer-lavf-o"]).toBeUndefined();
    expect(options["demuxer-lavf-o-clr"]).toBe("");
  });

  test("curl VOD loadfiles leave retry policy to mpv", () => {
    const options = buildPersistentLoadfileOptions(
      "https://cdn.example/vod.mp4",
      10,
      {},
      { networkBackend: "curl" },
    );

    expect(options).not.toHaveProperty("curl-max-retries");
  });

  test("a curl local-HLS loadfile keeps only the playlist protocol whitelist in lavf options", () => {
    const options = buildPersistentLoadfileOptions(
      "/tmp/kunai/materialized.m3u8",
      0,
      {},
      {
        isLive: true,
        networkBackend: "curl",
      },
    );

    expect(options).not.toHaveProperty("curl-max-retries");
    expect(options["demuxer-lavf-o"]).toBe(
      "protocol_whitelist=[file,tcp,tls,https,http,crypto,data]",
    );
    expect(options["demuxer-lavf-o"]).not.toContain("reconnect");
  });
});
