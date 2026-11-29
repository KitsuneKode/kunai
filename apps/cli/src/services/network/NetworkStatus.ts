export type NetworkStatus = "online" | "offline" | "limited" | "unknown";

export type NetworkEvidence =
  | "startup-probe"
  | "provider-error"
  | "search-error"
  | "poster-error"
  | "subtitle-error"
  | "manual-refresh";

export type NetworkSnapshot = {
  readonly status: NetworkStatus;
  readonly checkedAt: number;
  readonly evidence: NetworkEvidence;
  readonly message?: string;
};

export type NetworkUserHint = {
  readonly tone: "neutral" | "warning";
  readonly title: string;
  readonly detail: string;
  readonly actions: readonly ("offline-library" | "retry" | "diagnostics" | "back")[];
};

/**
 * Substrings that identify a transport failure with no HTTP response behind it.
 *
 * Every entry must be a phrase the *transport* emits. A bare token like `dns`
 * used to be in this list and it was a live hazard: any provider message that
 * happened to contain those three letters — a title echoed into an error, a URL
 * with `dns` in a path — classified as `offline`, and
 * `DEFAULT_CONSECUTINE_OFFLINE_THRESHOLD = 2` across two distinct providers
 * then halts every remaining live candidate, including working ones. The
 * resolver's actual phrasings are enumerated instead.
 */
const NETWORK_ERROR_PATTERNS = [
  "enotfound",
  "eai_again",
  "econnrefused",
  "enetunreach",
  "network is unreachable",
  "err_internet_disconnected",
  "err_name_not_resolved",
  "unable to connect",
  "failedtoopensocket",
  "was there a typo in the url or port",
  // curl: "Could not resolve host: …" — the bare "could not resolve" prefix
  // covers wget and other transports too.
  "could not resolve",
  // glibc resolver: "Name or service not known" / "Temporary failure in name resolution"
  "name or service not known",
  "temporary failure in name resolution",
  // Windows resolver and Bun: "no such host"
  "no such host",
  // undici / Node: "dns lookup failed"; nslookup-flavoured: "dns query"
  "dns lookup",
  "dns query",
  "getaddrinfo",
  "nodename nor servname",
];

/** How many distinct hosts must fail before the machine is treated as offline. */
export const OFFLINE_DISTINCT_HOST_THRESHOLD = 3;

const FAILURE_HOST_PATTERNS = [
  /https?:\/\/([^/\s:?#]+)/iu,
  /enotfound\s+([^\s:/]+)/iu,
  /econnrefused\s+([^\s:/]+)/iu,
  /could not resolve host:?\s+([^\s:/]+)/iu,
];

/** Host named by a transport error, when the message includes one. */
export function failureHost(message: string): string | undefined {
  for (const pattern of FAILURE_HOST_PATTERNS) {
    const host = pattern
      .exec(message)?.[1]
      ?.replace(/[.,;]+$/u, "")
      .toLowerCase();
    if (host) return host;
  }
  return undefined;
}

const SYSTEM_OFFLINE_PATTERN = /enetunreach|network is unreachable|err_internet_disconnected/iu;

/** The OS or the transport says there is no route, not that one server refused. */
export function isSystemOffline(message: string): boolean {
  return SYSTEM_OFFLINE_PATTERN.test(message);
}

export function classifyNetworkFailure(message: string): NetworkStatus {
  const normalized = message.toLowerCase();
  if (NETWORK_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern))) return "offline";
  if (normalized.includes("timeout") || normalized.includes("timed out")) return "limited";
  return "unknown";
}

export function shouldShowNetworkUnavailableHint(input: {
  readonly snapshot: NetworkSnapshot | null | undefined;
  readonly context:
    | "online-search"
    | "playback-resolve"
    | "offline-library"
    | "offline-online-action";
}): boolean {
  if (input.snapshot?.status !== "offline") return false;
  return input.context !== "offline-library";
}

export function describeNetworkUnavailableAction(): string {
  return "Network unavailable · Open offline library or retry";
}

export function buildNetworkUserHint(input: {
  readonly snapshot: NetworkSnapshot | null | undefined;
  readonly context:
    | "online-search"
    | "playback-resolve"
    | "offline-library"
    | "offline-online-action";
}): NetworkUserHint | null {
  if (!input.snapshot) return null;
  if (input.context === "offline-library") return null;

  if (input.snapshot.status === "offline") {
    return {
      tone: "warning",
      title: "Internet unavailable",
      detail: "Online providers cannot be reached right now. Offline downloads are still playable.",
      actions:
        input.context === "offline-online-action"
          ? ["retry", "diagnostics", "back"]
          : ["offline-library", "retry", "diagnostics", "back"],
    };
  }

  if (input.snapshot.status === "limited") {
    return {
      tone: "neutral",
      title: "Connection looks slow",
      detail: "Kunai can retry online work or you can switch to saved offline titles.",
      actions: ["retry", "offline-library", "diagnostics", "back"],
    };
  }

  return null;
}
