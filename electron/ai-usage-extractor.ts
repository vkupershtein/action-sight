import { normalizeTurnUsage, type TurnUsage } from '../src/shared/token-usage';

export interface SdkUsageExtractionInput {
  totalUsage?: unknown;
  usage?: unknown;
  steps?: unknown[];
  providerMetadata?: unknown;
}

/**
 * Extract a finite non-negative USD cost from an OpenRouter providerMetadata object.
 * @param metadata Unknown providerMetadata value from AI SDK step or final result.
 * @returns Reported cost in USD or null when absent/invalid.
 */
function readOpenRouterCostFromMetadata(metadata: unknown): number | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const openrouter = (metadata as Record<string, unknown>).openrouter;
  if (!openrouter || typeof openrouter !== 'object' || Array.isArray(openrouter)) {
    return null;
  }
  const usage = (openrouter as Record<string, unknown>).usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
    return null;
  }
  const cost = (usage as Record<string, unknown>).cost;
  if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) {
    return cost;
  }
  return null;
}

/**
 * Sum OpenRouter reported USD cost across result steps, falling back to top-level providerMetadata.
 * @param steps Optional AI SDK step array.
 * @param providerMetadata Optional top-level providerMetadata.
 * @returns Reported USD cost or null when unavailable.
 */
function extractReportedCostUsd(steps: unknown[] | undefined, providerMetadata: unknown): number | null {
  if (Array.isArray(steps) && steps.length > 0) {
    let totalCost = 0;
    let found = false;
    for (const step of steps) {
      if (!step || typeof step !== 'object' || Array.isArray(step)) {
        continue;
      }
      const stepCost = readOpenRouterCostFromMetadata((step as Record<string, unknown>).providerMetadata);
      if (stepCost !== null) {
        found = true;
        totalCost += stepCost;
      }
    }
    if (found) {
      return totalCost;
    }
  }
  return readOpenRouterCostFromMetadata(providerMetadata);
}

/**
 * Read a numeric token field from an AI SDK v6 usage object.
 * @param record Usage record object.
 * @param key Property name to inspect.
 * @returns Finite non-negative number or undefined.
 */
function readTokenCount(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return undefined;
}

/**
 * Normalize Vercel AI SDK v6 usage and OpenRouter providerMetadata cost into TurnUsage.
 * @param params SDK usage payloads from streamText or generateText.
 * @returns Normalized TurnUsage or null when no token counts are present.
 */
export function extractSdkTurnUsage(params: SdkUsageExtractionInput): TurnUsage | null {
  const candidate = (params.totalUsage && typeof params.totalUsage === 'object' && !Array.isArray(params.totalUsage))
    ? (params.totalUsage as Record<string, unknown>)
    : (params.usage && typeof params.usage === 'object' && !Array.isArray(params.usage))
      ? (params.usage as Record<string, unknown>)
      : null;

  if (!candidate) {
    return null;
  }

  const inputDetails = candidate.inputTokenDetails && typeof candidate.inputTokenDetails === 'object' && !Array.isArray(candidate.inputTokenDetails)
    ? (candidate.inputTokenDetails as Record<string, unknown>)
    : null;
  const outputDetails = candidate.outputTokenDetails && typeof candidate.outputTokenDetails === 'object' && !Array.isArray(candidate.outputTokenDetails)
    ? (candidate.outputTokenDetails as Record<string, unknown>)
    : null;

  const inputTokens = readTokenCount(candidate, 'inputTokens');
  const outputTokens = readTokenCount(candidate, 'outputTokens');
  const totalTokens = readTokenCount(candidate, 'totalTokens');
  const cacheReadTokens = inputDetails
    ? readTokenCount(inputDetails, 'cacheReadTokens') ?? readTokenCount(candidate, 'cachedInputTokens')
    : readTokenCount(candidate, 'cachedInputTokens');
  const cacheWriteTokens = inputDetails
    ? readTokenCount(inputDetails, 'cacheWriteTokens')
    : undefined;
  const reasoningTokens = outputDetails
    ? readTokenCount(outputDetails, 'reasoningTokens') ?? readTokenCount(candidate, 'reasoningTokens')
    : readTokenCount(candidate, 'reasoningTokens');

  const reportedCost = extractReportedCostUsd(params.steps, params.providerMetadata);

  return normalizeTurnUsage({
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    ...(reportedCost !== null ? { costUsd: reportedCost, costSource: 'reported' } : {})
  });
}
