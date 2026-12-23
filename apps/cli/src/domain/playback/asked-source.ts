// The sources asked for the thing about to play, and how each one went
//
// Several are asked at once, so one name cannot describe the wait.

import type { ResolveErrorCode } from "@kunai/types";

export type AskedSource = {
  readonly id: string;
  readonly name: string;
  readonly outcome: "asking" | "found" | "missing" | "no-answer" | "unusable";
};

const FAILED_OUTCOME: Partial<Record<ResolveErrorCode, AskedSource["outcome"]>> = {
  "not-found": "missing",
  "unsupported-title": "missing",
  timeout: "no-answer",
  "network-error": "no-answer",
};

export function outcomeOfFailure(code: ResolveErrorCode): AskedSource["outcome"] {
  return FAILED_OUTCOME[code] ?? "unusable";
}

/** The list with this source's latest news, in the order they were first asked. */
export function noteAskedSource(
  asked: readonly AskedSource[],
  news: AskedSource,
): readonly AskedSource[] {
  return asked.some(({ id }) => id === news.id)
    ? asked.map((source) => (source.id === news.id ? news : source))
    : [...asked, news];
}
