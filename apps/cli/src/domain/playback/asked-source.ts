// The sources asked for the thing about to play, and how each one went
//
// Several are asked at once, so one name cannot describe the wait.

import type { ResolveErrorCode } from "@kunai/types";

export type AskedSource = {
  readonly id: string;
  readonly name: string;
  readonly outcome: "asking" | "found" | "missing" | "no-answer" | "unusable";
};

export function outcomeOfFailure(code: ResolveErrorCode): AskedSource["outcome"] {
  switch (code) {
    case "not-found":
    case "unsupported-title":
      return "missing";
    case "timeout":
    case "network-error":
      return "no-answer";
    default:
      return "unusable";
  }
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
