import { ProviderHttpError } from "../runtime/fetch";
import { MovyDecryptError } from "./streamcrypto";

export function classifyMovyError(error: unknown, message: string) {
  return error instanceof ProviderHttpError
    ? {
        // Preserve an explicit API refusal, rate limit, and the definitive miss
        // from 404/410 when translating to a cycle failure.
        code: error.code,
        retryable: error.retryable,
        failureClass:
          error.code === "blocked"
            ? ("candidate-blocked" as const)
            : error.code === "rate-limited"
              ? ("candidate-rate-limited" as const)
              : error.code === "not-found" || error.status === 404 || error.status === 410
                ? ("candidate-empty" as const)
                : ("candidate-network" as const),
      }
    : error instanceof MovyDecryptError
      ? {
          code: "parse-failed" as const,
          retryable: false,
          failureClass: "candidate-parse" as const,
        }
      : error instanceof Error && error.name === "TimeoutError"
        ? {
            code: "timeout" as const,
            retryable: true,
            failureClass: "candidate-timeout" as const,
          }
        : {
            // Raw transport errors (ENOTFOUND, ECONNRESET, fetch failed)
            // are offline-class evidence — non-retryable so the cycle's
            // offline early-exit can still trigger.
            code: "network-error" as const,
            retryable:
              !/enotfound|eai_again|enetunreach|econnrefused|econnreset|fetch failed|socket/i.test(
                message,
              ),
            failureClass: "candidate-network" as const,
          };
}
