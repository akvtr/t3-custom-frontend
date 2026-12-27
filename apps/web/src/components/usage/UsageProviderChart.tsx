import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import type { DailyTotals, HourlyTotals } from "@t3tools/shared/usageMerge";
import {
  formatDayShort,
  formatHourShort,
  formatPercent,
  formatTokens,
  formatUsd,
} from "@t3tools/shared/usageFormat";
import { formatRelativeHourShort } from "@t3tools/shared/usageFormatCopy";
import { cn } from "~/lib/utils";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { observeResize } from "~/lib/observeResize";
import {
  BAR_PLOT_TOP,
  BAR_VIEW_HEIGHT,
  PLOT_TOP,
  SHARE_TICKS,
  SHARE_VIEW_HEIGHT,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  buildAmountChart,
  buildPeriodColumns,
  buildShareChart,
  shareToY,
  valueToY,
  type DayColumn,
  type UsageChartMetric,
  type UsageChartMode,
} from "./usageProviderChart.logic";

export type { DayColumn, UsageChartMetric, UsageChartMode } from "./usageProviderChart.logic";

const NONE_LOADING: ReadonlySet<UsageProviderKind> = new Set();

interface UsageProviderChartProps {
  readonly providers: readonly UsageProviderKind[];
  readonly loadingProviders?: ReadonlySet<UsageProviderKind>;
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly hours: readonly string[];
  readonly hourly: readonly HourlyTotals[];
  readonly metric: UsageChartMetric;
  readonly mode?: UsageChartMode;
  readonly referenceTime: string | undefined;
  readonly resolution: "day" | "hour";
  readonly timeZone: string;
  readonly hour12: boolean;
}

function UsageChartTooltip({
  tooltipRef,
  label,
  column,
  providers,
  loadingProviders,
  format,
  showShare,
}: {
  readonly tooltipRef: React.Ref<HTMLDivElement>;
  readonly label: string;
  readonly column: DayColumn | undefined;
  readonly providers: readonly UsageProviderKind[];
  readonly loadingProviders: ReadonlySet<UsageProviderKind>;
  readonly format: (value: number) => string;
  readonly showShare: boolean;
}) {
  const locale = useLocale();
  const partial = providers.some((provider) => loadingProviders.has(provider));
  const total = column?.total ?? 0;
  return (
    <div
      ref={tooltipRef}
      className={cn(
        "surface-glass pointer-events-none absolute z-10 max-w-full rounded-xl border border-border/50 px-2.5 py-2 text-xs shadow-lg",
        showShare ? "min-w-44" : "min-w-36",
      )}
      style={{
        left: "var(--usage-tooltip-left, 0px)",
        top: "var(--usage-tooltip-top, 0px)",
      }}
    >
      <div className="mb-1 text-muted-foreground">{label}</div>
      {providers.map((provider) => {
        const { label: providerLabel, driverKind } = PROVIDER_PRESENTATION[provider];
        const value = column?.bands.find((band) => band.provider === provider)?.value ?? 0;
        const share = total > 0 ? value / total : 0;
        return (
          <div key={provider} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <ProviderInstanceIcon
                driverKind={driverKind}
                displayName={providerLabel}
                iconClassName="size-3"
              />
              {providerLabel}
            </span>
            <span className="flex items-center gap-2 tabular-nums">
              {showShare ? (
                <span
                  className={cn(
                    loadingProviders.has(provider) ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {formatPercent(share, undefined, locale)}
                </span>
              ) : null}
              <span
                className={cn(
                  showShare && "min-w-12 text-right",
                  showShare || loadingProviders.has(provider)
                    ? "text-muted-foreground"
                    : "text-foreground",
                )}
              >
                {format(value)}
              </span>
            </span>
          </div>
        );
      })}
      <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-1">
        <span className="text-muted-foreground">
          <T>Total</T>
        </span>
        <span className={cn("tabular-nums", partial ? "text-muted-foreground" : "text-foreground")}>
          {format(total)}
        </span>
      </div>
    </div>
  );
}

function usePlotHover(periodsLength: number, mode: UsageChartMode) {
  // The pointer's x as a fraction of the plot, so a period change re-derives the hovered bucket.
  const [hoverFraction, setHoverFraction] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverPositionRef = useRef<{ x: number; y: number } | null>(null);
  const hoverIndex =
    hoverFraction === null || periodsLength === 0
      ? null
      : mode === "share"
        ? Math.min(periodsLength - 1, Math.max(0, Math.floor(hoverFraction * periodsLength)))
        : Math.min(periodsLength - 1, Math.round(hoverFraction * (periodsLength - 1)));

  const positionTooltip = () => {
    const plot = plotRef.current;
    const tooltip = tooltipRef.current;
    const hoverPosition = hoverPositionRef.current;
    if (plot === null || tooltip === null || hoverPosition === null) return;

    const gap = 12;
    const tooltipWidth = tooltip.offsetWidth;
    const tooltipHeight = tooltip.offsetHeight;
    const plotWidth = plot.clientWidth;
    const plotHeight = plot.clientHeight;
    const preferredLeft =
      hoverPosition.x + gap + tooltipWidth <= plotWidth
        ? hoverPosition.x + gap
        : hoverPosition.x - gap - tooltipWidth;
    const preferredTop =
      hoverPosition.y + gap + tooltipHeight <= plotHeight
        ? hoverPosition.y + gap
        : hoverPosition.y - gap - tooltipHeight;
    const left = Math.min(Math.max(0, preferredLeft), Math.max(0, plotWidth - tooltipWidth));
    const top = Math.min(Math.max(0, preferredTop), Math.max(0, plotHeight - tooltipHeight));
    plot.style.setProperty("--usage-tooltip-left", `${left}px`);
    plot.style.setProperty("--usage-tooltip-top", `${top}px`);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- positions the hover tooltip through plot CSS variables before paint and on ResizeObserver
  useLayoutEffect(() => {
    if (hoverIndex === null) return;
    positionTooltip();

    const plot = plotRef.current;
    const tooltip = tooltipRef.current;
    if (plot === null || tooltip === null) return;

    return observeResize([plot, tooltip], positionTooltip);
  }, [hoverIndex, positionTooltip]);

  const handleMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const plot = plotRef.current;
    if (plot === null || periodsLength === 0) return;
    const bounds = plot.getBoundingClientRect();
    if (bounds.width === 0) return;
    const localX = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left));
    const localY = Math.min(bounds.height, Math.max(0, event.clientY - bounds.top));
    hoverPositionRef.current = { x: localX, y: localY };
    positionTooltip();
    setHoverFraction(localX / bounds.width);
  };

  const handleLeave = () => {
    hoverPositionRef.current = null;
    setHoverFraction(null);
  };

  return { plotRef, tooltipRef, hoverIndex, handleMove, handleLeave };
}

function UsageChartPlot({
  periods,
  columns,
  stepX,
  providers,
  loadingProviders,
  format,
  formatTooltipPeriod,
  children,
}: {
  readonly periods: readonly string[];
  readonly columns: readonly DayColumn[];
  readonly stepX: number;
  readonly providers: readonly UsageProviderKind[];
  readonly loadingProviders: ReadonlySet<UsageProviderKind>;
  readonly format: (value: number) => string;
  readonly formatTooltipPeriod: (period: string) => string;
  readonly children: React.ReactNode;
}) {
  const { plotRef, tooltipRef, hoverIndex, handleMove, handleLeave } = usePlotHover(
    periods.length,
    "amount",
  );
  const hoveredPeriod = hoverIndex === null ? undefined : periods[hoverIndex];

  return (
    <div
      ref={plotRef}
      className="relative h-56 flex-1"
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
    >
      <svg
        className="h-full w-full"
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden
      >
        {children}
        {hoverIndex === null ? null : (
          <line
            x1={hoverIndex * stepX}
            x2={hoverIndex * stepX}
            y1={PLOT_TOP}
            y2={VIEW_HEIGHT}
            stroke="currentColor"
            strokeWidth={1}
            className="text-muted-foreground"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {hoverIndex === null || hoveredPeriod === undefined ? null : (
        <UsageChartTooltip
          tooltipRef={tooltipRef}
          label={formatTooltipPeriod(hoveredPeriod)}
          column={columns[hoverIndex]}
          providers={providers}
          loadingProviders={loadingProviders}
          format={format}
          showShare={false}
        />
      )}
    </div>
  );
}

function UsageShareChartView({
  periods,
  columns,
  metric,
  providers,
  loadingProviders,
  format,
  formatTooltipPeriod,
}: {
  readonly periods: readonly string[];
  readonly columns: readonly DayColumn[];
  readonly metric: UsageChartMetric;
  readonly providers: readonly UsageProviderKind[];
  readonly loadingProviders: ReadonlySet<UsageProviderKind>;
  readonly format: (value: number) => string;
  readonly formatTooltipPeriod: (period: string) => string;
}) {
  const locale = useLocale();
  const gradientPrefix = useId().replace(/:/g, "");
  const { barScale, slotWidth, bands } = buildShareChart(
    periods,
    columns,
    metric,
    providers,
    loadingProviders,
  );
  const { plotRef, tooltipRef, hoverIndex, handleMove, handleLeave } = usePlotHover(
    periods.length,
    "share",
  );
  const hoveredPeriod = hoverIndex === null ? undefined : periods[hoverIndex];
  const anyLoading = providers.some((provider) => loadingProviders.has(provider));
  const seriesClassName = (loading: boolean) =>
    cn("transition-opacity", loading && "opacity-40 delay-150");
  const barToY = (value: number) => valueToY(value, barScale.max, BAR_VIEW_HEIGHT, BAR_PLOT_TOP);
  const barPaddingClass =
    periods.length <= 10 ? "px-1.5" : periods.length <= 35 ? "px-0.5" : "px-px";
  const tooltipProviders = bands.map((band) => band.provider);

  return (
    <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] grid-rows-[12rem_auto_5rem] gap-x-2">
      <div aria-hidden className="relative col-start-1 row-start-1">
        {SHARE_TICKS.map((tick) => (
          <span
            key={tick}
            className="absolute right-0 -translate-y-1/2 text-3xs text-muted-foreground tabular-nums"
            style={{ top: `${(shareToY(tick) / SHARE_VIEW_HEIGHT) * 100}%` }}
          >
            {formatPercent(tick, 0, locale)}
          </span>
        ))}
      </div>

      <div aria-hidden className="relative col-start-1 row-start-3">
        {barScale.labeled
          ? barScale.ticks.map((tick) => (
              <span
                key={tick}
                className="absolute right-0 -translate-y-1/2 text-3xs text-muted-foreground tabular-nums"
                style={{ top: `${(barToY(tick) / BAR_VIEW_HEIGHT) * 100}%` }}
              >
                {tick === 0 ? "0" : format(tick)}
              </span>
            ))
          : null}
      </div>

      <div
        ref={plotRef}
        className="relative col-start-2 row-span-3 grid grid-rows-subgrid"
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
      >
        <div className="relative row-start-1">
          <svg
            className="h-full w-full"
            viewBox={`0 0 ${VIEW_WIDTH} ${SHARE_VIEW_HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden
          >
            <defs>
              {bands.map(({ provider }) => (
                <linearGradient
                  key={provider}
                  id={`${gradientPrefix}-${provider}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop
                    offset="0%"
                    stopColor={PROVIDER_PRESENTATION[provider].color}
                    stopOpacity={0.58}
                  />
                  <stop
                    offset="100%"
                    stopColor={PROVIDER_PRESENTATION[provider].color}
                    stopOpacity={0.32}
                  />
                </linearGradient>
              ))}
            </defs>

            {SHARE_TICKS.map((tick) => {
              const y = shareToY(tick);
              return (
                <line
                  key={tick}
                  x1={0}
                  x2={VIEW_WIDTH}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth={1}
                  className="text-border"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {bands.map(({ provider, loading, area }) =>
              area === "" ? null : (
                <path
                  key={provider}
                  d={area}
                  className={seriesClassName(loading)}
                  fill={`url(#${gradientPrefix}-${provider})`}
                />
              ),
            )}
            {bands.map(({ provider, loading, line }) =>
              line === "" ? null : (
                <path
                  key={provider}
                  d={line}
                  className={seriesClassName(loading)}
                  fill="none"
                  stroke={PROVIDER_PRESENTATION[provider].color}
                  strokeWidth={1.75}
                  strokeOpacity={0.9}
                  vectorEffect="non-scaling-stroke"
                />
              ),
            )}
            {hoverIndex === null ? null : (
              <line
                x1={(hoverIndex + 0.5) * slotWidth}
                x2={(hoverIndex + 0.5) * slotWidth}
                y1={PLOT_TOP}
                y2={SHARE_VIEW_HEIGHT}
                stroke="currentColor"
                strokeWidth={1}
                className="text-foreground/75"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        </div>

        <div
          aria-hidden
          className="row-start-2 flex items-end pt-2.5 pb-1 text-3xs text-muted-foreground"
        >
          <T>Total</T>
        </div>

        <div className="relative row-start-3">
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox={`0 0 ${VIEW_WIDTH} ${BAR_VIEW_HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden
          >
            {barScale.ticks.map((tick) => {
              const y = barToY(tick);
              return (
                <line
                  key={tick}
                  x1={0}
                  x2={VIEW_WIDTH}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth={1}
                  className="text-border"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>

          <div
            aria-hidden
            className={cn(
              "absolute inset-x-0 bottom-0 flex items-end",
              seriesClassName(anyLoading),
            )}
            style={{ top: `${(BAR_PLOT_TOP / BAR_VIEW_HEIGHT) * 100}%` }}
          >
            {columns.map((column, index) => {
              const heightPercent =
                column.total <= 0 || barScale.max <= 0 ? 0 : (column.total / barScale.max) * 100;
              const isHovered = hoverIndex === index;
              return (
                <div
                  key={periods[index]}
                  className={cn("flex h-full min-w-0 flex-1 items-end", barPaddingClass)}
                >
                  {column.total > 0 ? (
                    <div
                      className={cn(
                        "w-full min-h-0.5 rounded-t-xs transition-colors",
                        isHovered
                          ? "bg-foreground/75"
                          : hoverIndex !== null
                            ? "bg-muted-foreground/25"
                            : "bg-muted-foreground/45",
                      )}
                      style={{ height: `${heightPercent}%` }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {hoverIndex === null || hoveredPeriod === undefined ? null : (
          <UsageChartTooltip
            tooltipRef={tooltipRef}
            label={formatTooltipPeriod(hoveredPeriod)}
            column={columns[hoverIndex]}
            providers={tooltipProviders}
            loadingProviders={loadingProviders}
            format={format}
            showShare
          />
        )}
      </div>
    </div>
  );
}

export function UsageProviderChart({
  providers,
  loadingProviders = NONE_LOADING,
  days,
  daily,
  hours,
  hourly,
  metric,
  mode = "amount",
  referenceTime,
  resolution,
  timeZone,
  hour12,
}: UsageProviderChartProps) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const periods = resolution === "hour" ? hours : days;
  const totals: readonly (DailyTotals | HourlyTotals)[] = resolution === "hour" ? hourly : daily;
  const byPeriod = new Map(
    totals.map((entry) => ["hourStart" in entry ? entry.hourStart : entry.day, entry]),
  );
  const columns = buildPeriodColumns(periods, byPeriod, metric);
  const amountChart =
    mode === "amount"
      ? buildAmountChart(periods, columns, metric, providers, loadingProviders)
      : null;

  const seriesClassName = (loading: boolean) =>
    cn("transition-opacity", loading && "opacity-40 delay-150");
  const format = (value: number) =>
    metric === "tokens" ? formatTokens(value, locale) : formatUsd(value, locale);
  const formatPeriod = (period: string) =>
    resolution === "hour"
      ? formatHourShort(period, timeZone, hour12, locale)
      : formatDayShort(period, locale);
  const formatTooltipPeriod = (period: string) =>
    resolution === "hour" && referenceTime !== undefined
      ? formatRelativeHourShort(period, referenceTime, timeZone, hour12, m, locale)
      : formatPeriod(period);

  return (
    <div className="flex flex-col gap-1">
      {amountChart === null ? (
        <UsageShareChartView
          periods={periods}
          columns={columns}
          metric={metric}
          providers={providers}
          loadingProviders={loadingProviders}
          format={format}
          formatTooltipPeriod={formatTooltipPeriod}
        />
      ) : (
        <div className="flex gap-2">
          <div aria-hidden className="relative h-56 w-14 shrink-0">
            {amountChart.scale.labeled
              ? amountChart.scale.ticks.map((tick) => (
                  <span
                    key={tick}
                    className="absolute right-0 -translate-y-1/2 text-3xs text-muted-foreground tabular-nums"
                    style={{
                      top: `${(valueToY(tick, amountChart.scale.max) / VIEW_HEIGHT) * 100}%`,
                    }}
                  >
                    {tick === 0 ? "0" : format(tick)}
                  </span>
                ))
              : null}
          </div>

          <UsageChartPlot
            periods={periods}
            columns={columns}
            stepX={amountChart.stepX}
            providers={providers}
            loadingProviders={loadingProviders}
            format={format}
            formatTooltipPeriod={formatTooltipPeriod}
          >
            {amountChart.scale.ticks.map((tick) => {
              const y = valueToY(tick, amountChart.scale.max);
              return (
                <line
                  key={tick}
                  x1={0}
                  x2={VIEW_WIDTH}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth={1}
                  className="text-border"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {amountChart.paths.map(({ provider, loading, area }) => (
              <path
                key={provider}
                d={area}
                className={seriesClassName(loading)}
                fill={PROVIDER_PRESENTATION[provider].color}
                fillOpacity={0.12}
              />
            ))}
            {amountChart.paths.map(({ provider, loading, line }) => (
              <path
                key={provider}
                d={line}
                className={seriesClassName(loading)}
                fill="none"
                stroke={PROVIDER_PRESENTATION[provider].color}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </UsageChartPlot>
        </div>
      )}

      <div
        aria-hidden
        className="flex justify-between pl-16 text-3xs text-muted-foreground uppercase"
      >
        <span>{periods[0] === undefined ? "" : formatPeriod(periods[0])}</span>
        <span>
          {periods[Math.floor(periods.length / 2)] === undefined
            ? ""
            : formatPeriod(periods[Math.floor(periods.length / 2)] ?? "")}
        </span>
        <span>
          {periods[periods.length - 1] === undefined
            ? ""
            : formatPeriod(periods[periods.length - 1] ?? "")}
        </span>
      </div>

      {/* The plot and its axes are hover-only; this carries the same figures for screen readers.
          sr-only sits on a wrapper: Firefox does not clip a table's caption by the table's own box. */}
      <div className="sr-only">
        <table>
          <caption>
            {mode === "share"
              ? resolution === "hour"
                ? metric === "tokens"
                  ? gt`Hourly processed tokens share by provider`
                  : gt`Hourly cost share by provider`
                : metric === "tokens"
                  ? gt`Daily processed tokens share by provider`
                  : gt`Daily cost share by provider`
              : resolution === "hour"
                ? metric === "tokens"
                  ? gt`Hourly processed tokens by provider`
                  : gt`Hourly cost by provider`
                : metric === "tokens"
                  ? gt`Daily processed tokens by provider`
                  : gt`Daily cost by provider`}
          </caption>
          <thead>
            <tr>
              <th scope="col">{resolution === "hour" ? gt`Hour` : gt`Day`}</th>
              {providers.map((provider) => (
                <th key={provider} scope="col">
                  {PROVIDER_PRESENTATION[provider].label}
                </th>
              ))}
              {providers.length > 1 || mode === "share" ? (
                <th scope="col">
                  <T>Total</T>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {periods.map((period, index) => {
              const column = columns[index];
              const total = column?.total ?? 0;
              return (
                <tr key={period}>
                  <th scope="row">{formatTooltipPeriod(period)}</th>
                  {providers.map((provider) => {
                    const value =
                      column?.bands.find((band) => band.provider === provider)?.value ?? 0;
                    return (
                      <td key={provider}>
                        {mode === "share"
                          ? `${formatPercent(total > 0 ? value / total : 0, undefined, locale)} (${format(value)})`
                          : format(value)}
                      </td>
                    );
                  })}
                  {providers.length > 1 || mode === "share" ? <td>{format(total)}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
