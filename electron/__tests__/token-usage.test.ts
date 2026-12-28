import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateConversationUsage,
  estimateTurnCostUsd,
  formatCompactTokenCount,
  formatConversationUsageInline,
  formatConversationUsageTooltip,
  formatPerMessageUsageInline,
  formatPerMessageUsageTooltip,
  formatUsdCost,
  mergeTurnUsages,
  normalizeTurnUsage,
  parseTurnUsageJson,
  resolveOpenRouterPricingKeys,
  serializeTurnUsage
} from '../../src/shared/token-usage';
import { extractSdkTurnUsage } from '../ai-usage-extractor';

test('normalizeTurnUsage validates bounds, derives totalTokens, and rejects empty payloads', () => {
  assert.equal(normalizeTurnUsage(null), null);
  assert.equal(normalizeTurnUsage({}), null);
  assert.equal(normalizeTurnUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0 }), null);

  const normalized = normalizeTurnUsage({
    inputTokens: 1200,
    outputTokens: 420,
    cacheReadTokens: 300,
    reasoningTokens: 100,
    costUsd: 0.0032,
    costSource: 'reported'
  });

  assert.deepEqual(normalized, {
    inputTokens: 1200,
    outputTokens: 420,
    totalTokens: 1620,
    cacheReadTokens: 300,
    reasoningTokens: 100,
    costUsd: 0.0032,
    costSource: 'reported'
  });

  const roundTripped = parseTurnUsageJson(serializeTurnUsage(normalized));
  assert.deepEqual(roundTripped, normalized);
  assert.equal(parseTurnUsageJson('not-json'), null);
});

test('mergeTurnUsages sums multi-pass steps and marks mixed cost as estimated', () => {
  const merged = mergeTurnUsages([
    { inputTokens: 500, outputTokens: 100, totalTokens: 600, costUsd: 0.001, costSource: 'reported' },
    null,
    { inputTokens: 700, outputTokens: 320, totalTokens: 1020, cacheReadTokens: 200, reasoningTokens: 80, costUsd: 0.002, costSource: 'estimated' }
  ]);

  assert.deepEqual(merged, {
    inputTokens: 1200,
    outputTokens: 420,
    totalTokens: 1620,
    cacheReadTokens: 200,
    reasoningTokens: 80,
    costUsd: 0.003,
    costSource: 'estimated'
  });
});

test('aggregateConversationUsage aggregates across assistant turns and returns null when empty', () => {
  assert.equal(aggregateConversationUsage([null, undefined]), null);

  const summary = aggregateConversationUsage([
    { inputTokens: 1000, outputTokens: 200, totalTokens: 1200, costUsd: 0.005, costSource: 'reported' },
    { inputTokens: 2000, outputTokens: 600, totalTokens: 2600, cacheReadTokens: 500, reasoningTokens: 150, costUsd: 0.007, costSource: 'estimated' }
  ]);

  assert.deepEqual(summary, {
    inputTokens: 3000,
    outputTokens: 800,
    totalTokens: 3800,
    cacheReadTokens: 500,
    cacheWriteTokens: 0,
    reasoningTokens: 150,
    costUsd: 0.012,
    hasEstimatedCost: true,
    hasReportedCost: true,
    turnsWithUsage: 2
  });
});

test('resolveOpenRouterPricingKeys maps cloud providers and skips local and ChatGPT Plan', () => {
  assert.deepEqual(resolveOpenRouterPricingKeys('chatgpt', 'chatgpt:gpt-5'), []);
  assert.deepEqual(resolveOpenRouterPricingKeys('openai-compatible', 'openai-compat:p1:llama3', 'ollama'), []);
  assert.deepEqual(resolveOpenRouterPricingKeys('openai-compatible', 'openai-compat:p1:custom-model', 'custom'), []);

  assert.ok(resolveOpenRouterPricingKeys('openai-compatible', 'openai-compat:p1:deepseek-chat', 'deepseek').includes('deepseek/deepseek-chat'));
  assert.ok(resolveOpenRouterPricingKeys('openai-compatible', 'openai-compat:p1:grok-3', 'xai').includes('x-ai/grok-3'));
  assert.ok(resolveOpenRouterPricingKeys('openai-compatible', 'openai-compat:p1:qwen-plus', 'alibaba').includes('qwen/qwen-plus'));

  const anthropicKeys = resolveOpenRouterPricingKeys('anthropic', 'anthropic:claude-sonnet-4-5-20250929');
  assert.ok(anthropicKeys.includes('anthropic/claude-sonnet-4.5'));

  const openRouterKeys = resolveOpenRouterPricingKeys('openrouter', 'google/gemini-2.5-flash:free');
  assert.deepEqual(openRouterKeys, ['google/gemini-2.5-flash:free', 'google/gemini-2.5-flash']);
});

test('estimateTurnCostUsd accounts for cached input tokens', () => {
  const cost = estimateTurnCostUsd(
    {
      inputTokens: 1000,
      outputTokens: 500,
      totalTokens: 1500,
      cacheReadTokens: 600,
      cacheWriteTokens: 100
    },
    {
      prompt: 0.00001,
      completion: 0.00003,
      cacheRead: 0.000001,
      cacheWrite: 0.0000125
    }
  );

  const expected = 300 * 0.00001 + 600 * 0.000001 + 100 * 0.0000125 + 500 * 0.00003;
  assert.ok(cost !== null);
  assert.ok(Math.abs(cost - expected) < 1e-12);
});

test('formatting helpers format inline labels and detailed tooltips', () => {
  assert.equal(formatCompactTokenCount(420), '420');
  assert.equal(formatCompactTokenCount(1240), '1.2k');
  assert.equal(formatCompactTokenCount(12500), '13k');
  assert.equal(formatCompactTokenCount(1_200_000), '1.2M');

  assert.equal(formatUsdCost(0), '');
  assert.equal(formatUsdCost(0.00005), '<$0.0001');
  assert.equal(formatUsdCost(0.0032, false), '$0.0032');
  assert.equal(formatUsdCost(0.0124, true), '~$0.012');
  assert.equal(formatUsdCost(1.5, false), '$1.50');

  const inline = formatPerMessageUsageInline({
    inputTokens: 1200,
    outputTokens: 420,
    totalTokens: 1620,
    costUsd: 0.0032,
    costSource: 'estimated'
  });
  assert.equal(inline, '1.2k in · 420 out · ~$0.0032');

  const zeroCostInline = formatPerMessageUsageInline({
    inputTokens: 1200,
    outputTokens: 420,
    totalTokens: 1620,
    costUsd: 0,
    costSource: 'reported'
  });
  assert.equal(zeroCostInline, '1.2k in · 420 out');

  const tooltip = formatPerMessageUsageTooltip({
    inputTokens: 1200,
    outputTokens: 420,
    totalTokens: 1620,
    cacheReadTokens: 300,
    reasoningTokens: 80,
    costUsd: 0.0032,
    costSource: 'reported'
  });
  assert.ok(tooltip.includes('Cached read: 300 tokens'));
  assert.ok(tooltip.includes('Reasoning: 80 tokens'));
  assert.ok(tooltip.includes('Cost: $0.00320'));

  const summary = aggregateConversationUsage([
    { inputTokens: 3000, outputTokens: 1800, totalTokens: 4800, costUsd: 0.012, costSource: 'reported' }
  ]);
  assert.ok(summary !== null);
  assert.equal(formatConversationUsageInline(summary), '4.8k tokens · $0.012');
  assert.ok(formatConversationUsageTooltip(summary).includes('Conversation usage (1 turn)'));
});

test('extractSdkTurnUsage reads AI SDK v6 totalUsage and sums OpenRouter step costs', () => {
  const usage = extractSdkTurnUsage({
    totalUsage: {
      inputTokens: 1500,
      outputTokens: 450,
      totalTokens: 1950,
      inputTokenDetails: {
        noCacheTokens: 1000,
        cacheReadTokens: 500,
        cacheWriteTokens: 0
      },
      outputTokenDetails: {
        textTokens: 350,
        reasoningTokens: 100
      }
    },
    steps: [
      { providerMetadata: { openrouter: { usage: { cost: 0.001 } } } },
      { providerMetadata: { openrouter: { usage: { cost: 0.0025 } } } }
    ]
  });

  assert.deepEqual(usage, {
    inputTokens: 1500,
    outputTokens: 450,
    totalTokens: 1950,
    cacheReadTokens: 500,
    reasoningTokens: 100,
    costUsd: 0.0035,
    costSource: 'reported'
  });
});
