// The room people meet in: its name, its server, and how someone types it
//
// A room is only a name on a Syncplay server, so whoever knows the name can
// come in. Kunai makes one nobody would guess.

import {
  MAX_WATCH_ROOM_NAME,
  normalizeWatchServer,
  type WatchRoomRef,
} from "@/domain/share/playback-target-ref";
import { sanitizeTerminalText } from "@/domain/text-display";

const PUBLIC_HOST = "syncplay.pl";
/** Syncplay's own public servers. Each port is a server of its own. */
const PUBLIC_PORTS = [8995, 8996, 8997, 8998, 8999] as const;
/** What the Syncplay program uses when nobody says a port. */
const DEFAULT_PORT = 8999;
const DEFAULT_SERVER = `${PUBLIC_HOST}:${DEFAULT_PORT}`;

/** Never the name of the computer's user: people in the room see it. */
export const DEFAULT_NAME = "Guest";
export const MAX_NAME = 16;

/** No letters that look alike, for a name read out loud. */
const ROOM_LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const ROOM_RANDOM_LETTERS = 16;

/** `random` gives a whole number from 0 up to, not including, its argument. */
export function newRoomName(random: (below: number) => number): string {
  let name = "kunai-";
  for (let at = 0; at < ROOM_RANDOM_LETTERS; at += 1) {
    name += ROOM_LETTERS[random(ROOM_LETTERS.length)] ?? "x";
  }
  return name;
}

/** The person's own server, or one of the public ones so they share the load. */
export function serverForNewRoom(saved: string, random: (below: number) => number): string {
  return (
    parseServer(saved) ?? `${PUBLIC_HOST}:${PUBLIC_PORTS[random(PUBLIC_PORTS.length)] ?? 8999}`
  );
}

/** `host`, `host:port` or `[v6]:port`. Null when it is not an address. */
export function parseServer(typed: string): string | null {
  const value = typed.trim();
  if (!value) return null;
  return normalizeWatchServer(value) ?? normalizeWatchServer(`${value}:${DEFAULT_PORT}`);
}

export function splitServer(server: string) {
  const colon = server.lastIndexOf(":");
  return {
    host: server.slice(0, colon).replace(/^\[|\]$/g, ""),
    port: Number(server.slice(colon + 1)),
  };
}

/**
 * A room typed by hand: `movie-night`, or `host:port/movie-night`. Syncplay's
 * own rooms can hold a slash, so only an address in front of one counts.
 */
export function parseRoom(typed: string, savedServer: string): WatchRoomRef | null {
  const value = typed.trim();
  const slash = value.indexOf("/");
  const address = value.slice(0, Math.max(0, slash));
  const server = address.includes(":") || address.includes(".") ? parseServer(address) : null;
  const name = (server ? value.slice(slash + 1) : value).trim();
  if (!name || name.length > MAX_WATCH_ROOM_NAME) return null;
  // Nobody said the people there want to wait, so Kunai does not make them.
  return { name, server: server ?? parseServer(savedServer) ?? DEFAULT_SERVER, wait: false };
}

/** Syncplay writes `+name:hash` for a room only its operators can steer. */
export function isOperatorRoom(name: string): boolean {
  return /^\+.*:\w{12}$/.test(name);
}

/** Anything from the network, safe to print on one line. */
export function plainText(raw: string, length: number): string {
  return sanitizeTerminalText(raw).replace(/\s+/g, " ").trim().slice(0, length);
}

export function cleanName(typed: string): string {
  return plainText(typed, MAX_NAME) || DEFAULT_NAME;
}
