import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { DailyTotals, HourlyTotals } from "@t3tools/shared/usageMerge";

import { PROVIDER_ORDER } from "./usageProviders";

export const VIEW_WIDTH = 960;
export const VIEW_HEIGHT = 260;
export const SHARE_VIEW_HEIGHT = 220;
export const BAR_VIEW_HEIGHT = 80;
export const TICK_COUNT = 4;
export const BAR_TICK_COUNT = 2;
export const PLOT_TOP = 8;
export const BAR_PLOT_TOP = 6;
export const SHARE_TICKS = [0, 0.25, 0.5, 0.75, 1] as const;

export type UsageChartMetric = "tokens" | "cost";
export type UsageChartMode = "amount" | "share";

export interface DayColumn {
  readonly bands: readonly {
    readonly provider: UsageProviderKind;
    readonly value: number;
  }[];
  readonly total: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface CurveSegment {
  readonly from: Point;
  readonly c1: Point;
  readonly c2: Point;
  readonly to: Point;
}

export interface ChartScale {
  readonly max: number;
  readonly ticks: readonly number[];
  readonly labeled: boolean;
}

export interface ShareBandPath {
  readonly provider: UsageProviderKind;
  readonly loading: boolean;
  readonly total: number;
  readonly area: string;
  readonly line: string;
}

function valueFor(
  totals: DailyTotals | HourlyTotals | undefined,
  provider: UsageProviderKind,
  metric: UsageChartMetric,
): number {
  const entry = totals?.byProvider.get(provider);
  if (entry === undefined) return 0;
  return metric === "tokens" ? entry.totalTokens : entry.costUsd;
}

export function buildPeriodColumns(
  periods: readonly string[],
  byPeriod: ReadonlyMap<string, DailyTotals | HourlyTotals>,
  metric: UsageChartMetric,
): readonly DayColumn[] {
  return periods.map((period) => {
    const entry = byPeriod.get(period);
    const bands = PROVIDER_ORDER.map((provider) => ({
      provider,
      value: valueFor(entry, provider, metric),
    }));
    return { bands, total: bands.reduce((sum, band) => sum + band.value, 0) };
  });
}

function monotoneTangents(points: readonly Point[]): readonly number[] {
  const count = points.length;
  if (count < 2) return [0];

  const slopes: number[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const dx = (points[index + 1]?.x ?? 0) - (points[index]?.x ?? 0);
    const dy = (points[index + 1]?.y ?? 0) - (points[index]?.y ?? 0);
    slopes.push(dx === 0 ? 0 : dy / dx);
  }

  const tangents: number[] = Array.from({ length: count }, () => 0);
  tangents[0] = slopes[0] ?? 0;
  tangents[count - 1] = slopes[count - 2] ?? 0;
  for (let index = 1; index < count - 1; index += 1) {
    const previous = slopes[index - 1] ?? 0;
    const next = slopes[index] ?? 0;
    tangents[index] = previous * next <= 0 ? 0 : (previous + next) / 2;
  }

  for (let index = 0; index < count - 1; index += 1) {
    const slope = slopes[index] ?? 0;
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const a = (tangents[index] ?? 0) / slope;
    const b = (tangents[index + 1] ?? 0) / slope;
    const magnitude = a * a + b * b;
    if (magnitude > 9) {
      const scale = 3 / Math.sqrt(magnitude);
      tangents[index] = scale * a * slope;
      tangents[index + 1] = scale * b * slope;
    }
  }

  return tangents;
}

export function smoothCurve(points: readonly Point[]): readonly CurveSegment[] {
  if (points.length < 2) return [];
  const tangents = monotoneTangents(points);
  const segments: CurveSegment[] = [];

  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    if (from === undefined || to === undefined) continue;
    const dx = to.x - from.x;
    segments.push({
      from,
      c1: { x: from.x + dx / 3, y: from.y + ((tangents[index] ?? 0) * dx) / 3 },
      c2: { x: to.x - dx / 3, y: to.y - ((tangents[index + 1] ?? 0) * dx) / 3 },
      to,
    });
  }
  return segments;
}

export function curvePath(segments: readonly CurveSegment[]): string {
  const first = segments[0];
  if (first === undefined) return "";
  let path = `M${first.from.x.toFixed(2)},${first.from.y.toFixed(2)}`;
  for (const segment of segments) {
    path += ` C${segment.c1.x.toFixed(2)},${segment.c1.y.toFixed(2)} ${segment.c2.x.toFixed(2)},${segment.c2.y.toFixed(2)} ${segment.to.x.toFixed(2)},${segment.to.y.toFixed(2)}`;
  }
  return path;
}

function areaPath(line: string) {
  return line === "" ? "" : `${line} L${VIEW_WIDTH},${VIEW_HEIGHT} L0,${VIEW_HEIGHT} Z`;
}

export function niceScale(
  peak: number,
  count: number,
  minStep: number,
): { max: number; ticks: readonly number[] } {
  if (peak <= 0) return { max: 0, ticks: [0] };

  const rawStep = peak / count;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = Math.max(
    (normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1) * magnitude,
    minStep,
  );

  const max = Math.ceil(peak / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= max + step * 1e-6; value += step) ticks.push(value);
  return { max, ticks };
}

const PLACEHOLDER_TICKS = Array.from({ length: TICK_COUNT + 1 }, (_, index) => index);
const BAR_PLACEHOLDER_TICKS = Array.from({ length: BAR_TICK_COUNT + 1 }, (_, index) => index);

function chartScale(
  columns: readonly DayColumn[],
  loadingProviders: ReadonlySet<UsageProviderKind>,
  minStep: number,
): ChartScale {
  // Layered series each start at zero; summing peaks would waste plot height.
  const peak = columns.reduce(
    (max, column) => column.bands.reduce((inner, band) => Math.max(inner, band.value), max),
    0,
  );
  return peak === 0 && loadingProviders.size > 0
    ? { max: TICK_COUNT, ticks: PLACEHOLDER_TICKS, labeled: false }
    : { ...niceScale(peak, TICK_COUNT, minStep), labeled: true };
}

export function totalBarScale(
  columns: readonly DayColumn[],
  loadingProviders: ReadonlySet<UsageProviderKind>,
  minStep: number,
): ChartScale {
  const peak = columns.reduce((max, column) => Math.max(max, column.total), 0);
  return peak === 0 && loadingProviders.size > 0
    ? { max: BAR_TICK_COUNT, ticks: BAR_PLACEHOLDER_TICKS, labeled: false }
    : { ...niceScale(peak, BAR_TICK_COUNT, minStep), labeled: true };
}

export function valueToY(
  value: number,
  max: number,
  height = VIEW_HEIGHT,
  plotTop = PLOT_TOP,
): number {
  return max === 0 ? height : height - (value / max) * (height - plotTop);
}

export function shareToY(ratio: number): number {
  return SHARE_VIEW_HEIGHT - ratio * (SHARE_VIEW_HEIGHT - PLOT_TOP);
}

export function buildAmountChart(
  periods: readonly string[],
  columns: readonly DayColumn[],
  metric: UsageChartMetric,
  providers: readonly UsageProviderKind[],
  loadingProviders: ReadonlySet<UsageProviderKind>,
) {
  // Labels show whole tokens or whole cents, so finer steps would repeat a label.
  const scale = chartScale(columns, loadingProviders, metric === "tokens" ? 1 : 0.01);
  const stepX = periods.length < 2 ? 0 : VIEW_WIDTH / (periods.length - 1);
  const paths = providers.map((provider) => {
    const slot = PROVIDER_ORDER.indexOf(provider);
    const line = curvePath(
      smoothCurve(
        columns.map((column, periodIndex) => ({
          x: periodIndex * stepX,
          y: valueToY(column.bands[slot]?.value ?? 0, scale.max),
        })),
      ),
    );
    return {
      provider,
      loading: loadingProviders.has(provider),
      total: columns.reduce((sum, column) => sum + (column.bands[slot]?.value ?? 0), 0),
      line,
      area: areaPath(line),
    };
  });

  return { scale, stepX, paths: paths.toSorted((a, b) => b.total - a.total) };
}

function bandAreaPath(
  upper: readonly CurveSegment[],
  lower: readonly CurveSegment[] | undefined,
): string {
  const upperFirst = upper[0];
  const upperLast = upper.at(-1);
  if (upperFirst === undefined || upperLast === undefined) return "";
  let path = curvePath(upper);
  if (lower === undefined) {
    return `${path} L${upperLast.to.x.toFixed(2)},${SHARE_VIEW_HEIGHT.toFixed(2)} L${upperFirst.from.x.toFixed(2)},${SHARE_VIEW_HEIGHT.toFixed(2)} Z`;
  }
  const lowerLast = lower.at(-1);
  if (lowerLast === undefined) return "";
  path += ` L${lowerLast.to.x.toFixed(2)},${lowerLast.to.y.toFixed(2)}`;
  for (let index = lower.length - 1; index >= 0; index -= 1) {
    const segment = lower[index]!;
    path += ` C${segment.c2.x.toFixed(2)},${segment.c2.y.toFixed(2)} ${segment.c1.x.toFixed(2)},${segment.c1.y.toFixed(2)} ${segment.from.x.toFixed(2)},${segment.from.y.toFixed(2)}`;
  }
  return `${path} Z`;
}

function activeStrokePath(
  segments: readonly CurveSegment[],
  sampleBuckets: readonly number[],
  shareForBucket: (bucketIndex: number) => number,
): string {
  const parts: string[] = [];
  let penDown = false;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    const leftBucket = sampleBuckets[index]!;
    const rightBucket = sampleBuckets[index + 1]!;
    const active = shareForBucket(leftBucket) > 0 || shareForBucket(rightBucket) > 0;
    if (!active) {
      penDown = false;
      continue;
    }
    if (!penDown) {
      parts.push(`M${segment.from.x.toFixed(2)},${segment.from.y.toFixed(2)}`);
      penDown = true;
    }
    parts.push(
      `C${segment.c1.x.toFixed(2)},${segment.c1.y.toFixed(2)} ${segment.c2.x.toFixed(2)},${segment.c2.y.toFixed(2)} ${segment.to.x.toFixed(2)},${segment.to.y.toFixed(2)}`,
    );
  }
  return parts.join(" ");
}

/**
 * Clamp stacked cumulative Bezier control points from top down so adjacent monotone splines
 * share an exact boundary and never cross even where a band pinches to zero.
 */
function clampStackedCurves(curves: CurveSegment[][]): void {
  for (let bandIndex = curves.length - 2; bandIndex >= 0; bandIndex -= 1) {
    const current = curves[bandIndex]!;
    const above = curves[bandIndex + 1]!;
    for (let segIndex = 0; segIndex < current.length; segIndex += 1) {
      const seg = current[segIndex]!;
      const upper = above[segIndex]!;
      if (seg.c1.y < upper.c1.y || seg.c2.y < upper.c2.y) {
        current[segIndex] = {
          ...seg,
          c1: { x: seg.c1.x, y: Math.max(seg.c1.y, upper.c1.y) },
          c2: { x: seg.c2.x, y: Math.max(seg.c2.y, upper.c2.y) },
        };
      }
    }
  }
}

export function buildShareChart(
  periods: readonly string[],
  columns: readonly DayColumn[],
  metric: UsageChartMetric,
  providers: readonly UsageProviderKind[],
  loadingProviders: ReadonlySet<UsageProviderKind>,
) {
  const barScale = totalBarScale(columns, loadingProviders, metric === "tokens" ? 1 : 0.01);
  const slotWidth = periods.length === 0 ? 0 : VIEW_WIDTH / periods.length;

  const providerTotals = providers.map((provider) => {
    const slot = PROVIDER_ORDER.indexOf(provider);
    return {
      provider,
      slot,
      total: columns.reduce((sum, column) => sum + (column.bands[slot]?.value ?? 0), 0),
    };
  });
  const stacked = providerTotals.toSorted((a, b) => b.total - a.total || a.slot - b.slot);

  const bucketTotals = columns.map((column) =>
    stacked.reduce((sum, entry) => sum + (column.bands[entry.slot]?.value ?? 0), 0),
  );
  const sharesByBand = stacked.map((entry) =>
    columns.map((column, index) => {
      const total = bucketTotals[index] ?? 0;
      return total > 0 ? (column.bands[entry.slot]?.value ?? 0) / total : 0;
    }),
  );

  // Split at zero-activity periods so each contiguous active run fills 100% cleanly without
  // dropping into false partial shares across empty days or overnight gaps.
  const runs: { start: number; end: number }[] = [];
  let runStart: number | null = null;
  for (let index = 0; index < columns.length; index += 1) {
    const active = (bucketTotals[index] ?? 0) > 0;
    if (active && runStart === null) {
      runStart = index;
    } else if (!active && runStart !== null) {
      runs.push({ start: runStart, end: index - 1 });
      runStart = null;
    }
  }
  if (runStart !== null) runs.push({ start: runStart, end: columns.length - 1 });

  const areasByBand = stacked.map(() => [] as string[]);
  const linesByBand = stacked.map(() => [] as string[]);

  for (const run of runs) {
    const sampleXs: number[] = [run.start * slotWidth];
    const sampleBuckets: number[] = [run.start];
    for (let index = run.start; index <= run.end; index += 1) {
      sampleXs.push((index + 0.5) * slotWidth);
      sampleBuckets.push(index);
    }
    sampleXs.push((run.end + 1) * slotWidth);
    sampleBuckets.push(run.end);

    const cumulative = Array.from({ length: sampleBuckets.length }, () => 0);
    const curves: CurveSegment[][] = stacked.map((_, bandIndex) => {
      const bandShares = sharesByBand[bandIndex]!;
      const isTop = bandIndex === stacked.length - 1;
      const points: Point[] = sampleBuckets.map((bucketIndex, sampleIndex) => {
        const next = isTop ? 1 : Math.min(1, cumulative[sampleIndex]! + bandShares[bucketIndex]!);
        cumulative[sampleIndex] = next;
        return { x: sampleXs[sampleIndex]!, y: shareToY(next) };
      });
      return [...smoothCurve(points)];
    });

    clampStackedCurves(curves);

    for (let bandIndex = 0; bandIndex < stacked.length; bandIndex += 1) {
      const bandShares = sharesByBand[bandIndex]!;
      let hasRunShare = false;
      for (let bucketIndex = run.start; bucketIndex <= run.end; bucketIndex += 1) {
        if ((bandShares[bucketIndex] ?? 0) > 0) {
          hasRunShare = true;
          break;
        }
      }
      if (!hasRunShare) continue;

      const upper = curves[bandIndex]!;
      const lower = bandIndex === 0 ? undefined : curves[bandIndex - 1];
      const area = bandAreaPath(upper, lower);
      if (area !== "") areasByBand[bandIndex]!.push(area);
      const line = activeStrokePath(
        upper,
        sampleBuckets,
        (bucketIndex) => bandShares[bucketIndex] ?? 0,
      );
      if (line !== "") linesByBand[bandIndex]!.push(line);
    }
  }

  const bands: readonly ShareBandPath[] = stacked.map((entry, index) => ({
    provider: entry.provider,
    loading: loadingProviders.has(entry.provider),
    total: entry.total,
    area: areasByBand[index]!.join(" "),
    line: linesByBand[index]!.join(" "),
  }));

  return { barScale, slotWidth, bands };
}
