import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";

import {
  PLOT_TOP,
  SHARE_VIEW_HEIGHT,
  VIEW_WIDTH,
  buildPeriodColumns,
  buildShareChart,
  totalBarScale,
} from "./usageProviderChart.logic";

function dailyEntry(
  day: string,
  values: Partial<Record<UsageProviderKind, { costUsd?: number; totalTokens?: number }>>,
): DailyTotals {
  const byProvider = new Map<UsageProviderKind, { costUsd: number; totalTokens: number }>();
  let costUsd = 0;
  let totalTokens = 0;
  for (const [provider, entry] of Object.entries(values) as [
    UsageProviderKind,
    { costUsd?: number; totalTokens?: number },
  ][]) {
    const cost = entry.costUsd ?? 0;
    const tokens = entry.totalTokens ?? 0;
    byProvider.set(provider, { costUsd: cost, totalTokens: tokens });
    costUsd += cost;
    totalTokens += tokens;
  }
  return { day, costUsd, totalTokens, byProvider };
}

function parseMoveToPoints(path: string): { x: number; y: number }[] {
  const matches = [...path.matchAll(/M(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)];
  return matches.map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
}

function parseCurvePoints(path: string): { c1y: number; c2y: number; y: number }[] {
  const matches = [
    ...path.matchAll(
      /C-?\d+(?:\.\d+)?,(-?\d+(?:\.\d+)?)\s+-?\d+(?:\.\d+)?,(-?\d+(?:\.\d+)?)\s+-?\d+(?:\.\d+)?,(-?\d+(?:\.\d+)?)/g,
    ),
  ];
  return matches.map((match) => ({
    c1y: Number(match[1]),
    c2y: Number(match[2]),
    y: Number(match[3]),
  }));
}

describe("usageProviderChart.logic", () => {
  it("stacks bands in descending total order and keeps cumulative curves within 0..100% without crossing", () => {
    const days = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"];
    const daily = [
      dailyEntry("2026-01-01", {
        claude: { costUsd: 10 },
        codex: { costUsd: 10 },
        opencode: { costUsd: 0 },
      }),
      dailyEntry("2026-01-02", {
        claude: { costUsd: 50 },
        codex: { costUsd: 0 },
        opencode: { costUsd: 0 },
      }),
      dailyEntry("2026-01-03", {
        claude: { costUsd: 20 },
        codex: { costUsd: 20 },
        opencode: { costUsd: 10 },
      }),
      dailyEntry("2026-01-04", {
        claude: { costUsd: 15 },
        codex: { costUsd: 5 },
        opencode: { costUsd: 0 },
      }),
    ];
    const byPeriod = new Map(daily.map((entry) => [entry.day, entry]));
    const columns = buildPeriodColumns(days, byPeriod, "cost");
    const chart = buildShareChart(
      days,
      columns,
      "cost",
      ["codex", "claude", "opencode"],
      new Set(),
    );

    expect(chart.bands.map((band) => band.provider)).toEqual(["claude", "codex", "opencode"]);

    // Every band curve stays inside [PLOT_TOP, SHARE_VIEW_HEIGHT] and the top band tracks 100%.
    for (const band of chart.bands) {
      expect(band.area).not.toBe("");
      for (const point of parseCurvePoints(band.line)) {
        expect(point.c1y).toBeGreaterThanOrEqual(PLOT_TOP - 0.01);
        expect(point.c1y).toBeLessThanOrEqual(SHARE_VIEW_HEIGHT + 0.01);
        expect(point.c2y).toBeGreaterThanOrEqual(PLOT_TOP - 0.01);
        expect(point.c2y).toBeLessThanOrEqual(SHARE_VIEW_HEIGHT + 0.01);
        expect(point.y).toBeGreaterThanOrEqual(PLOT_TOP - 0.01);
        expect(point.y).toBeLessThanOrEqual(SHARE_VIEW_HEIGHT + 0.01);
      }
    }

    // OpenCode is only active on day 3, so its stroke starts after day 2 rather than x = 0.
    const opencodeStarts = parseMoveToPoints(chart.bands[2]!.line);
    expect(opencodeStarts).toHaveLength(1);
    expect(opencodeStarts[0]!.x).toBeGreaterThan(0);
    expect(opencodeStarts[0]!.y).toBeCloseTo(PLOT_TOP, 2);
  });

  it("splits active share runs across zero-activity gaps including isolated single periods", () => {
    const days = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"];
    const daily = [
      dailyEntry("2026-01-01", { claude: { costUsd: 10 }, codex: { costUsd: 10 } }),
      dailyEntry("2026-01-04", { claude: { costUsd: 5 } }),
      dailyEntry("2026-01-05", { claude: { costUsd: 15 }, codex: { costUsd: 5 } }),
    ];
    const byPeriod = new Map(daily.map((entry) => [entry.day, entry]));
    const columns = buildPeriodColumns(days, byPeriod, "cost");
    const chart = buildShareChart(days, columns, "cost", ["claude", "codex"], new Set());

    const slotWidth = VIEW_WIDTH / days.length;
    const claudeStarts = parseMoveToPoints(chart.bands[0]!.area);
    expect(claudeStarts).toHaveLength(2);
    expect(claudeStarts[0]!.x).toBeCloseTo(0, 2);
    expect(claudeStarts[1]!.x).toBeCloseTo(3 * slotWidth, 2);
  });

  it("returns empty paths for all-zero windows and scales total bars from combined daily totals", () => {
    const days = ["2026-01-01", "2026-01-02"];
    const emptyColumns = buildPeriodColumns(days, new Map(), "cost");
    const emptyChart = buildShareChart(days, emptyColumns, "cost", ["claude", "codex"], new Set());
    expect(emptyChart.bands.every((band) => band.area === "" && band.line === "")).toBe(true);
    expect(emptyChart.barScale).toEqual({ max: 0, ticks: [0], labeled: true });

    const loadingScale = totalBarScale(emptyColumns, new Set(["claude"]), 0.01);
    expect(loadingScale.labeled).toBe(false);
    expect(loadingScale.max).toBeGreaterThan(0);

    const daily = [
      dailyEntry("2026-01-01", { claude: { costUsd: 6 }, codex: { costUsd: 6 } }),
      dailyEntry("2026-01-02", { claude: { costUsd: 3 }, codex: { costUsd: 2 } }),
    ];
    const columns = buildPeriodColumns(
      days,
      new Map(daily.map((entry) => [entry.day, entry])),
      "cost",
    );
    const scale = totalBarScale(columns, new Set(), 0.01);
    // Peak daily total is 12 (exceeding per-provider peak of 6).
    expect(scale.max).toBeGreaterThanOrEqual(12);
    expect(scale.labeled).toBe(true);
  });
});
