import { expect, test } from "bun:test";

import {
  buildYoutubeMpvYtdlRawOptions,
  buildYoutubeYtdlCliArgs,
  findYoutubeMediaAddresses,
  joinMpvYtdlRawOptions,
  ytdlCliArgsFromMpvRawOptions,
  type YtDlpSpawn,
} from "../src/youtube";

const WATCH = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

function ytDlp(stdout: string, exitCode = 0) {
  const commands: (readonly string[])[] = [];
  const spawn: YtDlpSpawn = (command) => {
    commands.push(command);
    return {
      stdout: new Blob([stdout]).stream(),
      stderr: new Blob([""]).stream(),
      exited: Promise.resolve(exitCode),
      kill: () => {},
    };
  };
  return { spawn, commands };
}

test("mpv's option text reads back as the same yt-dlp arguments", () => {
  const options = {
    cookiesFile: "/home/é/cookies, old.txt",
    extractorArgs: "youtube:player_client=web,tv",
    isLive: true,
  };
  const raw = joinMpvYtdlRawOptions(buildYoutubeMpvYtdlRawOptions(options));
  // Subtitle languages are the one thing mpv takes separately.
  const args = buildYoutubeYtdlCliArgs(options);
  expect(ytdlCliArgsFromMpvRawOptions(raw)).toEqual(args.slice(0, args.indexOf("--sub-langs")));
  expect(ytdlCliArgsFromMpvRawOptions(undefined)).toEqual([]);
});

test("picture and sound come back as two addresses", async () => {
  const fake = ytDlp("https://media.example/v\nhttps://media.example/a\n");
  const found = await findYoutubeMediaAddresses({
    watchUrl: WATCH,
    format: "bv*+ba/b",
    spawn: fake.spawn,
  });
  expect(found).toEqual({ url: "https://media.example/v", audioUrl: "https://media.example/a" });
  const command = fake.commands[0] ?? [];
  expect(command.slice(command.indexOf("--format"))).toEqual(["--format", "bv*+ba/b", "--", WATCH]);
});

test("one address has no separate sound", async () => {
  const fake = ytDlp("https://media.example/both\n");
  expect(await findYoutubeMediaAddresses({ watchUrl: WATCH, spawn: fake.spawn })).toEqual({
    url: "https://media.example/both",
  });
});

test("a refusal, or anything that is not a web address, is no answer", async () => {
  for (const fake of [
    ytDlp("https://media.example/v\n", 1),
    ytDlp(""),
    ytDlp("file:///etc/passwd\n"),
    ytDlp("https://a.example\nhttps://b.example\nhttps://c.example\n"),
  ]) {
    expect(await findYoutubeMediaAddresses({ watchUrl: WATCH, spawn: fake.spawn })).toBeNull();
  }
});
