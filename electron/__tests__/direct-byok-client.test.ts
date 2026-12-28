import assert from 'node:assert/strict';
import test from 'node:test';
import { tool } from 'ai';
import { z } from 'zod';
import {
  buildDirectByokProviderOptions,
  createDirectByokTransport,
  transcribeAudioWithOpenAi
} from '../direct-byok-client';
import type { OpenAiCompatibleClientAiHelpers } from '../openai-compatible-client';

/**
 * Create minimal AI SDK stream/message helpers for unit testing createDirectByokTransport.
 * @returns OpenAiCompatibleClientAiHelpers implementation.
 */
function createAiHelpers(): OpenAiCompatibleClientAiHelpers {
  return {
    buildRequestPayload({ promptText, messages }) {
      return {
        messages: Array.isArray(messages) && messages.length > 0
          ? messages
          : [{ role: 'user', content: promptText || '' }]
      };
    },
    async consumeFullStream({ result, onDelta, onEvent }) {
      const typedResult = result as { fullStream: AsyncIterable<{ type: string; text?: string; error?: unknown }> };
      let fullText = '';
      let streamError: Error | null = null;
      for await (const part of typedResult.fullStream) {
        if (part.type === 'text-delta' && typeof part.text === 'string') {
          fullText += part.text;
          onDelta?.({ fullText });
        } else if (part.type === 'error') {
          streamError = part.error instanceof Error ? part.error : new Error(String(part.error));
        } else if (part.type === 'source') {
          onEvent?.(part as never);
        }
      }
      return { fullText, streamError };
    },
    normalizeProviderError(error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  };
}

test('buildDirectByokProviderOptions maps 5 reasoning levels cleanly across OpenAI, Anthropic, and Gemini 2.5 vs 3+', () => {
  const defaultOpts = buildDirectByokProviderOptions('openai', 'gpt-5.6-sol', 'none', 0.7, 1000);
  assert.equal(defaultOpts.providerOptions, undefined);
  assert.equal(defaultOpts.temperature, 0.7);

  const openaiXHigh = buildDirectByokProviderOptions('openai', 'gpt-5.6-sol', 'xhigh', 0.7, 1000);
  assert.deepEqual(openaiXHigh.providerOptions, {
    openai: { reasoningEffort: 'xhigh', reasoningSummary: 'auto' }
  });
  assert.equal(openaiXHigh.temperature, undefined);

  const anthropicAdaptive = buildDirectByokProviderOptions('anthropic', 'claude-opus-4-7', 'xhigh', 0.5, 2000);
  assert.deepEqual(anthropicAdaptive.providerOptions, {
    anthropic: { thinking: { type: 'adaptive' }, effort: 'xhigh' }
  });
  assert.equal(anthropicAdaptive.temperature, undefined);

  const anthropicLegacy = buildDirectByokProviderOptions('anthropic', 'claude-sonnet-4-5', 'medium', 0.5, 2000);
  assert.deepEqual(anthropicLegacy.providerOptions, {
    anthropic: { thinking: { type: 'enabled', budgetTokens: 8192 } }
  });
  assert.equal(anthropicLegacy.temperature, undefined);
  assert.equal(anthropicLegacy.maxOutputTokens, 8192 + 4096);

  const gemini25 = buildDirectByokProviderOptions('google', 'gemini-2.5-pro', 'high', 0.4, 2000);
  assert.deepEqual(gemini25.providerOptions, {
    google: { thinkingConfig: { thinkingBudget: 16384, includeThoughts: true } }
  });

  const gemini3 = buildDirectByokProviderOptions('google', 'gemini-3.6-flash', 'xhigh', 0.4, 2000);
  assert.deepEqual(gemini3.providerOptions, {
    google: { thinkingConfig: { thinkingLevel: 'xhigh', includeThoughts: true } }
  });
});

test('createDirectByokTransport streams v3 OpenAI Responses SSE and retries without local tools on mixed-tool rejection', async () => {
  let requestCount = 0;
  const seenBodies: Array<Record<string, unknown>> = [];

  const fakeFetch: typeof fetch = (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    requestCount += 1;
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    seenBodies.push(body);

    if (requestCount === 1) {
      return new Response(
        JSON.stringify({
          error: {
            message: 'web_search and function calling tools cannot be used together for this model.'
          }
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    }

    const sseBody = [
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","model":"gpt-4o","created_at":1700000000}}\n\n',
      'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"id":"msg_1","type":"message","role":"assistant","content":[]}}\n\n',
      'event: response.content_part.added\ndata: {"type":"response.content_part.added","item_id":"msg_1","output_index":0,"content_index":0,"part":{"type":"output_text","text":""}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"msg_1","output_index":0,"content_index":0,"delta":"Hello BYOK!"}\n\n',
      'event: response.output_text.done\ndata: {"type":"response.output_text.done","item_id":"msg_1","output_index":0,"content_index":0,"text":"Hello BYOK!"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","model":"gpt-4o","usage":{"input_tokens":10,"output_tokens":3,"total_tokens":13}}}\n\n'
    ].join('');

    return new Response(sseBody, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  }) as typeof fetch;

  const transport = createDirectByokTransport({
    getApiKey: () => 'sk-openai-test',
    aiHelpers: createAiHelpers(),
    fetchFn: fakeFetch
  });

  const deltas: string[] = [];
  const events: Array<{ type: string; active?: boolean }> = [];
  const result = await transport.streamChatCompletion({
    apiKey: 'sk-openai-test',
    model: 'openai:gpt-4o',
    promptText: 'Hi',
    messages: [{ role: 'user', content: 'Hi' }],
    enableWebSearch: true,
    tools: {
      fetch_web_page: tool({
        description: 'Fetch web page',
        inputSchema: z.object({ url: z.string() })
      })
    },
    signal: new AbortController().signal,
    injectDateSystemMessage: false,
    traceLabel: 'test',
    onEvent: (event) => events.push(event),
    onDelta: ({ fullText }) => deltas.push(fullText)
  });

  assert.equal(requestCount, 2);
  assert.equal(result.text, 'Hello BYOK!');
  assert.equal(deltas.at(-1), 'Hello BYOK!');
  assert.equal(events.some((e) => e.type === 'web-search' && e.active === true), true);
  assert.equal(Array.isArray(seenBodies[0]?.tools), true);
  assert.equal((seenBodies[0]?.tools as Array<{ type?: string }>).some((t) => t.type === 'function'), true);
  assert.equal((seenBodies[1]?.tools as Array<{ type?: string }>).some((t) => t.type === 'function'), false);
});

test('transcribeAudioWithOpenAi posts multipart FormData to OpenAI audio transcriptions endpoint', async () => {
  let seenAuth = '';
  let seenUrl = '';
  let seenModel = '';

  const fakeFetch: typeof fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seenUrl = String(input);
    const headers = init?.headers as Record<string, string>;
    seenAuth = headers.Authorization;
    const form = init?.body as FormData;
    seenModel = String(form.get('model'));
    return new Response(JSON.stringify({ text: 'transcribed hello' }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }) as typeof fetch;

  const text = await transcribeAudioWithOpenAi(
    'sk-openai-voice',
    new Uint8Array([1, 2, 3]).buffer,
    'openai/whisper-1',
    fakeFetch
  );

  assert.equal(seenUrl, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(seenAuth, 'Bearer sk-openai-voice');
  assert.equal(seenModel, 'whisper-1');
  assert.equal(text, 'transcribed hello');
});

test('createDirectByokTransport streams Google Gemini with native googleSearch and activeTools without crashing', async () => {
  let seenBody: Record<string, unknown> = {};

  const fakeFetch: typeof fetch = (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seenBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    const sseBody = [
      'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Gemini search ok"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":3,"totalTokenCount":8}}\n\n'
    ].join('');
    return new Response(sseBody, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  }) as typeof fetch;

  const transport = createDirectByokTransport({
    getApiKey: () => 'AIza-google-test',
    aiHelpers: createAiHelpers(),
    fetchFn: fakeFetch
  });

  const result = await transport.streamChatCompletion({
    apiKey: 'AIza-google-test',
    model: 'google:gemini-2.5-flash',
    promptText: 'Latest news',
    messages: [{ role: 'user', content: 'Latest news' }],
    enableWebSearch: true,
    tools: {
      fetch_web_page: tool({
        description: 'Fetch web page',
        inputSchema: z.object({ url: z.string() })
      })
    },
    activeTools: ['fetch_web_page'],
    signal: new AbortController().signal,
    injectDateSystemMessage: false,
    traceLabel: 'test-google',
    onEvent: () => undefined,
    onDelta: () => undefined
  });

  assert.equal(result.text, 'Gemini search ok');
  const tools = Array.isArray(seenBody.tools) ? (seenBody.tools as Array<Record<string, unknown>>) : [];
  assert.equal(tools.some((t) => 'googleSearch' in t), true);
});

test('buildDirectByokProviderOptions enables cacheControl only for Anthropic across reasoning modes', () => {
  const anthropicDefault = buildDirectByokProviderOptions('anthropic', 'claude-sonnet-4-5', 'none', 0.5, 2000, true);
  assert.deepEqual(anthropicDefault.providerOptions, {
    anthropic: { cacheControl: { type: 'ephemeral' } }
  });
  assert.equal(anthropicDefault.temperature, 0.5);

  const anthropicAdaptive = buildDirectByokProviderOptions('anthropic', 'claude-opus-4-7', 'high', 0.5, 2000, true);
  assert.deepEqual(anthropicAdaptive.providerOptions, {
    anthropic: {
      thinking: { type: 'adaptive' },
      effort: 'high',
      cacheControl: { type: 'ephemeral' }
    }
  });
  assert.equal(anthropicAdaptive.temperature, undefined);

  const anthropicLegacy = buildDirectByokProviderOptions('anthropic', 'claude-sonnet-4-5', 'medium', 0.5, 2000, true);
  assert.deepEqual(anthropicLegacy.providerOptions, {
    anthropic: {
      thinking: { type: 'enabled', budgetTokens: 8192 },
      cacheControl: { type: 'ephemeral' }
    }
  });

  const anthropicDisabled = buildDirectByokProviderOptions('anthropic', 'claude-sonnet-4-5', 'none', 0.5, 2000, false);
  assert.equal(anthropicDisabled.providerOptions, undefined);

  const openaiOpts = buildDirectByokProviderOptions('openai', 'gpt-5.6-sol', 'none', 0.7, 1000, true);
  assert.equal(openaiOpts.providerOptions, undefined);

  const googleOpts = buildDirectByokProviderOptions('google', 'gemini-2.5-pro', 'none', 0.4, 2000, true);
  assert.equal(googleOpts.providerOptions, undefined);
});

test('createDirectByokTransport serializes Anthropic cache_control only when enablePromptCaching is true', async () => {
  const seenBodies: Array<Record<string, unknown>> = [];

  const fakeFetch: typeof fetch = (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seenBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
    const sseBody = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-sonnet-4-5","content":[],"usage":{"input_tokens":5,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Cached reply"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":2}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n'
    ].join('');
    return new Response(sseBody, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  }) as typeof fetch;

  const transport = createDirectByokTransport({
    getApiKey: () => 'sk-ant-test',
    aiHelpers: createAiHelpers(),
    fetchFn: fakeFetch
  });

  await transport.streamChatCompletion({
    apiKey: 'sk-ant-test',
    model: 'anthropic:claude-sonnet-4-5',
    promptText: 'Hello',
    messages: [{ role: 'user', content: 'Hello' }],
    enableWebSearch: false,
    enablePromptCaching: true,
    signal: new AbortController().signal,
    injectDateSystemMessage: false,
    traceLabel: 'test-anthropic-cache-on',
    onEvent: () => undefined,
    onDelta: () => undefined
  });

  await transport.streamChatCompletion({
    apiKey: 'sk-ant-test',
    model: 'anthropic:claude-sonnet-4-5',
    promptText: 'Hello',
    messages: [{ role: 'user', content: 'Hello' }],
    enableWebSearch: false,
    enablePromptCaching: false,
    signal: new AbortController().signal,
    injectDateSystemMessage: false,
    traceLabel: 'test-anthropic-cache-off',
    onEvent: () => undefined,
    onDelta: () => undefined
  });

  assert.equal(seenBodies.length, 2);
  assert.deepEqual(seenBodies[0].cache_control, { type: 'ephemeral' });
  assert.equal('cache_control' in seenBodies[1], false);
});
