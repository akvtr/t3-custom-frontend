import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { responseOutputSpeed, turnOutputSpeed } from "./composerStats.logic";

const usage = {
  usedTokens: 1_000,
  outputTokens: 500,
  promptCacheTtlMs: 300_000,
  promptCacheExpiresAt: "2026-12-26T00:05:00.000Z",
  updatedAt: "2026-12-26T00:00:10.000Z",
};

describe("responseOutputSpeed", () => {
  it("measures from the request the cache expiry implies to the final usage", () => {
    expect(responseOutputSpeed(usage)).toEqual({ tokensPerSecond: 50, basis: "response" });
  });

  it("has no speed at the start of a response or without a cache expiry", () => {
    expect(responseOutputSpeed({ ...usage, updatedAt: "2026-12-26T00:00:00.000Z" })).toBeNull();
    const { promptCacheExpiresAt: _, ...withoutExpiry } = usage;
    expect(responseOutputSpeed(withoutExpiry)).toBeNull();
  });
});

describe("turnOutputSpeed", () => {
  const turn = (startedAt: string, completedAt: string | null, outputTokens?: number) => ({
    startedAt: DateTime.makeUnsafe(startedAt),
    completedAt: completedAt === null ? null : DateTime.makeUnsafe(completedAt),
    ...(outputTokens === undefined
      ? {}
      : {
          turnTokenUsage: {
            usageStatus: "complete",
            usageScope: "main_agent",
            hasSubagents: false,
            inputTokens: 1,
            outputTokens,
          } satisfies OrchestrationV2ProviderTurn["turnTokenUsage"],
        }),
  });

  it("uses the newest finished turn with reported output", () => {
    expect(
      turnOutputSpeed([
        turn("2026-12-26T00:01:00.000Z", "2026-12-26T00:01:20.000Z", 400),
        turn("2026-12-26T00:00:00.000Z", "2026-12-26T00:00:10.000Z", 900),
        turn("2026-12-26T00:02:00.000Z", "2026-12-26T00:02:10.000Z"),
        turn("2026-12-26T00:03:00.000Z", null),
      ]),
    ).toEqual({ tokensPerSecond: 20, basis: "turn" });
  });
});
