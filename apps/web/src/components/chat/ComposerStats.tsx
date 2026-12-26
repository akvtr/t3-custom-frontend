import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ProviderTurnTokenUsage,
} from "@t3tools/contracts/orchestrationV2";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ActivityIcon, GaugeIcon, ZapIcon } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { USAGE_LIMITS_SHOW_USED } from "../../lib/usageLimitsDisplay";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { responseOutputSpeed, turnOutputSpeed } from "./composerStats.logic";
import { limitReading, openUsageLimits, type ThreadDetailsUsageInput } from "./ThreadDetailsUsage";
import { resolveThreadDetailsLimits, resolveThreadHttpQuotas } from "./ThreadDetailsUsage.logic";

/** Limits shown in the row itself, by their usual length. The tooltip lists every limit. */
const INLINE_LIMIT_LABELS = { session: "5h", weekly: "7d", monthly: "30d" } as const;
const INLINE_LIMIT_KINDS = ["session", "weekly", "monthly"] as const;
const NO_VALUE = "-";
const STAT_CLASS =
  "flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 whitespace-nowrap tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** Dimmed at rest so the value brightens on hover together with the muted text around it. */
const LIMIT_TONE_CLASS = {
  error: "text-error-foreground/75 group-hover/limits-stat:text-error-foreground",
  warning: "text-warning-foreground/75 group-hover/limits-stat:text-warning-foreground",
} as const;

/** Subscription limits, context use and output speed, in the composer's footer. Narrow composers wrap it below the controls. */
export function ComposerStats({
  environmentId,
  cwd,
  threadKey,
  usage,
  tokenUsage,
  turns,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly threadKey: string;
  readonly usage: ThreadDetailsUsageInput;
  readonly tokenUsage: OrchestrationV2ProviderTurnTokenUsage | null;
  readonly turns: ReadonlyArray<OrchestrationV2ProviderTurn>;
}) {
  return (
    <div
      data-slot="composer-stats"
      className="order-last flex shrink-0 basis-full flex-wrap items-center gap-x-1 pt-1 text-xs text-muted-foreground @2xl/composer-surface:order-none @2xl/composer-surface:basis-auto @2xl/composer-surface:pt-0"
    >
      <LimitsStat environmentId={environmentId} cwd={cwd} usage={usage} />
      <ContextStat contextWindow={usage.contextWindow} />
      <SpeedStat key={threadKey} tokenUsage={tokenUsage} turns={turns} />
    </div>
  );
}

function LimitsStat({
  environmentId,
  cwd,
  usage: { providerInstanceId, model, sources },
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly usage: ThreadDetailsUsageInput;
}) {
  const gt = useGT();
  const m = useMessages();
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const notice = resolved?.kind === "instance" ? limitsNotice(resolved.limits, m) : null;
  const limitWindows =
    resolved?.kind === "pool" ? resolved.windows : notice ? [] : (resolved?.limits.windows ?? []);
  const limits = [
    ...limitWindows.map((window) => ({ key: `${window.kind}:${window.id}`, window })),
    ...resolveThreadHttpQuotas(providerInstanceId, sources),
  ].map(({ key, window }) => {
    const { displayed, tone } = limitReading(window, now, USAGE_LIMITS_SHOW_USED);
    return {
      key,
      kind: window.kind,
      label: window.label,
      displayed,
      value: gt`${{ used: displayed }}% used`,
      color: tone === null ? undefined : LIMIT_TONE_CLASS[tone],
    };
  });
  const inlineLimits = INLINE_LIMIT_KINDS.flatMap((kind) => {
    const limit = limits.find((entry) => entry.kind === kind);
    return limit ? [{ ...limit, shortLabel: INLINE_LIMIT_LABELS[kind] }] : [];
  });
  const details =
    limits.length > 0
      ? limits.map(({ key, label, value }) => ({ key, text: `${label}: ${value}` }))
      : [{ key: "notice", text: notice ?? gt`Unavailable` }];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            aria-label={[gt`Usage limits`, ...details.map(({ text }) => text)].join(". ")}
            className={cn("group/limits-stat", STAT_CLASS)}
          />
        }
      >
        <GaugeIcon aria-hidden className="size-3.5 shrink-0" />
        {inlineLimits.length === 0 ? NO_VALUE : null}
        {inlineLimits.map(({ key, shortLabel, displayed, color }, index) => (
          <Fragment key={key}>
            {index > 0 ? <span>/</span> : null}
            <span>
              {shortLabel} <span className={color}>{displayed}%</span>
            </span>
          </Fragment>
        ))}
      </TooltipTrigger>
      <StatTooltip title={gt`Usage limits`}>
        {details.map(({ key, text }) => (
          <span key={key}>{text}</span>
        ))}
      </StatTooltip>
    </Tooltip>
  );
}

function ContextStat({
  contextWindow,
}: {
  readonly contextWindow: ThreadDetailsUsageInput["contextWindow"];
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const used =
    contextWindow?.usedPercentage == null ? null : Math.round(contextWindow.usedPercentage);
  const maxTokens = contextWindow?.maxTokens ?? null;
  const usedTokens = contextWindow
    ? formatContextWindowTokens(contextWindow.usedTokens, locale)
    : NO_VALUE;
  const value =
    maxTokens === null
      ? usedTokens
      : `${usedTokens} / ${formatContextWindowTokens(maxTokens, locale)}`;
  const detail = used === null ? gt`Unavailable` : gt`${{ used }}% used`;
  return (
    <Stat
      icon={<ActivityIcon aria-hidden className="size-3.5 shrink-0" />}
      title={gt`Context window`}
      details={[detail]}
      value={used === null ? value : `${value} (${used}%)`}
    />
  );
}

function SpeedStat({
  tokenUsage,
  turns,
}: {
  readonly tokenUsage: OrchestrationV2ProviderTurnTokenUsage | null;
  readonly turns: ReadonlyArray<OrchestrationV2ProviderTurn>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const measured = responseOutputSpeed(tokenUsage);
  // A new response clears the usage it replaces, so the last speed stays until the next one ends.
  const [lastMeasured, setLastMeasured] = useState(measured);
  if (measured !== null && measured.tokensPerSecond !== lastMeasured?.tokensPerSecond) {
    setLastMeasured(measured);
  }
  const speed = measured ?? lastMeasured ?? turnOutputSpeed(turns);
  const rate =
    speed === null
      ? NO_VALUE
      : speed.tokensPerSecond.toLocaleString(locale, { maximumFractionDigits: 1 });
  return (
    <Stat
      icon={<ZapIcon aria-hidden className="size-3.5 shrink-0" />}
      title={gt`Output speed`}
      details={[
        speed === null
          ? gt`Shown after the first response`
          : speed.basis === "response"
            ? gt`Latest model response, tool time excluded`
            : gt`Average of the last turn, tool time included`,
      ]}
      value={gt`${{ rate }} tok/s`}
    />
  );
}

function Stat({
  icon,
  title,
  details,
  value,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly details: readonly string[];
  readonly value: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // Without a role, NVDA browse mode ignores the label and reads the visible text.
          <div
            role="img"
            tabIndex={0}
            aria-label={[`${title}: ${value}`, ...details].join(". ")}
            className={STAT_CLASS}
          />
        }
      >
        {icon}
        {value}
      </TooltipTrigger>
      <StatTooltip title={title}>
        {details.map((detail) => (
          <span key={detail}>{detail}</span>
        ))}
      </StatTooltip>
    </Tooltip>
  );
}

function StatTooltip({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <TooltipPopup side="top" describesTrigger={false}>
      <div className="flex flex-col gap-0.5 text-muted-foreground">
        <span className="text-foreground">{title}</span>
        {children}
      </div>
    </TooltipPopup>
  );
}
