import { expect, test } from "bun:test";

import { quickStartHlsMaster } from "../src/shared/hls-quick-start";

const audio = (name: string, language: string, extra = "") =>
  `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="${name}",LANGUAGE="${language}",${extra}URI="${language}.m3u8"`;

const NINE_LANGUAGES = [
  "#EXTM3U",
  "#EXT-X-VERSION:6",
  "#EXT-X-INDEPENDENT-SEGMENTS",
  audio("Japanese", "jpn", "DEFAULT=YES,"),
  audio("English", "eng"),
  audio("German", "ger"),
  audio("Spanish (Latin America)", "es-419"),
  audio("French", "fr"),
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="German",LANGUAGE="de",URI="sub-de.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,AUDIO="aac",SUBTITLES="subs"',
  "360.m3u8",
  '#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1920x1080,CODECS="avc1.640032,mp4a.40.2",AUDIO="aac",SUBTITLES="subs"',
  "1080.m3u8",
];

const kept = (lines: readonly string[], preference?: string) => {
  const result = quickStartHlsMaster(lines.join("\n"), preference);
  return result && [...result.text.matchAll(/TYPE=AUDIO.*URI="([^"]+)"/g)].map(([, uri]) => uri);
};

test("keeps the best quality and everything that is not audio or another quality", () => {
  const result = quickStartHlsMaster(NINE_LANGUAGES.join("\n"));
  expect(result?.variantUri).toBe("1080.m3u8");
  expect(result?.text).not.toContain("360");
  expect(result?.text).toContain("#EXT-X-VERSION:6\n#EXT-X-INDEPENDENT-SEGMENTS");
  expect(result?.text).toContain('URI="sub-de.m3u8"');
  expect(result?.text).toEndWith("1080.m3u8");
});

test("keeps the default, the sub and dub pair, and the language asked for", () => {
  expect(kept(NINE_LANGUAGES)).toEqual(["jpn.m3u8", "eng.m3u8"]);
  expect(kept(NINE_LANGUAGES, "original")).toEqual(["jpn.m3u8", "eng.m3u8"]);
  expect(kept(NINE_LANGUAGES, "dub")).toEqual(["jpn.m3u8", "eng.m3u8"]);
  expect(kept(NINE_LANGUAGES, "de")).toEqual(["jpn.m3u8", "eng.m3u8", "ger.m3u8"]);
  expect(kept(NINE_LANGUAGES, "Spanish")).toEqual(["jpn.m3u8", "eng.m3u8", "es-419.m3u8"]);
});

test("keeps every language when the one asked for is not named", () => {
  expect(kept(NINE_LANGUAGES, "ko")).toHaveLength(5);
});

test("drops a track that is listed twice", () => {
  const twice = NINE_LANGUAGES.filter((line) => !/ger|es-419|fr\./.test(line));
  twice.splice(4, 0, audio("Japanese 2", "jpn"));
  expect(kept(twice)).toEqual(["jpn.m3u8", "eng.m3u8"]);
});

test("keeps every track of a list with no languages and no default", () => {
  const unnamed = ["a", "b", "c"].map(
    (id) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="${id}",URI="${id}.m3u8"`,
  );
  expect(kept(["#EXTM3U", ...unnamed, ...NINE_LANGUAGES.slice(-4)])).toHaveLength(3);
});

test("changes nothing when there is nothing to drop", () => {
  expect(quickStartHlsMaster("#EXTM3U\n#EXTINF:3,\n1.ts\n#EXT-X-ENDLIST")).toBeNull();
  expect(quickStartHlsMaster("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n1080.m3u8")).toBeNull();
});
