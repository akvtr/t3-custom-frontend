import { describe, expect, it } from "vite-plus/test";

import {
  isDefaultThreadDetailsVisibility,
  moveThreadDetailsBlock,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
} from "./threadDetailsItems";

describe("thread details items", () => {
  it.each([
    {
      legacy: true,
      items: { usage: false },
      usage: false,
      isDefault: false,
      repositories: true,
    },
    { legacy: true, items: {}, usage: true, isDefault: true, repositories: true },
    { legacy: false, items: {}, usage: true, isDefault: true, repositories: true },
    {
      legacy: false,
      items: { usage: true, retired: false, gitActions: false },
      usage: true,
      isDefault: false,
      repositories: false,
    },
  ])("resolves items from overrides and defaults, ignoring the retired Labs flag: %o", (row) => {
    const settings = { threadDetailsItems: row.items, threadDetailsUsageEnabled: row.legacy };
    const visibility = resolveThreadDetailsVisibility(settings);
    expect(isDefaultThreadDetailsVisibility(visibility)).toBe(row.isDefault);
    expect(visibility.usage).toBe(row.usage);
    expect(visibility.context).toBe(true);
    expect(visibility.outputSpeed).toBe(true);
    expect(visibility.servers).toBe(true);
    expect(visibility.gitActions).toBe(false);
    expect(visibility.branch).toBe(true);
    expect(visibility.changes).toBe(true);
    expect(visibility.repositories).toBe(row.repositories);
  });

  it.each([{}, { gitActions: false }, { gitActions: true, repositories: false }])(
    "keeps Repositories where it was when Git actions changes: %o",
    (items) => {
      const settings = { threadDetailsItems: items };
      const before = resolveThreadDetailsVisibility(settings);
      const gitActions = THREAD_DETAILS_ITEMS.find((item) => item.id === "gitActions")!;
      const after = resolveThreadDetailsVisibility({
        ...settings,
        threadDetailsItems: setThreadDetailsItem(settings, gitActions, !before.gitActions),
      });
      expect(after.gitActions).toBe(!before.gitActions);
      expect(after.repositories).toBe(before.repositories);
    },
  );

  it("stores a hidden default item as false and drops the override when it shows again", () => {
    const usage = THREAD_DETAILS_ITEMS.find((item) => item.id === "usage")!;
    const others = { context: false, retired: true };
    const hidden = setThreadDetailsItem({ threadDetailsItems: others }, usage, false);
    expect(hidden).toEqual({ ...others, usage: false });
    expect(setThreadDetailsItem({ threadDetailsItems: hidden }, usage, true)).toEqual(others);
  });

  it("orders blocks from the saved list, keeping unknown ids out and missing ones near their default neighbor", () => {
    expect(
      resolveThreadDetailsOrder({
        threadDetailsOrder: ["relationships", "retired", "environment", "branch", "relationships"],
      }),
    ).toEqual([
      "relationships",
      "tasks",
      "usage",
      "context",
      "outputSpeed",
      "machineLoad",
      "environment",
      "workspace",
      "openIn",
      "scripts",
      "branch",
      "git",
      "repositories",
      "servers",
      "automations",
    ]);
  });

  it("saves an order equal to the default as empty", () => {
    const order = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
    const moved = moveThreadDetailsBlock(order, "usage", "environment");
    expect(moved[0]).toBe("usage");
    expect(
      moveThreadDetailsBlock(
        resolveThreadDetailsOrder({ threadDetailsOrder: moved }),
        "usage",
        "tasks",
      ),
    ).toEqual([]);
    expect(moveThreadDetailsBlock(order, "environment", "workspace").slice(0, 2)).toEqual([
      "workspace",
      "environment",
    ]);
  });
});
