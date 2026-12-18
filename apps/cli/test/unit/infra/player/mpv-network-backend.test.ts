import { describe, expect, test } from "bun:test";

import {
  clearMpvNetworkBackendCapabilityCache,
  parseMpvNetworkBackend,
  probeMpvNetworkBackend,
} from "@/infra/player/mpv-network-backend";
import { runMpvProbeCommand } from "@/infra/player/mpv-probe-command";
import { resolveMpvRuntimeOptions } from "@/infra/player/mpv-runtime-probe";
import { buildPersistentLoadfileOptions } from "@/infra/player/mpv-stream-http-headers";
import { buildMpvArgs } from "@/mpv";

describe("mpv network backend probe", () => {
  test("distinguishes curl defaults from builds without curl", () => {
    expect(
      parseMpvNetworkBackend(
        " --curl-enabled                   Flag (default: yes)\n --demuxer-lavf-o Key/value list",
      ),
    ).toBe("curl");
    expect(parseMpvNetworkBackend(" --curl-enabled                   Flag (default: no)\n")).toBe(
      "curl-off",
    );
    expect(parseMpvNetworkBackend(" --cache yes\n")).toBe("lavf");
    expect(parseMpvNetworkBackend("")).toBe("unknown");
    expect(parseMpvNetworkBackend(" --curl-enabled Flag")).toBe("unknown");
  });

  test("probe caches completed and failed results without assuming curl is absent", async () => {
    const invocation = { argv: ["flatpak", "run", "io.mpv.Mpv"], via: "flatpak" } as const;
    let calls = 0;
    let next = { ok: false, stdout: "" };
    const runListOptions = async () => {
      calls += 1;
      return next;
    };

    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("unknown");
    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("unknown");
    expect(calls).toBe(1);

    clearMpvNetworkBackendCapabilityCache();
    next = { ok: true, stdout: " --curl-enabled                   Flag (default: yes)\n" };
    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("curl");
    expect(await probeMpvNetworkBackend(invocation, runListOptions)).toBe("curl");
    expect(calls).toBe(2);
  });

  test("capability probes filter child credentials without losing ordinary variables", async () => {
    // Bun can inherit the environment from process startup. Seed the sentinel
    // before starting the probe runner, without changing the test process.
    const runner = import.meta.resolve("@/infra/player/mpv-probe-command");
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `
        import { runMpvProbeCommand } from ${JSON.stringify(runner)};
        const inspect = 'console.log(Boolean(process.env.PATH), "KUNAI_PROBE_TEST_TOKEN" in process.env)';
        for (const arg of ["--list-options", "--vo=help"]) {
          const result = await runMpvProbeCommand([process.execPath, "-e", inspect, "--"], arg);
          if (!result.ok) process.exit(1);
          console.log(result.stdout.trim());
        }
      `,
      ],
      { env: { ...process.env, KUNAI_PROBE_TEST_TOKEN: "synthetic" }, stdout: "pipe" },
    );
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(output.trim().split(/\r?\n/)).toEqual(["true false", "true false"]);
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
  test("curl-default launches respect mpv.conf and omit unused reconnect hints", () => {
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

    expect(args.some((arg) => arg.startsWith("--curl-enabled="))).toBe(false);
    expect(args.some((arg) => arg.startsWith("--curl-max-retries="))).toBe(false);
    expect(args.filter((arg) => arg.startsWith("--demuxer-lavf-o="))).toEqual([]);
    expect(args.some((arg) => arg.includes("reconnect="))).toBe(false);
  });

  test("only addon files force lavf when curl is available, regardless of its default", async () => {
    const url = "https://cdn.example/episode.mp4";
    for (const value of ["yes", "no"]) {
      const networkBackend = await probeMpvNetworkBackend(
        { argv: ["mpv-addon-test", value], via: "path" },
        async () => ({ ok: true, stdout: ` --curl-enabled Flag (default: ${value})` }),
      );
      for (const persistent of [false, true]) {
        const args = buildMpvArgs(
          { url, headers: {}, subtitle: null, displayTitle: "Addon", stremioAddon: true },
          null,
          { persistent, mpv: { networkBackend } },
        );
        expect(args).not.toContain("--curl-enabled=yes");
        const block = args.slice(args.indexOf("--{") + 1, args.indexOf("--}"));
        expect(block).toContain("--curl-enabled=no");
        expect(block).toContain("--stream-lavf-o=max_redirects=0");
      }
      const addon = buildPersistentLoadfileOptions(
        url,
        0,
        {},
        { networkBackend, stremioAddon: true },
      );
      expect(addon).toMatchObject({ "curl-enabled": "no", "stream-lavf-o": "max_redirects=0" });
      expect(buildPersistentLoadfileOptions(url, 0, {}, { networkBackend })).not.toHaveProperty(
        "curl-enabled",
      );
    }
    const unprobed = buildPersistentLoadfileOptions(
      url,
      0,
      {},
      { networkBackend: "unknown", stremioAddon: true },
    );
    expect(unprobed).toHaveProperty("curl-enabled", "no");
    const legacy = buildPersistentLoadfileOptions(
      url,
      0,
      {},
      { networkBackend: "lavf", stremioAddon: true },
    );
    expect(legacy).not.toHaveProperty("curl-enabled");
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
