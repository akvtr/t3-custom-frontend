import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import { modelPickerModelKey } from "./modelPickerKeys";
import {
  poolSources,
  resolveModelUsageReadings,
  resolveThreadDetailsLimits,
} from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});

describe("resolveModelUsageReadings", () => {
  const weekly = (id: string, usedPercent: number) => ({
    id,
    kind: "weekly" as const,
    label: id,
    usedPercent,
  });
  function left(
    providers: readonly ServerProvider[],
    sources: readonly UsageLimitSourceSnapshot[],
    models: ReadonlyArray<readonly [string, string]>,
  ) {
    const rows = models.map(([instance, slug]) => ({
      instanceId: ProviderInstanceId.make(instance),
      slug,
    }));
    const readings = resolveModelUsageReadings(rows, providers, sources, now);
    return rows.map((row) => readings.get(modelPickerModelKey(row.instanceId, row.slug))?.left);
  }
  const direct = (id: string, usageLimits: ServerProviderUsageLimits): ServerProvider => ({
    ...claudeInstance(usageLimits),
    instanceId: ProviderInstanceId.make(id),
    auth: { status: "authenticated", email: `${id}@example.com` },
  });

  it("shows the tightest limit that applies to each model on its own instance", () => {
    const personal = direct("personal", {
      checkedAt,
      windows: [...limitsAt(28).windows, weekly("seven_day", 15), weekly("seven_day_opus", 90)],
    });
    const spent = direct("spent", limitsAt(100));
    const unread = direct("unread", unsupported);
    expect(
      left(
        [personal, spent, unread],
        [],
        [
          ["personal", "claude-sonnet-5"],
          ["personal", "claude-opus-5-5"],
          ["spent", "claude-sonnet-5"],
          ["unread", "claude-sonnet-5"],
          ["missing", "claude-sonnet-5"],
        ],
      ),
    ).toEqual([72, 10, 0, undefined, undefined]);
  });

  it("counts Cursor's two buckets as one allowance for models that can use both", () => {
    const cursor: ServerProvider = {
      ...direct("cursor", {
        checkedAt,
        windows: [
          { ...weekly("autoPercentUsed", 95), kind: "monthly" },
          { ...weekly("apiPercentUsed", 40), kind: "monthly" },
        ],
      }),
      driver: ProviderDriverKind.make("cursor"),
    };
    expect(
      left(
        [cursor],
        [],
        [
          ["cursor", "auto"],
          ["cursor", "gpt-5.5"],
        ],
      ),
    ).toEqual([60, 60]);
    // An HTTP quota is a limit of its own, even when it borrows a Cursor bucket's id.
    const quota: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("quota"),
      kind: "http",
      label: "Quota",
      checkedAt,
      accounts: [],
      quotaAccounts: [
        {
          id: "team",
          label: "Team",
          providerInstanceId: cursor.instanceId,
          windows: [weekly("apiPercentUsed", 95)],
        },
      ],
    };
    expect(left([cursor], [quota], [["cursor", "auto"]])).toEqual([5]);
  });

  it("averages a hub's accounts over the windows that apply, and includes HTTP quotas", () => {
    const pooled = hub("Hub", [
      { id: "a.json", limits: { checkedAt, windows: [weekly("seven_day", 20)] } },
      {
        id: "b.json",
        limits: { checkedAt, windows: [weekly("seven_day", 40), weekly("seven_day_opus", 95)] },
      },
    ]);
    const quota: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("quota"),
      kind: "http",
      label: "Quota",
      checkedAt,
      accounts: [],
      quotaAccounts: [
        {
          id: "team",
          label: "Team",
          providerInstanceId: instanceId,
          windows: [weekly("budget", 45)],
        },
      ],
    };
    const models = [
      ["claudeAgent", "claude-sonnet-5"],
      ["claudeAgent", "claude-opus-5-5"],
    ] as const;
    expect(left([claudeInstance(unsupported)], [pooled], models)).toEqual([70, 5]);
    expect(left([claudeInstance(unsupported)], [pooled, quota], models)).toEqual([55, 5]);
  });
});
