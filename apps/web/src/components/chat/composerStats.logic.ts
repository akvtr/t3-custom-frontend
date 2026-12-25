import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ProviderTurnTokenUsage,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

export interface OutputSpeed {
  readonly tokensPerSecond: number;
  /** `response`: one model response while it generated. `turn`: a whole turn, tool time included. */
  readonly basis: "response" | "turn";
}

// A response that arrives in one burst has no meaningful duration to divide by.
const MIN_MEASURED_MS = 250;

function outputSpeed(
  outputTokens: number | undefined,
  elapsedMs: number,
  basis: OutputSpeed["basis"],
): OutputSpeed | null {
  if (!outputTokens || !(elapsedMs >= MIN_MEASURED_MS)) return null;
  return { tokensPerSecond: (outputTokens * 1_000) / elapsedMs, basis };
}

/**
 * Speed of the model response the usage describes. Usage carries no request time of its own, but
 * the prompt cache expires a fixed time after the request, so its expiry minus its lifetime is it.
 * Only Claude reports the cache expiry.
 */
export function responseOutputSpeed(
  usage: OrchestrationV2ProviderTurnTokenUsage | null,
): OutputSpeed | null {
  if (usage?.promptCacheExpiresAt === undefined || usage.promptCacheTtlMs === undefined) {
    return null;
  }
  const requestedAt = Date.parse(usage.promptCacheExpiresAt) - usage.promptCacheTtlMs;
  return outputSpeed(usage.outputTokens, Date.parse(usage.updatedAt) - requestedAt, "response");
}

/** Average speed of the newest finished turn that reported its output tokens. */
export function turnOutputSpeed(
  turns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "startedAt" | "completedAt" | "turnTokenUsage">
  >,
): OutputSpeed | null {
  let latest: OutputSpeed | null = null;
  let latestCompletedAt = Number.NEGATIVE_INFINITY;
  for (const { startedAt, completedAt, turnTokenUsage } of turns) {
    if (startedAt === null || completedAt === null || turnTokenUsage?.localCommand) continue;
    const completedAtMs = DateTime.toEpochMillis(completedAt);
    if (completedAtMs < latestCompletedAt) continue;
    const speed = outputSpeed(
      turnTokenUsage?.outputTokens,
      completedAtMs - DateTime.toEpochMillis(startedAt),
      "turn",
    );
    if (speed === null) continue;
    latest = speed;
    latestCompletedAt = completedAtMs;
  }
  return latest;
}
