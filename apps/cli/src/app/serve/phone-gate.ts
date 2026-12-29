import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Who may use the phone page.
 *
 * The page can search, read what you watched and play video, so nothing but
 * the empty page itself is served to a device that has not paired. Pairing
 * takes the secret in the link (128 random bits, in the part of the address a
 * browser never sends) or a short code typed by hand. The code is guessable,
 * so it stops working after a few wrong tries.
 *
 * Everything lives in memory: stopping `kunai serve` unpairs every device.
 */

export const CODE_TRIES = 5;
const CODE_DIGITS = 6;

export type PairAttempt = { readonly secret?: string; readonly code?: string };

export type PairResult =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly reason: "wrong" | "locked"; readonly triesLeft: number };

export type PhoneGate = {
  readonly secret: string;
  readonly code: string;
  readonly pair: (attempt: PairAttempt) => PairResult;
  /** The paired device a request comes from, or null. */
  readonly deviceOf: (request: Request) => string | null;
  readonly cookie: (token: string) => string;
  readonly pairedCount: () => number;
};

const hash = (value: string) => createHash("sha256").update(value).digest();

/** Compares hashes, so the time taken says nothing about the value or its length. */
const same = (a: string, b: string) => timingSafeEqual(hash(a), hash(b));

function randomCode(): string {
  const limit = 10 ** CODE_DIGITS;
  // Values above the last full multiple would make low codes more likely.
  const ceiling = Math.floor(2 ** 32 / limit) * limit;
  let value = ceiling;
  while (value >= ceiling) value = crypto.getRandomValues(new Uint32Array(1))[0] ?? ceiling;
  return String(value % limit).padStart(CODE_DIGITS, "0");
}

const randomToken = (bytes: number) =>
  crypto
    .getRandomValues(new Uint8Array(bytes))
    .toBase64({ alphabet: "base64url", omitPadding: true });

export function createPhoneGate(input: {
  readonly port: () => number;
  readonly onPaired?: () => void;
  readonly onLocked?: () => void;
}): PhoneGate {
  const secret = randomToken(16);
  const code = randomCode();
  const devices = new Set<string>();
  let triesLeft = CODE_TRIES;
  // Cookies ignore the port, so the name carries it: two servers never swap devices.
  const cookieName = () => `kunai-${input.port()}`;

  const admit = (): PairResult => {
    const token = randomToken(32);
    devices.add(hash(token).toString("hex"));
    input.onPaired?.();
    return { ok: true, token };
  };

  return {
    secret,
    code,
    pair(attempt) {
      if (attempt.secret && same(attempt.secret, secret)) return admit();
      if (triesLeft <= 0) return { ok: false, reason: "locked", triesLeft: 0 };
      if (attempt.code && same(attempt.code.replace(/\D/g, ""), code)) {
        triesLeft = CODE_TRIES;
        return admit();
      }
      // A wrong secret cannot be a near miss, and an old link should not use up the code.
      if (attempt.code) {
        triesLeft -= 1;
        if (triesLeft === 0) input.onLocked?.();
      }
      return { ok: false, reason: triesLeft === 0 ? "locked" : "wrong", triesLeft };
    },
    deviceOf(request) {
      const wanted = `${cookieName()}=`;
      const held = request.headers
        .get("cookie")
        ?.split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith(wanted));
      if (!held) return null;
      const id = hash(held.slice(wanted.length)).toString("hex");
      return devices.has(id) ? id : null;
    },
    cookie: (token) => `${cookieName()}=${token}; HttpOnly; SameSite=Strict; Path=/`,
    pairedCount: () => devices.size,
  };
}

/**
 * Whether a request was made to this server by name, from this server's own
 * page. The `Host` check stops a website that points its own name at this
 * address; the `Origin` check stops one that posts here from its own page.
 */
export function isOwnRequest(request: Request, hosts: ReadonlySet<string>): boolean {
  const host = request.headers.get("host")?.toLowerCase();
  if (!host || !hosts.has(host)) return false;
  const origin = request.headers.get("origin");
  if (origin !== null) return origin.toLowerCase() === `http://${host}`;
  return request.method === "GET" || request.method === "HEAD";
}

/** Addresses that belong to this device itself (computer loopback or on-device app). */
export function isLoopbackAddress(address: string): boolean {
  const plain = address.toLowerCase().replace(/^::ffff:/, "");
  if (plain === "::1") return true;
  const parts = plain.split(".").map(Number);
  return (
    parts.length === 4 &&
    parts[0] === 127 &&
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
  );
}

/** Addresses that only exist on this computer or a home network. */
export function isHomeAddress(address: string): boolean {
  const plain = address.toLowerCase().replace(/^::ffff:/, "");
  if (plain === "::1" || /^fe[89ab][0-9a-f]:/.test(plain) || /^f[cd][0-9a-f]{2}:/.test(plain))
    return true;
  const parts = plain.split(".").map(Number);
  const [a, b] = parts;
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255))
    return false;
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
    (a === 169 && b === 254)
  );
}
