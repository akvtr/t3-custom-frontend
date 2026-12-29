import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { tightestLimitReading, type UsageTone } from "@t3tools/client-runtime/state/usage";
import {
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  displayLimitWindows,
  hubRoutes,
  instanceHubs,
  isReadableModelWindow,
  modelUsageWindows,
  sortUsageWindows,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { modelPickerModelKey } from "./modelPickerKeys";

export type ThreadDetailsLimits =
  | { readonly kind: "instance"; readonly limits: ServerProviderUsageLimits }
  | { readonly kind: "pool"; readonly windows: readonly LimitPoolWindow[] };

// collectLimitAccounts keys its input by environment; the card reads one, so any id serves.
const CARD_ENVIRONMENT = EnvironmentId.make("thread-details");

type AccountWindowFilter = (
  driver: ServerProvider["driver"],
  windows: readonly ServerProviderUsageWindow[],
) => readonly ServerProviderUsageWindow[];

export function resolveThreadDetailsLimits(
  providerInstanceId: ProviderInstanceId | null,
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  /** Narrows each pooled account's windows before they are averaged. */
  filterPooledWindows?: AccountWindowFilter,
): ThreadDetailsLimits | null {
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!provider) return null;
  const report = collectProviderUsageLimits(provider.instanceId, providers, sources, now, model);
  // Only this instance's data: the report keeps one instance per login, and any other entry may be
  // a different login or workspace, so fall back to the instance's own snapshot.
  const fallbackOwn = provider.usageLimits;
  const fallbackWindows = fallbackOwn
    ? sortUsageWindows(provider.driver, fallbackOwn.windows)
    : undefined;
  const own =
    report?.accounts.find((entry) => entry.instanceId === provider.instanceId)?.limits ??
    (fallbackOwn && fallbackWindows !== fallbackOwn.windows
      ? { ...fallbackOwn, windows: fallbackWindows! }
      : fallbackOwn);
  if (!own) return null;
  const hubs = instanceHubs(provider, sources);
  if (limitsNotice(own) === null || hubs.length === 0) return { kind: "instance", limits: own };
  // An instance sent to a hub reads no limits of its own; its hub pools the accounts it spends.
  return (
    hubPool(provider.driver, model, providers, hubs, now, filterPooledWindows) ?? {
      kind: "instance",
      limits: own,
    }
  );
}

export function resolveThreadHttpQuotas(
  providerInstanceId: ProviderInstanceId | null,
  sources: UsageLimitSourceSnapshots,
) {
  if (providerInstanceId === null) return [];
  return sources.flatMap((source) =>
    source.kind === "http"
      ? (source.quotaAccounts ?? []).flatMap((account) =>
          account.providerInstanceId === providerInstanceId
            ? account.windows.map((window) => ({
                key: JSON.stringify([source.id, account.id, window.id]),
                accountLabel: account.label,
                window,
              }))
            : [],
        )
      : [],
  );
}

export interface ModelUsageReading {
  readonly left: number;
  readonly tone: UsageTone;
}

/**
 * What is left of the tightest allowance each model draws on, by picker row key. A model with no
 * applicable reading has no entry.
 */
export function resolveModelUsageReadings(
  models: ReadonlyArray<{ readonly instanceId: ProviderInstanceId; readonly slug: string }>,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ReadonlyMap<string, ModelUsageReading> {
  const readings = new Map<string, ModelUsageReading>();
  for (const [instanceId, instanceModels] of Map.groupBy(models, (model) => model.instanceId)) {
    const provider = providers.find((entry) => entry.instanceId === instanceId);
    if (!provider) continue;
    const quotas = resolveThreadHttpQuotas(instanceId, sources);
    // Only a hub routes by model, so every other instance reads its limits once for all its models.
    const isRoutedByModel = instanceHubs(provider, sources).length > 0;
    const sharedLimits = isRoutedByModel
      ? null
      : resolveThreadDetailsLimits(instanceId, null, providers, sources, now);
    for (const { slug } of instanceModels) {
      const limits = isRoutedByModel
        ? resolveThreadDetailsLimits(instanceId, slug, providers, sources, now, (driver, windows) =>
            modelUsageWindows({ driver, models: provider.models }, windows, slug, now),
          )
        : sharedLimits;
      const windows =
        limits?.kind === "pool"
          ? limits.windows
          : limits && limitsNotice(limits.limits) === null
            ? modelUsageWindows(provider, limits.limits.windows, slug, now)
            : [];
      const quotaWindows = quotas
        .map(({ window }) => window)
        .filter((window) => isReadableModelWindow(window, slug, now));
      const tightest = tightestLimitReading(windows, quotaWindows, now);
      if (tightest) {
        readings.set(modelPickerModelKey(instanceId, slug), {
          left: tightest.left,
          tone: tightest.tone,
        });
      }
    }
  }
  return readings;
}

function hubPool(
  driver: ServerProvider["driver"],
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  filterWindows: AccountWindowFilter = (_driver, windows) => windows,
): ThreadDetailsLimits | null {
  const routes = hubRoutes(sources, driver, model);
  const withFilteredWindows = <
    T extends { readonly usageLimits?: ServerProviderUsageLimits | undefined },
  >(
    driver: ServerProvider["driver"],
    account: T,
  ): T =>
    account.usageLimits
      ? {
          ...account,
          usageLimits: {
            ...account.usageLimits,
            windows: filterWindows(driver, account.usageLimits.windows),
          },
        }
      : account;
  const routed = sources.map((source) => ({
    ...source,
    accounts: source.accounts
      .filter(routes)
      .map((account) => withFilteredWindows(account.driver, account)),
  }));
  const readable = routed
    .flatMap((source) => source.accounts)
    .filter((account) => limitsNotice(account.usageLimits) === null);
  if (readable.length === 0) return null;
  // A signed-in login joins the pool only as a fresher reading of an account the hub routes to.
  const signedIn = providers
    .filter((provider) =>
      readable.some(
        (account) =>
          account.driver === provider.driver &&
          account.workspaceId === provider.auth.workspaceId &&
          account.email !== undefined &&
          account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
      ),
    )
    .map((provider) => withFilteredWindows(provider.driver, provider));
  const presentations = new Map([
    [
      CARD_ENVIRONMENT,
      {
        entry: { target: { label: "" } },
        serverConfig: { providers: signedIn, usageLimitSources: routed },
      },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  return pools.length > 0 ? { kind: "pool", windows: pools.flatMap(displayLimitWindows) } : null;
}

export function poolSources(window: Pick<LimitPoolWindow, "members">) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { hubs: [...new Set(hubs)], signedIn };
}
