import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ContextBreakdown,
  OrchestrationV2ContextCategory,
} from "@t3tools/contracts/orchestrationV2";
import { msg, T, useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { PopoverTitle } from "../ui/popover";

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  system_prompt: msg("System prompt"),
  system_tools: msg("System tools"),
  mcp_tools: msg("MCP tools"),
  mcp_instructions: msg("MCP instructions"),
  custom_agents: msg("Custom agents"),
  memory_files: msg("Memory files"),
  skills: msg("Skills"),
  messages: msg("Messages"),
  autocompact_buffer: msg("Reserved for compaction"),
  compact_buffer: msg("Reserved for compaction"),
  free_space: msg("Free space"),
};

const KIND_ORDER = { used: 0, buffer: 1, free: 2 } as const;

/** What fills the context window. Mount it only while it shows: every mount asks the agent again. */
export function ContextBreakdown({
  environmentId,
  threadId,
  contextWindow,
}: {
  readonly environmentId: EnvironmentId;
  /** Null for a draft, which has no agent session to ask. */
  readonly threadId: ThreadId | null;
  readonly contextWindow: ContextWindowSnapshot | null;
}) {
  const query = useEnvironmentQuery(
    threadId === null
      ? null
      : orchestrationEnvironment.contextBreakdown({ environmentId, input: { threadId } }),
  );
  const result = query.data;
  return (
    <div className="flex flex-col gap-3 text-xs">
      <PopoverTitle>
        <T>Context window</T>
      </PopoverTitle>
      {result?.status === "available" ? (
        <CategoryRows breakdown={result.breakdown} />
      ) : (
        <>
          {contextWindow === null ? null : <TokenTotals usage={contextWindow} />}
          <p className="text-muted-foreground">
            {query.error !== null ? (
              query.error
            ) : result?.status === "unsupported" ? (
              <T>This agent doesn't report a breakdown by category.</T>
            ) : result?.status === "server-outdated" ? (
              <T>
                This server can't show the breakdown here yet. With Claude, send{" "}
                <code>/context</code> to see it in the chat.
              </T>
            ) : threadId === null || result?.status === "session-stopped" ? (
              <T>The agent isn't running. Send a message to see the breakdown by category.</T>
            ) : (
              <T>Loading…</T>
            )}
          </p>
        </>
      )}
    </div>
  );
}

function CategoryRows({ breakdown }: { readonly breakdown: OrchestrationV2ContextBreakdown }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { usedTokens, maxTokens } = breakdown;
  const categories = breakdown.categories.toSorted(
    (left, right) => KIND_ORDER[left.kind] - KIND_ORDER[right.kind] || right.tokens - left.tokens,
  );
  const percentFormat = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const share = ({ tokens }: OrchestrationV2ContextCategory) =>
    maxTokens > 0 ? Math.min(1, tokens / maxTokens) : 0;
  return (
    <>
      <p className="text-muted-foreground tabular-nums">
        {gt`${{ used: formatContextWindowTokens(usedTokens, locale) }} of ${{ max: formatContextWindowTokens(maxTokens, locale) }} tokens`}
      </p>
      <ul className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1.5">
        {categories.map((category) => {
          const label = CATEGORY_LABELS[category.id];
          return (
            <li key={category.id} className="col-span-3 grid grid-cols-subgrid items-center">
              <span className={cn(category.kind !== "used" && "text-muted-foreground")}>
                {label === undefined ? category.name : m(label)}
              </span>
              <span className="text-end font-medium tabular-nums">
                {formatContextWindowTokens(category.tokens, locale)}
              </span>
              <span className="text-end text-muted-foreground tabular-nums">
                {percentFormat.format(share(category))}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-muted-foreground">
        <T>Category sizes are estimates.</T>
      </p>
    </>
  );
}

function TokenTotals({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { maxTokens, inputTokens, cachedInputTokens, outputTokens } = usage;
  const used = formatContextWindowTokens(usage.usedTokens, locale);
  return (
    <div className="flex flex-col gap-1 tabular-nums">
      <span>
        {maxTokens != null && maxTokens > 0
          ? gt`${{ used }} of ${{ max: formatContextWindowTokens(maxTokens, locale) }} tokens`
          : gt`${{ usedTokens: used }} tokens used`}
      </span>
      {inputTokens != null ? (
        <span>{gt`Input: ${{ tokens: formatContextWindowTokens(inputTokens, locale) }}`}</span>
      ) : null}
      {cachedInputTokens != null && cachedInputTokens > 0 ? (
        <span>
          {gt({
            context: "input tokens read from the cache",
          })`Cached: ${{ tokens: formatContextWindowTokens(cachedInputTokens, locale) }}`}
        </span>
      ) : null}
      {outputTokens != null ? (
        <span>{gt`Output: ${{ tokens: formatContextWindowTokens(outputTokens, locale) }}`}</span>
      ) : null}
    </div>
  );
}
