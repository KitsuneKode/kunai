export type ProviderResolveAttemptCopyInput = {
  readonly providerName: string;
  readonly attempt: number;
  readonly maxAttempts: number;
};

export function describeProviderResolveAttemptDetail({
  providerName,
  attempt,
  maxAttempts,
}: ProviderResolveAttemptCopyInput): string {
  return attempt <= 1
    ? `Trying ${providerName} (${attempt}/${maxAttempts})`
    : `Retrying ${providerName} (${attempt}/${maxAttempts})`;
}

export function describeProviderResolveAttemptNote({
  attempt,
  maxAttempts,
}: Pick<ProviderResolveAttemptCopyInput, "attempt" | "maxAttempts">): string {
  if (maxAttempts <= 1) {
    return "Kunai tries another source if this one stalls.";
  }

  if (attempt <= 1) {
    return "Kunai retries once more before it changes source.";
  }

  if (attempt >= maxAttempts) {
    return "Last try here before Kunai changes source.";
  }

  return "Shift+F skips to the next source.";
}

export function describeProviderResolveProviderNote(isFallback: boolean): string {
  return isFallback ? "Trying the next source." : "Kunai retries here before it changes source.";
}

export function describeProviderFallbackDetail({
  fromProviderName,
  toProviderName,
}: {
  readonly fromProviderName: string;
  readonly toProviderName: string;
}): string {
  return `${fromProviderName} had nothing. Trying ${toProviderName}`;
}

export function describeProviderHedgeNote({
  toProviderName,
}: {
  readonly toProviderName: string;
}): string {
  return `Also trying ${toProviderName} in parallel to speed this up.`;
}

export function describeProviderHedgeDetail({
  toProviderName,
}: {
  readonly toProviderName: string;
}): string {
  return `Trying ${toProviderName} in parallel`;
}

export function describeProviderFallbackHaltedDetail(): string {
  return "You look offline, so Kunai stopped trying other sources.";
}

export function describeProviderFallbackHaltedNote(): string {
  return "The attempt already in flight is still running.";
}
