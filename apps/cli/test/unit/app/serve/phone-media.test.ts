import { describe, expect, test } from "bun:test";

import { browserMedia } from "@/app/serve/phone-opens";
import { phoneSubtitles } from "@/app/serve/phone-playback";
import { toWebVtt } from "@/app/serve/phone-subtitles";
import { drawQrCode, qrCode } from "@/app/serve/qr-code";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("what a phone browser plays by itself", () => {
  test.each([
    ["a playlist by its type", "application/x-mpegURL", "", "hls"],
    ["a playlist sent as plain bytes", "application/octet-stream", "\uFEFF#EXTM3U\n", "hls"],
    ["an MP4 with a wrong type", "text/plain", "\0\0\0\x20ftypisom", "file"],
    ["a Matroska file", "video/mp4", "\x1aE\xdf\xa3matroska", null],
    ["a DASH manifest", "application/dash+xml", "<MPD></MPD>", null],
    ["an error page", "text/html", "<!doctype html>", null],
  ] as const)("%s", (_name, type, head, kind) => {
    const raw = head.startsWith("\uFEFF")
      ? bytes(head)
      : Uint8Array.from(head, (c) => c.charCodeAt(0));
    expect(browserMedia(type, raw)).toBe(kind);
  });
});

describe("subtitles", () => {
  test("SubRip becomes WebVTT", () => {
    const srt = "\uFEFF1\r\n0:00:01,5 --> 00:00:03,250\r\n{\\an8}Hello, 1,000 times\r\n";
    expect(toWebVtt(srt)).toBe("WEBVTT\n\n1\n00:00:01.500 --> 00:00:03.250\nHello, 1,000 times\n");
  });

  test("WebVTT stays as it is, and a styled format is refused", () => {
    expect(toWebVtt("WEBVTT\n\n00:01.000 --> 00:02.000\nHi")).toStartWith("WEBVTT\n\n00:01.000");
    expect(toWebVtt("[Script Info]\nTitle: x\n[Events]\nDialogue: 0,0:00:01.00,…")).toBeNull();
  });

  test("the chosen one is first and each language appears once", () => {
    const track = (url: string, language: string) => ({ url, language });
    const list = phoneSubtitles({
      subtitle: "https://s.example/en-2.srt",
      subtitleList: [
        track("https://s.example/es.srt", "es"),
        track("https://s.example/en-1.srt", "en"),
        track("https://s.example/en-2.srt", "en"),
        { ...track("https://s.example/en-3.srt", "en"), display: "English2" },
        track("file:///etc/passwd", "de"),
        // The gateway refuses home addresses, so offering one would shift every later language.
        track("http://127.0.0.1/fr.srt", "fr"),
      ],
    });
    expect(list.map(({ url, label }) => [url, label])).toEqual([
      ["https://s.example/en-2.srt", "English"],
      ["https://s.example/es.srt", "Spanish"],
    ]);
  });
});

describe("the QR code", () => {
  // Every length from 1 to 106 was read back with an independent decoder (jsQR);
  // these hold the result still.
  test("a home address with its secret", () => {
    const code = qrCode("http://192.168.1.23:8486/#aZ09_-xyQaZ09_-xyQaZ09") ?? [];
    const cells = code.map((row) => row.map((dark) => (dark ? "1" : "0")).join("")).join("\n");
    expect(code.length).toBe(29);
    expect(Bun.hash.xxHash32(cells).toString(16)).toBe("a677001c");
  });

  test("an address too long for it is null, not a broken picture", () => {
    expect(qrCode("x".repeat(106))).not.toBeNull();
    expect(qrCode("x".repeat(107))).toBeNull();
  });

  test("it is drawn black on white with a margin", () => {
    const lines = drawQrCode(qrCode("hi") ?? []).split("\n");
    expect(lines).toHaveLength(13);
    expect(lines.every((line) => line.startsWith("\u001b[38;2;0;0;0;48;2;255;255;255m  "))).toBe(
      true,
    );
  });
});
