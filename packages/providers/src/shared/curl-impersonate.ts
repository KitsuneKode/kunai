/**
 * Shared curl / curl-impersonate resolution for Cloudflare-fronted providers.
 *
 * Cloudflare fingerprints the TLS handshake, so a browser User-Agent over
 * plain curl's handshake is frequently still challenged. Where an impersonate
 * build exists we use it.
 *
 * Candidates are **discovered from PATH**, not listed here. A hardcoded
 * allowlist was the previous design and it rotted exactly as you would expect:
 * it named `curl_firefox135` / `curl_chrome136` and so kept selecting a stale
 * fingerprint on a machine carrying `curl_chrome150` and `curl_firefox147`,
 * while `curl_ff117` — lwthiker-era naming the maintained lexiforest fork never
 * ships — could never match at all. Upstream documents the wrapper naming as
 * `curl_<browser><version>[_os]`, so the shape is stable even though the
 * versions turn over every few weeks; discovery tracks it without edits.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { delimiter as PATH_DELIMITER, posix as posixPath, win32 as win32Path } from "node:path";

import { blockedLiteralTargetReason, getProviderDohResolver, proxyAppliesTo } from "@kunai/core";
import { resolveDesktopProfileDirs } from "@kunai/core/desktop-profile";

export type CurlCandidate = {
  readonly path: string;
  /** Prefix args required before request-specific flags/URL. */
  readonly prefixArgs: readonly string[];
  readonly impersonates: boolean;
  /**
   * Browser profile of the selected impersonate build (`chrome150`), or `null`
   * for plain curl. Carried so capability reporting can distinguish "a curl" from
   * "a curl that clears Cloudflare" instead of collapsing both to a green tick.
   */
  readonly profile: string | null;
};

/**
 * Seam for PATH inspection. Tests supply their own so a ranking assertion does
 * not depend on what happens to be installed on the machine running them.
 */
export type CurlEnvironment = {
  /** Absolute-path lookup for a bare command name. */
  readonly which: (command: string) => string | null;
  /** Executable basenames visible on PATH, in PATH order. */
  readonly listPathEntries: () => readonly string[];
  /** Filesystem existence probe seam. */
  readonly fileExists: (path: string) => boolean;
  /** Wrapper contents probe — used to tell modern `--impersonate` forwarders from legacy inline-flag wrappers. */
  readonly readTextFile: (path: string) => string | null;
  /** Platform probe seam for Windows wrapper behavior tests. */
  readonly platform: NodeJS.Platform;
  /**
   * Directories holding a Kunai-managed build — install.ps1's portable
   * helper — each with its `curl_*` entries. Consulted on Windows only, and
   * only after PATH.
   */
  readonly managedWrapperDirs: () => readonly ManagedWrapperDir[];
};

export type ManagedWrapperDir = { readonly dir: string; readonly entries: readonly string[] };

/**
 * Desktop families only, most-camouflaged first.
 *
 * Chrome leads because it carries the largest share of real browser traffic, so
 * its fingerprint is the least remarkable thing a WAF can see. Mobile builds
 * (`_android`, `_ios`) are deliberately excluded: a desktop CLI presenting a
 * phone's handshake is a mismatch a fingerprinter can notice. `curl_tor*` is
 * excluded for the same reason, more so.
 */
const FAMILY_RANK = ["chrome", "firefox", "ff", "safari", "edge"] as const;

/**
 * `curl_chrome150`, `curl_chrome133a`, `curl_firefox147`, `curl_safari260_ios`.
 *
 * The Windows release ships its wrappers as `.bat` around `curl-impersonate.exe`
 * — there are no extensionless wrappers in that archive at all. They still
 * match here so the ranking seam sees them, but `resolveCurlCandidate` skips
 * `.bat`/`.cmd` on win32: `Bun.spawn`'s BatBadBut guard refuses argv with
 * cmd.exe metacharacters, which every provider request carries, so the wrapper
 * was discoverable yet unspawnable — a green probe over a guaranteed throw.
 */
const WRAPPER_PATTERN = /^curl_([a-z]+?)(\d+)([a-z]*)(?:_(android|ios))?(?:\.(?:exe|bat|cmd))?$/i;

type ParsedWrapper = {
  readonly name: string;
  readonly family: string;
  readonly version: number;
  readonly revision: string;
};

function parseWrapper(entry: string): ParsedWrapper | null {
  const match = WRAPPER_PATTERN.exec(entry);
  if (!match) return null;
  const [, rawFamily = "", rawVersion = "", revision = "", mobile] = match;
  if (mobile) return null;
  const family = rawFamily.toLowerCase();
  if (!FAMILY_RANK.includes(family as (typeof FAMILY_RANK)[number])) return null;
  // rawVersion is `\d+` from WRAPPER_PATTERN, so parseInt cannot yield NaN here.
  const version = Number.parseInt(rawVersion, 10);
  return { name: entry, family, version, revision: revision.toLowerCase() };
}

/**
 * Best build wins within a family, then the most-camouflaged family wins.
 *
 * Ranking across families numerically would be meaningless — Safari's `260`
 * and Chrome's `150` do not live on one scale — so family is the outer key.
 */
function betterThan(a: ParsedWrapper, b: ParsedWrapper): boolean {
  const rankA = FAMILY_RANK.indexOf(a.family as (typeof FAMILY_RANK)[number]);
  const rankB = FAMILY_RANK.indexOf(b.family as (typeof FAMILY_RANK)[number]);
  if (rankA !== rankB) return rankA < rankB;
  if (a.version !== b.version) return a.version > b.version;
  return a.revision > b.revision;
}

function readPathEntries(): readonly string[] {
  // Windows environment variables are case-insensitive to the OS but not to
  // `process.env` in every runtime, and `Path` is the conventional casing there.
  const raw = process.env.PATH ?? process.env.Path ?? "";
  const entries: string[] = [];
  for (const dir of raw.split(PATH_DELIMITER)) {
    if (!dir) continue;
    try {
      for (const entry of readdirSync(dir)) {
        // Cheap prefix gate before the regex — a PATH directory can hold
        // thousands of entries and this runs on the capability-probe path.
        // Case-insensitive like WRAPPER_PATTERN: win32 filesystems happily
        // hold `Curl_chrome150.bat`, and skipping it would silently degrade to
        // plain curl on a machine that has impersonation installed.
        if (entry.length > 5 && entry.slice(0, 5).toLowerCase() === "curl_") {
          entries.push(entry);
        }
      }
    } catch {
      // An unreadable or absent PATH directory is normal, not an error.
    }
  }
  return entries;
}

/**
 * The scan is read from the capability probe as well as from two providers,
 * so it is cached — keyed on the PATH value, because a harness that prepends
 * shim dirs per session does change it mid-process. Injected environments
 * bypass the cache — a test must never see another test's PATH.
 */
let cachedPathRaw: string | null = null;
let cachedPathEntries: readonly string[] | null = null;

function defaultListPathEntries(): readonly string[] {
  // Keyed on the PATH that produced it — the "PATH never changes" assumption
  // is false under a harness that prepends shim dirs per session, and a stale
  // entry list would resolve a curl_* wrapper that no longer exists (or miss
  // one that was just added).
  const pathRaw = process.env.PATH ?? process.env.Path ?? "";
  if (cachedPathEntries === null || cachedPathRaw !== pathRaw) {
    cachedPathRaw = pathRaw;
    cachedPathEntries = readPathEntries();
  }
  return cachedPathEntries;
}

/**
 * Where install.ps1 provisions curl-impersonate on Windows
 * (`<data dir>/deps/curl-impersonate`, the archive possibly nesting its files
 * one level down). It also registers that dir on the user PATH, but a terminal
 * opened before the install never sees the new PATH, and an npm or bun install
 * never ran the helper step at all — so the managed location is searched
 * directly instead of trusting PATH to carry it.
 */
function defaultManagedWrapperDirs(): readonly ManagedWrapperDir[] {
  // Synthetic win32 tests inject their own managed directories rather than scanning the host.
  if (process.platform !== "win32") return [];
  const dataRoot =
    resolveDesktopProfileDirs("win32", process.env.KUNAI_CONFIG_DIR)?.dataDir ??
    (process.env.KUNAI_DATA_DIR || undefined) ??
    (process.env.LOCALAPPDATA ? win32Path.join(process.env.LOCALAPPDATA, "kunai") : undefined);
  if (!dataRoot) return [];
  const root = win32Path.join(dataRoot, "deps", "curl-impersonate");
  const dirs: ManagedWrapperDir[] = [];
  const scan = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    const entries = names.filter((name) => name.toLowerCase().startsWith("curl_"));
    if (entries.length > 0) dirs.push({ dir, entries });
    if (depth === 0) return;
    for (const name of names) {
      if (!name.includes(".")) scan(win32Path.join(dir, name), depth - 1);
    }
  };
  scan(root, 1);
  return dirs;
}

/**
 * The start of every provider curl argv: the binary, `-q`, then the build's
 * own prefix args. `-q` stops curl reading `~/.curlrc`, so a user's proxy,
 * `-L` or output flags cannot silently change what a provider request does —
 * and it only works as the very first argument (curl ignores it anywhere
 * else), which is why it sits ahead of the prefix args.
 */
export function curlArgvHead(curl: CurlCandidate): readonly string[] {
  return [curl.path, "-q", ...curl.prefixArgs];
}

/**
 * Pin curl to the shared DoH answer for `url`'s host with `--resolve`.
 *
 * `--doh-url` would be simpler, but curl does not fall back to system DNS when
 * the DoH endpoint is blocked, so every curl fetch would fail on such a
 * network. Going through the process-wide resolver instead shares its cache
 * and breaker with the fetch port: no answer, no flag, and curl resolves the
 * way it always has. TLS still verifies against the hostname in the URL.
 * Redirect targets (`-L`) resolve through the system, as before.
 */
export async function curlResolveArgs(
  url: string,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  const resolver = getProviderDohResolver();
  if (!resolver) return [];
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }
  if (proxyAppliesTo(parsed, process.env)) return [];
  const answers = await resolver.resolve(parsed.hostname, signal).catch(() => null);
  if (!answers || answers.length === 0) return [];
  const port = parsed.port || (parsed.protocol === "http:" ? "80" : "443");
  // Pin only public addresses, the rule the fetch port's pinned transport
  // applies: a loopback or private answer never steers curl.
  const addresses = answers
    .map((answer) => (answer.family === 6 ? `[${answer.address}]` : answer.address))
    .filter((address) => blockedLiteralTargetReason(`https://${address}/`) === null);
  if (addresses.length === 0) return [];
  return ["--resolve", `${parsed.hostname}:${port}:${addresses.join(",")}`];
}

/**
 * ani-cli sets cipher flags only on Darwin, and that restriction is
 * load-bearing: Windows `curl.exe` links Schannel, which rejects
 * `--tls13-ciphers` and does not understand OpenSSL cipher names, so passing
 * them there fails the request outright instead of hardening it.
 */
const CURL_CIPHERS =
  "ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305";
const CURL_TLS13_CIPHERS =
  "TLS_AES_128_GCM_SHA256:TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256";

/**
 * An impersonate build already ships a matching handshake, so forcing
 * ani-cli's cipher list over it would undo the fingerprint it exists to
 * provide.
 */
export function curlCipherArgs(
  impersonates: boolean,
  platform: NodeJS.Platform = process.platform,
): readonly string[] {
  if (impersonates || platform !== "darwin") return [];
  return ["--ciphers", CURL_CIPHERS, "--tls13-ciphers", CURL_TLS13_CIPHERS];
}

/** Every per-request transport flag a curl fetch needs: TLS ciphers, then the DoH pin. */
export async function curlTransportArgs(
  curl: CurlCandidate,
  url: string,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  return [...curlCipherArgs(curl.impersonates), ...(await curlResolveArgs(url, signal))];
}

/**
 * A modern Windows wrapper is a one-line forward to
 * `curl-impersonate.exe --compressed --impersonate <target> %*`. Older
 * wrappers (`curl_edge101`, `curl_safari170`, `curl_chrome99`…) instead embed
 * the entire handshake as explicit cipher/header flags — their profile name
 * is not a target the exe understands, so `--impersonate <profile>` would die
 * on an unrecognized-target error. The bat's own text is the version-proof
 * discriminator; extract the real target from it rather than trusting the
 * filename.
 */
function parseModernWrapperArgs(
  wrapperText: string | null,
): { readonly target: string; readonly compressed: boolean } | null {
  if (wrapperText === null) return null;
  const impersonate = /--impersonate[=\s]+"?([a-z0-9]+)"?/i.exec(wrapperText);
  if (!impersonate?.[1]) return null;
  return { target: impersonate[1], compressed: /--compressed\b/.test(wrapperText) };
}

export function resolveCurlCandidate(
  environment: Partial<CurlEnvironment> = {},
): CurlCandidate | null {
  const which =
    environment.which ?? ((command: string) => Bun.which(command, { PATH: process.env.PATH }));
  const listPathEntries = environment.listPathEntries ?? defaultListPathEntries;
  const fileExists = environment.fileExists ?? existsSync;
  const readTextFile =
    environment.readTextFile ??
    ((path: string) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    });
  const platform = environment.platform ?? process.platform;
  // Path semantics follow the *reported* platform, not the host's — a test
  // injecting `platform: "win32"` hands `which()` back Windows-style paths,
  // and POSIX dirname() cannot parse `C:\tools\…`.
  const pathApi = platform === "win32" ? win32Path : posixPath;

  const wrappers: ParsedWrapper[] = [];
  for (const entry of listPathEntries()) {
    const parsed = parseWrapper(entry);
    if (parsed) wrappers.push(parsed);
  }
  wrappers.sort((a, b) => (betterThan(a, b) ? -1 : betterThan(b, a) ? 1 : 0));

  // One decision per located wrapper, shared by the PATH scan and the managed
  // fallback so the two can never disagree about what a wrapper provides.
  const candidateFor = (wrapper: ParsedWrapper, resolved: string): CurlCandidate | null => {
    const profile = `${wrapper.family}${wrapper.version}${wrapper.revision}`;
    const extension = pathApi.extname(resolved).toLowerCase();
    const isCmdWrapper = extension === ".bat" || extension === ".cmd";
    // On POSIX a cmd wrapper can surface through WSL's interop PATH or an
    // MSYS-style dir, but execve cannot run it — treating it as "found" would
    // claim impersonation over a guaranteed ENOEXEC. The honest read on this
    // host is plain curl (or no curl).
    if (isCmdWrapper && platform !== "win32") return null;
    if (!isCmdWrapper) {
      return { path: resolved, prefixArgs: [], impersonates: true, profile };
    }
    // Bun.spawn refuses .bat/.cmd argv carrying cmd metacharacters
    // (BatBadBut), so invoke the sibling backend directly — but only when the
    // wrapper really is a `--impersonate` forwarder. A missing backend or a
    // legacy inline-flag wrapper means this entry cannot provide that
    // profile; keep walking the ranked list before settling for plain curl.
    const forward = parseModernWrapperArgs(readTextFile(resolved));
    if (!forward) return null;
    const backend = pathApi.join(pathApi.dirname(resolved), "curl-impersonate.exe");
    if (!fileExists(backend)) return null;
    return {
      path: backend,
      prefixArgs: [
        ...(forward.compressed ? ["--compressed"] : []),
        "--impersonate",
        forward.target,
      ],
      impersonates: true,
      profile: forward.target,
    };
  };

  // The managed copy is validated before PATH: the installer owns it, while a
  // PATH wrapper could be anything the caller's shell happens to resolve.
  if (platform === "win32") {
    const managedWrapperDirs = environment.managedWrapperDirs ?? defaultManagedWrapperDirs;
    for (const { dir, entries } of managedWrapperDirs()) {
      const managed = entries
        .map(parseWrapper)
        .filter((wrapper): wrapper is ParsedWrapper => wrapper !== null)
        .sort((a, b) => (betterThan(a, b) ? -1 : betterThan(b, a) ? 1 : 0));
      for (const wrapper of managed) {
        const candidate = candidateFor(wrapper, pathApi.join(dir, wrapper.name));
        if (candidate) return candidate;
      }
    }
  }

  for (const wrapper of wrappers) {
    const resolved = which(wrapper.name);
    if (!resolved) continue;
    const candidate = candidateFor(wrapper, resolved);
    if (candidate) return candidate;
  }

  let plain = which("curl");
  if (platform === "win32" && plain && /\.(?:bat|cmd)$/i.test(plain)) {
    // A shim in PATH can precede System32 curl.exe — prefer the executable.
    plain = which("curl.exe");
  }
  return plain ? { path: plain, prefixArgs: [], impersonates: false, profile: null } : null;
}

/**
 * Markers that appear on Cloudflare's own interstitials and on nothing an
 * origin serves.
 *
 * The word "cloudflare" and the `/cdn-cgi/` path are deliberately absent. A site
 * behind Cloudflare serves its *own* error pages through it, so those pages
 * carry the `cloudflareinsights.com` beacon and `/cdn-cgi/challenge-platform/`
 * scripts. Matching on either turns "one of this host's upstreams is down" into
 * "Cloudflare blocked us" — which is exactly the bug this table replaced in the
 * Miruro pipe. Verified 2026-09-11 against a live WAF 403 and a live
 * `502 upstream unreachable` page from the same host.
 */
const CLOUDFLARE_CHALLENGE_MARKERS = [
  "just a moment",
  "checking your browser",
  "__cf_chl",
] as const;

const CLOUDFLARE_BLOCK_MARKERS = [
  ...CLOUDFLARE_CHALLENGE_MARKERS,
  "attention required",
  "cf-error-details",
  "cf-wrapper",
] as const;

/**
 * Cloudflare's *interactive challenge* only — the "Just a moment…" interstitial
 * a browser can pass and a CLI cannot.
 *
 * Narrower than {@link isCloudflareBlockBody} on purpose: callers that retry or
 * re-search on a challenge should not also do so for a hard 1020-style block,
 * which no retry clears.
 */
export function isCloudflareChallengeText(text: string): boolean {
  const head = text.slice(0, 4_000).toLowerCase();
  return CLOUDFLARE_CHALLENGE_MARKERS.some((marker) => head.includes(marker));
}

/**
 * Any Cloudflare interstitial — a hard block or a challenge — as opposed to "a
 * body that happens to be HTML".
 *
 * Reach for this when the question is "did Cloudflare stop us", and for
 * {@link isCloudflareChallengeText} when it is specifically "can a better TLS
 * fingerprint get through". A non-Cloudflare HTML body here is a normal origin
 * failure and must be classified by its HTTP status instead.
 */
export function isCloudflareBlockBody(body: string): boolean {
  const head = body.slice(0, 200).toLowerCase();
  if (!head.includes("<!doctype html") && !head.includes("<html")) return false;
  const window = body.slice(0, 4_000).toLowerCase();
  return CLOUDFLARE_BLOCK_MARKERS.some((marker) => window.includes(marker));
}

export type ParsedCurlStatusOutput =
  | { readonly ok: true; readonly status: number; readonly body: string }
  | { readonly ok: false; readonly reason: "missing-marker" | "invalid-status" };

/**
 * Parse stdout written with `-w "${marker}%{http_code}"` from a zero-exit curl run.
 * Single source shared across curl-impersonate providers.
 */
export function parseCurlStatusOutput(stdout: string, marker: string): ParsedCurlStatusOutput {
  const index = stdout.lastIndexOf(marker);
  if (index < 0) return { ok: false, reason: "missing-marker" };
  const status = Number.parseInt(stdout.slice(index + marker.length).trim(), 10);
  if (!Number.isFinite(status) || status <= 0) return { ok: false, reason: "invalid-status" };
  return { ok: true, status, body: stdout.slice(0, index) };
}

/** Test-only: drop the memoized PATH scan. */
export const __testing = {
  resetPathCache(): void {
    cachedPathEntries = null;
  },
  parseWrapper,
  readPathEntries,
};
