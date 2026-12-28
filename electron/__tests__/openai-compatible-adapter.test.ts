import assert from 'node:assert/strict';
import test from 'node:test';
import { createAiExecutionEngine } from '../ai-execution';
import {
  createOpenAiCompatibleProviderAdapter,
  createOpenRouterProviderAdapter,
  type ProviderStreamEvent
} from '../ai-provider-adapters';
import {
  buildPresetRequestHook,
  createFetchWithPresetHook,
  createOpenAiCompatibleTransport
} from '../openai-compatible-client';
import type { SanitizedOpenAiCompatibleProfile } from '../openai-compatible-manager';
import { getOpenAiCompatiblePreset } from '../../src/shared/openai-compatible-presets';

test('AiExecutionEngine routes openai-compat: models with strict isolation, keyless local support, and title fallback', async () => {
  let openRouterCalled = false;
  let capturedApiKey: string | null = null;
  let titleAttempted = false;

  const engine = createAiExecutionEngine({
    providers: [
      createOpenRouterProviderAdapter({
        getApiKey: () => {
          openRouterCalled = true;
          return 'or-key';
        },
        getTitleModel: () => 'google/gemini-2.0-flash-001',
        streamChatCompletion: async () => {
          openRouterCalled = true;
          return { text: 'should not run', model: 'openrouter/free' };
        },
        generateChatCompletion: async () => {
          openRouterCalled = true;
          return { text: 'should not run' };
        }
      }),
      createOpenAiCompatibleProviderAdapter({
        resolveCredentialForModel: async () => ({
          credential: null,
          requiresCredential: false
        }),
        streamChatCompletion: async (params) => {
          capturedApiKey = params.apiKey;
          params.onDelta({ fullText: 'local response', model: params.model });
          return { text: 'local response', model: params.model };
        },
        generateChatCompletion: async () => {
          titleAttempted = true;
          throw new Error('rate limit');
        }
      })
    ],
    routing: {
      normalizeLegacyModelId: (id) => id,
      normalizeProvider: () => null,
      getProviderOverrides: () => null,
      getGlobalDefaultModel: () => null
    }
  });

  const route = engine.resolveRoute('openai-compat:ollama-1:llama3.2:latest');
  assert.equal(route.providerId, 'openai-compatible');
  assert.equal(route.routingMode, 'openai-compatible-direct');
  assert.deepEqual(route.localFallbackCandidates, ['openai-compat:ollama-1:llama3.2:latest']);

  const outcome = await engine.execute({
    model: 'openai-compat:ollama-1:llama3.2:latest',
    promptText: 'Summarize this paragraph'
  });

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.text, 'local response');
  assert.equal(capturedApiKey, '');
  assert.equal(openRouterCalled, false);

  const fallbackTitle = await engine.generateChatTitle({
    promptText: 'Explain quantum entanglement in simple words',
    activeModel: 'openai-compat:ollama-1:llama3.2:latest'
  });
  assert.equal(titleAttempted, true);
  assert.equal(fallbackTitle, 'Explain quantum entanglement in simple');
  assert.equal(openRouterCalled, false);
});

test('AiExecutionEngine auto-retries once without tools when an OpenAI-compatible model rejects tools', async () => {
  const toolCounts: number[] = [];
  const statuses: string[] = [];

  const engine = createAiExecutionEngine({
    providers: [
      createOpenAiCompatibleProviderAdapter({
        resolveCredentialForModel: async () => ({
          credential: null,
          requiresCredential: false
        }),
        streamChatCompletion: async (params) => {
          const count = params.tools ? Object.keys(params.tools).length : 0;
          toolCounts.push(count);
          if (count > 0) {
            throw new Error('registry.ollama.ai/library/llama3.2 does not support tools');
          }
          params.onDelta({ fullText: 'completed without tools', model: params.model });
          return { text: 'completed without tools', model: params.model };
        },
        generateChatCompletion: async () => ({ text: 'Title' })
      })
    ],
    routing: {
      normalizeLegacyModelId: (id) => id,
      normalizeProvider: () => null,
      getProviderOverrides: () => null,
      getGlobalDefaultModel: () => null
    },
    createWebFetchTools: () => ({
      fetch_web_page: { execute: async () => ({ ok: true }) },
      fetch_youtube_transcript: { execute: async () => ({ ok: true }) }
    }),
    delay: async () => undefined
  });

  const outcome = await engine.execute(
    {
      model: 'openai-compat:ollama-1:llama3.2:latest',
      promptText: 'Hello local model',
      enableWebFetch: true
    },
    {
      onStatus: (status) => {
        if (status) statuses.push(status);
      }
    }
  );

  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.text, 'completed without tools');
  assert.deepEqual(toolCounts, [2, 0]);
  assert.equal(statuses.some((s) => s.includes('retrying without tools')), true);
});

test('Alibaba preset hook injects enable_search and search_options and parses search_info SSE citations', async () => {
  const profile: SanitizedOpenAiCompatibleProfile = {
    id: 'ali-1',
    name: 'Alibaba Cloud Model Studio',
    presetId: 'alibaba',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    hasApiKey: true,
    manualModels: [],
    alibabaRegion: 'intl',
    alibabaSearchStrategy: 'max',
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z'
  };

  const hook = buildPresetRequestHook(profile, true);
  assert.ok(hook);

  let sentBody: Record<string, unknown> = {};
  const events: ProviderStreamEvent[] = [];

  const wrappedFetch = createFetchWithPresetHook(
    async (_input, init) => {
      sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const ssePayload = [
        'data: {"choices":[{"delta":{"content":"Hello"}}],"search_info":{"search_results":[{"url":"https://example.com/news","title":"Example News"}]}}',
        '',
        'data: [DONE]',
        ''
      ].join('\n');
      return new Response(ssePayload, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' }
      });
    },
    hook,
    (event) => events.push(event)
  );

  await wrappedFetch('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: 'qwen-plus', messages: [] })
  });

  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(sentBody?.enable_search, true);
  assert.deepEqual(sentBody?.search_options, {
    enable_source: true,
    search_strategy: 'max'
  });
  assert.equal(events.some((e) => e.type === 'web-search' && e.active === true), true);
  assert.equal(
    events.some((e) => e.type === 'source' && e.source?.url === 'https://example.com/news' && e.source?.title === 'Example News'),
    true
  );
});

test('createOpenAiCompatibleClient executes real AI SDK generateText without model spec version mismatch', async () => {
  let capturedUrl = '';
  let capturedModel = '';

  const client = createOpenAiCompatibleTransport({
    resolveTarget: () => ({
      profile: {
        id: 'custom-1',
        name: 'Custom',
        presetId: 'custom',
        baseUrl: 'http://127.0.0.1:11434/v1',
        hasApiKey: false,
        manualModels: [],
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z'
      },
      apiKey: null,
      modelId: 'qwen3:30b-a3b'
    }),
    aiHelpers: {
      buildRequestPayload: ({ promptText }) => ({
        messages: [{ role: 'user', content: promptText || '' }]
      }),
      consumeFullStream: async () => ({ fullText: '', streamError: null }),
      normalizeProviderError: (error) => (error instanceof Error ? error : new Error(String(error)))
    },
    fetchFn: async (input, init) => {
      capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      capturedModel = body.model || '';
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-test',
          object: 'chat.completion',
          created: 1700000000,
          model: 'qwen3:30b-a3b',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Colab OK' },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
  });

  const result = await client.generateChatCompletion({
    model: 'openai-compat:custom-1:qwen3:30b-a3b',
    apiKey: '',
    promptText: 'Say Colab OK'
  });

  assert.equal(result.text, 'Colab OK');
  assert.equal(capturedUrl, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(capturedModel, 'qwen3:30b-a3b');
});

test('OpenAI-compatible presets configure supportsStreamUsage appropriately', () => {
  assert.equal(getOpenAiCompatiblePreset('alibaba').supportsStreamUsage, true);
  assert.equal(getOpenAiCompatiblePreset('xai').supportsStreamUsage, true);
  assert.equal(getOpenAiCompatiblePreset('deepseek').supportsStreamUsage, true);
  assert.equal(getOpenAiCompatiblePreset('ollama').supportsStreamUsage, true);
  assert.equal(getOpenAiCompatiblePreset('lmstudio').supportsStreamUsage, true);
  assert.equal(getOpenAiCompatiblePreset('llamacpp').supportsStreamUsage, true);
  assert.equal(getOpenAiCompatiblePreset('custom').supportsStreamUsage, false);
});
