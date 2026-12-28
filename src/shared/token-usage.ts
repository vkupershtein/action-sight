export type CostSource = 'reported' | 'estimated';

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
  costSource?: CostSource;
}

export interface ConversationUsageSummary {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  costUsd: number | null;
  hasEstimatedCost: boolean;
  hasReportedCost: boolean;
  turnsWithUsage: number;
}

export interface ModelPricingEntry {
  prompt: number;
  completion: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface UsageDisplaySettings {
  showPerMessageUsage: boolean;
  showConversationUsage: boolean;
}

export const DEFAULT_USAGE_DISPLAY_SETTINGS: UsageDisplaySettings = {
  showPerMessageUsage: true,
  showConversationUsage: true
};

const OPENROUTER_SUFFIX_PATTERN = /:(?:free|extended|nitro|floor|exacto)$/i;
const DATE_SUFFIX_PATTERN = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;
const ANTHROPIC_HYPHEN_VERSION_PATTERN = /-(opus|sonnet|haiku)-(\d+)-(\d+)(?=$|-)/gi;

/**
 * Parse a raw value into a non-negative finite number, or null when invalid.
 * @param raw Candidate numeric value.
 * @returns Finite non-negative number or null.
 */
function parseNonNegativeNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  return null;
}

/**
 * Validate and normalize an untrusted token usage payload into a TurnUsage object.
 * Returns null when all primary token counts are missing or non-positive.
 * @param raw Unknown usage payload from SDK, IPC, or storage.
 * @returns Normalized TurnUsage or null.
 */
export function normalizeTurnUsage(raw: unknown): TurnUsage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const inputRaw = parseNonNegativeNumber(record.inputTokens);
  const outputRaw = parseNonNegativeNumber(record.outputTokens);
  const totalRaw = parseNonNegativeNumber(record.totalTokens);

  const inputTokens = inputRaw !== null ? Math.round(inputRaw) : 0;
  const outputTokens = outputRaw !== null ? Math.round(outputRaw) : 0;
  const computedTotal = totalRaw !== null && totalRaw > 0
    ? Math.round(totalRaw)
    : inputTokens + outputTokens;

  if (inputTokens <= 0 && outputTokens <= 0 && computedTotal <= 0) {
    return null;
  }

  const normalized: TurnUsage = {
    inputTokens,
    outputTokens,
    totalTokens: computedTotal
  };

  const cacheRead = parseNonNegativeNumber(record.cacheReadTokens);
  if (cacheRead !== null && cacheRead > 0) {
    normalized.cacheReadTokens = Math.round(cacheRead);
  }

  const cacheWrite = parseNonNegativeNumber(record.cacheWriteTokens);
  if (cacheWrite !== null && cacheWrite > 0) {
    normalized.cacheWriteTokens = Math.round(cacheWrite);
  }

  const reasoning = parseNonNegativeNumber(record.reasoningTokens);
  if (reasoning !== null && reasoning > 0) {
    normalized.reasoningTokens = Math.round(reasoning);
  }

  const costUsd = parseNonNegativeNumber(record.costUsd);
  if (costUsd !== null) {
    normalized.costUsd = costUsd;
    normalized.costSource = record.costSource === 'estimated' ? 'estimated' : 'reported';
  }

  return normalized;
}

/**
 * Serialize a normalized TurnUsage object for SQLite persistence.
 * @param usage Optional TurnUsage record.
 * @returns JSON string or null when usage is absent/invalid.
 */
export function serializeTurnUsage(usage: TurnUsage | null | undefined): string | null {
  const normalized = normalizeTurnUsage(usage);
  if (!normalized) {
    return null;
  }
  return JSON.stringify(normalized);
}

/**
 * Parse a persisted usage_json string into a validated TurnUsage object.
 * @param raw Nullable JSON string from SQLite.
 * @returns Normalized TurnUsage or null.
 */
export function parseTurnUsageJson(raw: string | null | undefined): TurnUsage | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return normalizeTurnUsage(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

/**
 * Sum multiple step or pass TurnUsage entries belonging to a single assistant turn.
 * @param usages Ordered list of optional TurnUsage entries.
 * @returns Merged TurnUsage or null when no entries contain usage.
 */
export function mergeTurnUsages(usages: Array<TurnUsage | null | undefined>): TurnUsage | null {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let costUsd = 0;
  let hasCost = false;
  let hasEstimated = false;
  let count = 0;

  for (const item of usages) {
    const normalized = normalizeTurnUsage(item);
    if (!normalized) {
      continue;
    }
    count += 1;
    inputTokens += normalized.inputTokens;
    outputTokens += normalized.outputTokens;
    totalTokens += normalized.totalTokens;
    cacheReadTokens += normalized.cacheReadTokens ?? 0;
    cacheWriteTokens += normalized.cacheWriteTokens ?? 0;
    reasoningTokens += normalized.reasoningTokens ?? 0;
    if (normalized.costUsd !== undefined) {
      hasCost = true;
      costUsd += normalized.costUsd;
      if (normalized.costSource === 'estimated') {
        hasEstimated = true;
      }
    }
  }

  if (count === 0) {
    return null;
  }

  const merged: TurnUsage = {
    inputTokens,
    outputTokens,
    totalTokens
  };

  if (cacheReadTokens > 0) {
    merged.cacheReadTokens = cacheReadTokens;
  }
  if (cacheWriteTokens > 0) {
    merged.cacheWriteTokens = cacheWriteTokens;
  }
  if (reasoningTokens > 0) {
    merged.reasoningTokens = reasoningTokens;
  }
  if (hasCost) {
    merged.costUsd = costUsd;
    merged.costSource = hasEstimated ? 'estimated' : 'reported';
  }

  return merged;
}

/**
 * Aggregate per-turn usage values into a conversation-level summary.
 * @param usages List of optional per-turn usage values.
 * @returns Aggregated ConversationUsageSummary or null when no turn has usage.
 */
export function aggregateConversationUsage(
  usages: Array<TurnUsage | null | undefined>
): ConversationUsageSummary | null {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let costUsd = 0;
  let hasCost = false;
  let hasEstimatedCost = false;
  let hasReportedCost = false;
  let turnsWithUsage = 0;

  for (const item of usages) {
    const normalized = normalizeTurnUsage(item);
    if (!normalized) {
      continue;
    }
    turnsWithUsage += 1;
    inputTokens += normalized.inputTokens;
    outputTokens += normalized.outputTokens;
    totalTokens += normalized.totalTokens;
    cacheReadTokens += normalized.cacheReadTokens ?? 0;
    cacheWriteTokens += normalized.cacheWriteTokens ?? 0;
    reasoningTokens += normalized.reasoningTokens ?? 0;
    if (normalized.costUsd !== undefined) {
      hasCost = true;
      costUsd += normalized.costUsd;
      if (normalized.costSource === 'estimated') {
        hasEstimatedCost = true;
      } else {
        hasReportedCost = true;
      }
    }
  }

  if (turnsWithUsage === 0) {
    return null;
  }

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    costUsd: hasCost ? costUsd : null,
    hasEstimatedCost,
    hasReportedCost,
    turnsWithUsage
  };
}

/**
 * Append a unique non-empty candidate pricing key to the target array.
 * @param candidates Destination list.
 * @param key Candidate catalog key.
 */
function pushUniqueKey(candidates: string[], key: string): void {
  const trimmed = key.trim();
  if (trimmed && !candidates.includes(trimmed)) {
    candidates.push(trimmed);
  }
}

/**
 * Strip an OpenAI-compatible model prefix (`openai-compat:<profileId>:`) if present.
 * @param modelId Full model identifier.
 * @returns Provider-native model identifier.
 */
function stripOpenAiCompatPrefix(modelId: string): string {
  const prefix = 'openai-compat:';
  if (!modelId.startsWith(prefix)) {
    return modelId;
  }
  const rest = modelId.slice(prefix.length);
  const sep = rest.indexOf(':');
  return sep > 0 ? rest.slice(sep + 1).trim() : rest.trim();
}

/**
 * Strip a direct BYOK provider prefix (`<providerId>:`) if present.
 * @param providerId Provider identifier.
 * @param modelId Full model identifier.
 * @returns Provider-native model identifier.
 */
function stripDirectByokPrefix(providerId: string, modelId: string): string {
  const prefix = `${providerId}:`;
  return modelId.startsWith(prefix) ? modelId.slice(prefix.length).trim() : modelId.trim();
}

/**
 * Resolve candidate OpenRouter pricing catalog keys for a given provider and model.
 * Returns an empty list for flat-subscription or local/custom providers.
 * @param providerId Provider identifier.
 * @param modelId Model identifier as used by the execution engine.
 * @param presetId Optional OpenAI-compatible preset identifier.
 * @returns Ordered list of candidate OpenRouter model IDs.
 */
export function resolveOpenRouterPricingKeys(
  providerId: string,
  modelId: string,
  presetId?: string
): string[] {
  const normalizedProvider = providerId.trim().toLowerCase();
  const trimmedModel = modelId.trim();
  if (!trimmedModel || normalizedProvider === 'chatgpt') {
    return [];
  }

  const candidates: string[] = [];

  if (normalizedProvider === 'openai-compatible') {
    const preset = (presetId ?? '').trim().toLowerCase();
    const vendorMap: Record<string, string> = {
      deepseek: 'deepseek',
      xai: 'x-ai',
      alibaba: 'qwen'
    };
    const vendor = vendorMap[preset];
    if (!vendor) {
      return [];
    }
    const rawModel = stripOpenAiCompatPrefix(trimmedModel);
    if (!rawModel) {
      return [];
    }
    if (rawModel.includes('/')) {
      pushUniqueKey(candidates, rawModel);
      pushUniqueKey(candidates, rawModel.toLowerCase());
    }
    pushUniqueKey(candidates, `${vendor}/${rawModel}`);
    pushUniqueKey(candidates, `${vendor}/${rawModel.toLowerCase()}`);
    return candidates;
  }

  if (normalizedProvider === 'openai' || normalizedProvider === 'anthropic' || normalizedProvider === 'google') {
    const rawModel = stripDirectByokPrefix(normalizedProvider, trimmedModel);
    if (!rawModel) {
      return [];
    }
    const withoutDate = rawModel.replace(DATE_SUFFIX_PATTERN, '');
    pushUniqueKey(candidates, `${normalizedProvider}/${rawModel}`);
    pushUniqueKey(candidates, `${normalizedProvider}/${withoutDate}`);
    if (normalizedProvider === 'anthropic') {
      const dotVersion = rawModel.replace(ANTHROPIC_HYPHEN_VERSION_PATTERN, '-$1-$2.$3');
      const dotVersionNoDate = withoutDate.replace(ANTHROPIC_HYPHEN_VERSION_PATTERN, '-$1-$2.$3');
      pushUniqueKey(candidates, `${normalizedProvider}/${dotVersion}`);
      pushUniqueKey(candidates, `${normalizedProvider}/${dotVersionNoDate}`);
    }
    const lowerRaw = rawModel.toLowerCase();
    const lowerNoDate = withoutDate.toLowerCase();
    pushUniqueKey(candidates, `${normalizedProvider}/${lowerRaw}`);
    pushUniqueKey(candidates, `${normalizedProvider}/${lowerNoDate}`);
    return candidates;
  }

  pushUniqueKey(candidates, trimmedModel);
  const withoutSuffix = trimmedModel.replace(OPENROUTER_SUFFIX_PATTERN, '');
  if (withoutSuffix !== trimmedModel) {
    pushUniqueKey(candidates, withoutSuffix);
  }
  return candidates;
}

/**
 * Estimate turn cost in USD using per-token pricing metadata.
 * @param usage Normalized TurnUsage values.
 * @param pricing Per-token USD pricing entry.
 * @returns Estimated cost in USD, or null when invalid.
 */
export function estimateTurnCostUsd(usage: TurnUsage, pricing: ModelPricingEntry): number | null {
  const promptRate = parseNonNegativeNumber(pricing.prompt);
  const completionRate = parseNonNegativeNumber(pricing.completion);
  if (promptRate === null || completionRate === null) {
    return null;
  }

  const cacheReadTokens = usage.cacheReadTokens ?? 0;
  const cacheWriteTokens = usage.cacheWriteTokens ?? 0;
  const nonCachedInput = Math.max(0, usage.inputTokens - cacheReadTokens - cacheWriteTokens);
  const cacheReadRate = parseNonNegativeNumber(pricing.cacheRead) ?? promptRate;
  const cacheWriteRate = parseNonNegativeNumber(pricing.cacheWrite) ?? promptRate;

  const totalCost =
    nonCachedInput * promptRate +
    cacheReadTokens * cacheReadRate +
    cacheWriteTokens * cacheWriteRate +
    usage.outputTokens * completionRate;

  if (!Number.isFinite(totalCost) || totalCost < 0) {
    return null;
  }
  return totalCost;
}

/**
 * Format a token count compactly for inline UI labels (e.g., 420, 1.2k, 1.2M).
 * @param count Token count.
 * @returns Compact formatted string.
 */
export function formatCompactTokenCount(count: number): string {
  const safe = Number.isFinite(count) && count > 0 ? Math.round(count) : 0;
  if (safe >= 1_000_000) {
    const value = safe / 1_000_000;
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (safe >= 1_000) {
    const value = safe / 1_000;
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(safe);
}

/**
 * Format a USD cost for compact inline display.
 * Returns an empty string when cost is non-positive or invalid.
 * @param costUsd Cost in USD.
 * @param estimated Whether to prefix with "~" to mark an estimate.
 * @returns Formatted USD cost string or empty string.
 */
export function formatUsdCost(costUsd: number, estimated = false): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    return '';
  }
  const prefix = estimated ? '~' : '';
  if (costUsd < 0.0001) {
    return `${prefix}<$0.0001`;
  }
  if (costUsd < 0.01) {
    return `${prefix}$${costUsd.toFixed(4)}`;
  }
  if (costUsd < 1) {
    return `${prefix}$${costUsd.toFixed(3)}`;
  }
  return `${prefix}$${costUsd.toFixed(2)}`;
}

/**
 * Format exact USD cost for hover tooltip display.
 * @param costUsd Cost in USD.
 * @param estimated Whether the cost is an estimate.
 * @returns Formatted cost string or empty string.
 */
function formatExactUsdCost(costUsd: number, estimated: boolean): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    return '';
  }
  const prefix = estimated ? '~' : '';
  if (costUsd < 0.0001) {
    return `${prefix}$${costUsd.toFixed(6)}`;
  }
  if (costUsd < 0.01) {
    return `${prefix}$${costUsd.toFixed(5)}`;
  }
  return `${prefix}$${costUsd.toFixed(4)}`;
}

/**
 * Format per-message usage for inline display inside the assistant toolbar.
 * @param usage Normalized turn usage.
 * @returns Compact inline usage string (e.g., "1.2k in · 420 out · $0.0032").
 */
export function formatPerMessageUsageInline(usage: TurnUsage): string {
  const parts = [
    `${formatCompactTokenCount(usage.inputTokens)} in`,
    `${formatCompactTokenCount(usage.outputTokens)} out`
  ];
  if (usage.costUsd !== undefined && usage.costUsd > 0) {
    const costLabel = formatUsdCost(usage.costUsd, usage.costSource === 'estimated');
    if (costLabel) {
      parts.push(costLabel);
    }
  }
  return parts.join(' · ');
}

/**
 * Format a multi-line exact token and cost breakdown tooltip for one assistant turn.
 * @param usage Normalized turn usage.
 * @returns Tooltip text with exact token counts and optional cost details.
 */
export function formatPerMessageUsageTooltip(usage: TurnUsage): string {
  const lines = [
    `Input: ${usage.inputTokens.toLocaleString()} tokens`
  ];
  if (usage.cacheReadTokens && usage.cacheReadTokens > 0) {
    lines.push(`Cached read: ${usage.cacheReadTokens.toLocaleString()} tokens`);
  }
  if (usage.cacheWriteTokens && usage.cacheWriteTokens > 0) {
    lines.push(`Cached write: ${usage.cacheWriteTokens.toLocaleString()} tokens`);
  }
  lines.push(`Output: ${usage.outputTokens.toLocaleString()} tokens`);
  if (usage.reasoningTokens && usage.reasoningTokens > 0) {
    lines.push(`Reasoning: ${usage.reasoningTokens.toLocaleString()} tokens`);
  }
  lines.push(`Total: ${usage.totalTokens.toLocaleString()} tokens`);
  if (usage.costUsd !== undefined && usage.costUsd > 0) {
    const isEstimated = usage.costSource === 'estimated';
    const label = isEstimated ? 'Estimated cost' : 'Cost';
    lines.push(`${label}: ${formatExactUsdCost(usage.costUsd, isEstimated)}`);
  }
  return lines.join('\n');
}

/**
 * Format cumulative conversation usage for compact display in the status bar.
 * @param summary Aggregated conversation usage summary.
 * @returns Compact inline string (e.g., "4.8k tokens · $0.012").
 */
export function formatConversationUsageInline(summary: ConversationUsageSummary): string {
  const parts = [`${formatCompactTokenCount(summary.totalTokens)} tokens`];
  if (summary.costUsd !== null && summary.costUsd > 0) {
    const costLabel = formatUsdCost(summary.costUsd, summary.hasEstimatedCost);
    if (costLabel) {
      parts.push(costLabel);
    }
  }
  return parts.join(' · ');
}

/**
 * Format a multi-line exact cumulative breakdown tooltip for the active conversation.
 * @param summary Aggregated conversation usage summary.
 * @returns Tooltip text covering all recorded turns in the conversation.
 */
export function formatConversationUsageTooltip(summary: ConversationUsageSummary): string {
  const turnLabel = summary.turnsWithUsage === 1 ? '1 turn' : `${summary.turnsWithUsage} turns`;
  const lines = [
    `Conversation usage (${turnLabel})`,
    `Input: ${summary.inputTokens.toLocaleString()} tokens`
  ];
  if (summary.cacheReadTokens > 0) {
    lines.push(`Cached read: ${summary.cacheReadTokens.toLocaleString()} tokens`);
  }
  if (summary.cacheWriteTokens > 0) {
    lines.push(`Cached write: ${summary.cacheWriteTokens.toLocaleString()} tokens`);
  }
  lines.push(`Output: ${summary.outputTokens.toLocaleString()} tokens`);
  if (summary.reasoningTokens > 0) {
    lines.push(`Reasoning: ${summary.reasoningTokens.toLocaleString()} tokens`);
  }
  lines.push(`Total: ${summary.totalTokens.toLocaleString()} tokens`);
  if (summary.costUsd !== null && summary.costUsd > 0) {
    const isEstimated = summary.hasEstimatedCost;
    const label = isEstimated ? 'Estimated cost' : 'Cost';
    lines.push(`${label}: ${formatExactUsdCost(summary.costUsd, isEstimated)}`);
  }
  return lines.join('\n');
}
