const test = require('node:test');
const assert = require('node:assert/strict');

const {
  consumeFullStream,
  normalizeMessages,
  normalizeProviderError,
  isRetryableProviderError,
  buildCurrentDateSystemMessage,
  prependDateSystemMessage,
  maybePrependDateSystemMessage,
  buildRequestMessages,
  buildRequestPayload,
  buildOpenRouterHttpErrorMessage,
  buildPlugins,
  isGoogleOrGeminiModel,
  isAnthropicOpenRouterModel,
  buildProviderExtraBody,
  transcribeAudio
} = require('../ai-provider-client');

test('normalizeMessages keeps valid roles and trims content', () => {
  const messages = normalizeMessages([
    { role: 'user', content: ' hello ' },
    { role: 'assistant', content: 'world' },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'tool-1', toolName: 'fetch_web_page', output: { type: 'json', value: { ok: true } } }] },
    { role: 'system', content: '' },
    null
  ]);

  assert.deepEqual(messages, [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'world' },
    {
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 'tool-1', toolName: 'fetch_web_page', output: { type: 'json', value: { ok: true } } }]
    }
  ]);
});

test('normalizeMessages converts legacy image_url parts to AI SDK image parts', () => {
  const messages = normalizeMessages([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'describe this' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } }
      ]
    }
  ]);

  assert.deepEqual(messages, [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'describe this' },
        { type: 'image', image: 'data:image/png;base64,abc' }
      ]
    }
  ]);
});

test('normalizeMessages converts legacy file_data parts to AI SDK file parts', () => {
  const messages = normalizeMessages([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'read this' },
        { type: 'file', file: { file_data: 'data:application/pdf;base64,abc', filename: 'doc.pdf' } }
      ]
    }
  ]);

  assert.deepEqual(messages, [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'read this' },
        { type: 'file', data: 'data:application/pdf;base64,abc', mimeType: 'application/pdf', mediaType: 'application/pdf', filename: 'doc.pdf' }
      ]
    }
  ]);
});

test('buildOpenRouterHttpErrorMessage prefers structured error message', () => {
  const message = buildOpenRouterHttpErrorMessage(401, JSON.stringify({ error: { message: 'Invalid API key' } }));
  assert.equal(message, 'OpenRouter error 401: Invalid API key');
});

test('buildOpenRouterHttpErrorMessage falls back to status only', () => {
  const message = buildOpenRouterHttpErrorMessage(429, '');
  assert.equal(message, 'OpenRouter error 429');
});

test('isRetryableProviderError returns true for provider_unavailable stream failures', () => {
  const retryable = isRetryableProviderError({
    code: 502,
    message: 'Stream ended before a terminal response event',
    metadata: { error_type: 'provider_unavailable' }
  });

  assert.equal(retryable, true);
});

test('normalizeProviderError preserves retryable provider metadata', () => {
  const error = normalizeProviderError({
    code: 502,
    message: 'Stream ended before a terminal response event',
    metadata: { error_type: 'provider_unavailable' }
  });

  assert.equal(error.message, 'Stream ended before a terminal response event');
  assert.equal(error.code, 502);
  assert.deepEqual(error.metadata, { error_type: 'provider_unavailable' });
  assert.equal(error.retryable, true);
});

test('buildPlugins includes auto-router and web plugin when requested', () => {
  const plugins = buildPlugins({
    allowedModels: ['model/a', 'model/b'],
    enableWebSearch: true,
    webPluginOptions: null
  });

  assert.deepEqual(plugins, [
    { id: 'auto-router', allowed_models: ['model/a', 'model/b'] },
    { id: 'web', engine: 'exa' }
  ]);
});

test('buildPlugins merges custom web plugin options', () => {
  const plugins = buildPlugins({
    allowedModels: null,
    enableWebSearch: true,
    webPluginOptions: { max_results: 1 }
  });

  assert.deepEqual(plugins, [
    { id: 'web', engine: 'exa', max_results: 1 }
  ]);
});

test('buildPlugins returns undefined when no plugins are enabled', () => {
  const plugins = buildPlugins({
    allowedModels: null,
    enableWebSearch: false,
    webPluginOptions: null
  });

  assert.equal(plugins, undefined);
});

test('buildCurrentDateSystemMessage creates a stable date-only system message', () => {
  const first = buildCurrentDateSystemMessage();
  const second = buildCurrentDateSystemMessage();
  assert.equal(first.role, 'system');
  assert.match(first.content, /^Current date: \d{4}-\d{2}-\d{2}\.$/);
  assert.equal(first.content, second.content);
});

test('prependDateSystemMessage prepends date system prompt', () => {
  const messages = prependDateSystemMessage([{ role: 'user', content: 'hello' }]);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
});

test('maybePrependDateSystemMessage injects only when enabled', () => {
  const base = [{ role: 'user', content: 'hello' }];
  const injected = maybePrependDateSystemMessage(base, true);
  const untouched = maybePrependDateSystemMessage(base, false);

  assert.equal(injected[0].role, 'system');
  assert.deepEqual(untouched, base);
});

test('maybePrependDateSystemMessage does not duplicate existing system message', () => {
  const base = [
    { role: 'system', content: buildCurrentDateSystemMessage().content },
    { role: 'user', content: 'hello' }
  ];
  const result = maybePrependDateSystemMessage(base, true);
  assert.deepEqual(result, base);
});

test('maybePrependDateSystemMessage still injects date when only non-date system exists', () => {
  const base = [
    { role: 'system', content: 'existing system' },
    { role: 'user', content: 'hello' }
  ];
  const result = maybePrependDateSystemMessage(base, true);
  assert.equal(result[0].role, 'system');
  assert.match(result[0].content, /^Current date: \d{4}-\d{2}-\d{2}\./);
  assert.deepEqual(result.slice(1), base);
});

test('buildRequestMessages appends attachments and injects date context', () => {
  const result = buildRequestMessages({
    promptText: 'describe this',
    messages: [{ role: 'user', content: 'describe this' }],
    attachments: [{ type: 'image', image: 'data:image/png;base64,abc' }],
    injectDateSystemMessage: true
  });

  assert.equal(result[0].role, 'system');
  assert.equal(result[1].role, 'user');
  assert.ok(Array.isArray(result[1].content));
  assert.equal(result[1].content[1].type, 'image');
});

test('buildRequestPayload moves system content into system option', () => {
  const result = buildRequestPayload({
    promptText: 'hello',
    messages: [
      { role: 'system', content: 'Base instructions' },
      { role: 'user', content: 'hello' }
    ],
    attachments: [],
    injectDateSystemMessage: true
  });

  assert.match(result.system, /^Current date: \d{4}-\d{2}-\d{2}\./);
  assert.match(result.system, /Base instructions/);
  assert.deepEqual(result.messages, [
    { role: 'user', content: 'hello' }
  ]);
});

test('consumeFullStream preserves accumulated text across non-text events', async () => {
  const deltas = [];
  const events = [];
  const result = await consumeFullStream({
    result: {
      fullStream: (async function* fullStream() {
        yield { type: 'text-delta', text: 'Hello' };
        yield { type: 'reasoning-delta', text: 'checking context' };
        yield { type: 'text-delta', text: ' world' };
      }())
    },
    onDelta: (payload) => deltas.push(payload.fullText),
    onEvent: (event) => events.push(event),
    enableWebSearch: false
  });

  assert.equal(result.streamError, null);
  assert.equal(result.fullText, 'Hello world');
  assert.deepEqual(deltas, [
    'Hello',
    'Hello world'
  ]);
  assert.equal(events.some((event) => event.type === 'reasoning-delta' && event.text === 'checking context'), true);
});

test('consumeFullStream preserves error parts when web search is enabled', async () => {
  const result = await consumeFullStream({
    result: {
      fullStream: (async function* fullStream() {
        yield { type: 'response-metadata' };
        yield { type: 'error', error: new Error('search failed') };
      }())
    },
    onDelta: () => {},
    enableWebSearch: true
  });

  assert.equal(result.fullText, '');
  assert.match(result.streamError?.message ?? '', /search failed/);
});

/** Enabling a capability is not evidence that the provider executed a search. */
test('consumeFullStream never infers search execution from metadata with Web Access enabled', async () => {
  const events = [];
  await consumeFullStream({
    result: {
      /** Replay the smallest stream that previously displayed a false search status. */
      fullStream: (async function* metadataOnlyStream() {
        yield { type: 'response-metadata' };
      }())
    },
    enableWebSearch: true,
    /** Capture only externally visible lifecycle events. */
    onEvent(event) { events.push(event); }
  });
  assert.equal(events.some((event) => event.statusText === 'Running web search...'), false);
});

/** Search activity must end on errors, terminal events and an exhausted transport. */
test('consumeFullStream clears confirmed search activity on all stream endings', async () => {
  for (const ending of [
    { type: 'error', error: new Error('connection lost') },
    { type: 'finish', finishReason: 'stop' },
    { type: 'finish-step', finishReason: 'stop' },
    null
  ]) {
    const events = [];
    await consumeFullStream({
      result: {
        /** Replay a native search that terminates without its own completion event. */
        fullStream: (async function* interruptedSearchStream() {
          yield { type: 'raw', rawValue: { type: 'response.web_search_call.searching', item_id: 'ws1' } };
          if (ending) yield ending;
        }())
      },
      /** Record activity transitions independently of other stream events. */
      onEvent(event) { if (event.type === 'web-search') events.push(event); }
    });
    assert.deepEqual(events, [{ type: 'web-search', active: true }, { type: 'web-search', active: false }]);
  }
});

test('consumeFullStream does not log step and tool trace events outside debug mode', async () => {
  const recordedLogs = [];
  const originalConsoleLog = console.log;
  const originalDebugFlag = process.env.IS_DEBUG_LOG;
  console.log = (...args) => {
    recordedLogs.push(args.join(' '));
  };

  try {
    process.env.IS_DEBUG_LOG = 'false';
    await consumeFullStream({
      result: {
        fullStream: (async function* fullStream() {
          yield { type: 'start-step' };
          yield {
            type: 'tool-call',
            toolName: 'fetch_web_page',
            input: { url: 'https://example.com' }
          };
          yield {
            type: 'tool-result',
            toolName: 'fetch_web_page',
            output: { status: 'success', title: 'Example Domain' }
          };
          yield { type: 'text-delta', text: 'Summary text' };
          yield { type: 'finish-step', finishReason: 'stop' };
          yield { type: 'finish', finishReason: 'stop' };
        }())
      },
      onDelta: () => {},
      enableWebSearch: false,
      traceLabel: 'conv=test turn=1'
    });
  } finally {
    console.log = originalConsoleLog;
    process.env.IS_DEBUG_LOG = originalDebugFlag;
  }

  assert.equal(recordedLogs.length, 0);
});

test('consumeFullStream logs step and tool trace events in debug mode', async () => {
  const recordedLogs = [];
  const originalConsoleLog = console.log;
  const originalDebugFlag = process.env.IS_DEBUG_LOG;
  console.log = (...args) => {
    recordedLogs.push(args.join(' '));
  };

  try {
    process.env.IS_DEBUG_LOG = 'true';
    await consumeFullStream({
      result: {
        fullStream: (async function* fullStream() {
          yield { type: 'start-step' };
          yield {
            type: 'tool-call',
            toolName: 'fetch_web_page',
            input: { url: 'https://example.com' }
          };
          yield {
            type: 'tool-result',
            toolName: 'fetch_web_page',
            output: { status: 'success', title: 'Example Domain' }
          };
          yield { type: 'text-delta', text: 'Summary text' };
          yield { type: 'finish-step', finishReason: 'stop' };
          yield { type: 'finish', finishReason: 'stop' };
        }())
      },
      onDelta: () => {},
      enableWebSearch: false,
      traceLabel: 'conv=test turn=1'
    });
  } finally {
    console.log = originalConsoleLog;
    process.env.IS_DEBUG_LOG = originalDebugFlag;
  }

  assert.ok(recordedLogs.some((line) => line.includes('[AI Trace] conv=test turn=1 step-start #1')));
  assert.ok(recordedLogs.some((line) => line.includes('tool-call step=1 name=fetch_web_page')));
  assert.ok(recordedLogs.some((line) => line.includes('tool-result step=1 name=fetch_web_page')));
  assert.ok(recordedLogs.some((line) => line.includes('step-finish #1 reason=stop text=12 toolCalls=1 toolResults=1 toolErrors=0')));
  assert.ok(recordedLogs.some((line) => line.includes('finish reason=stop')));
});

test('buildProviderExtraBody appends cost_quality_tradeoff when it is valid', () => {
  const extraWithTradeoff = buildProviderExtraBody({
    fallbackModels: null,
    allowedModels: null,
    enableWebSearch: false,
    costQualityTradeoff: 5
  });
  assert.equal(extraWithTradeoff.cost_quality_tradeoff, 5);

  const extraWithoutTradeoff = buildProviderExtraBody({
    fallbackModels: null,
    allowedModels: null,
    enableWebSearch: false,
    costQualityTradeoff: null
  });
  assert.equal('cost_quality_tradeoff' in extraWithoutTradeoff, false);

  const extraWithInvalidTradeoff = buildProviderExtraBody({
    fallbackModels: null,
    allowedModels: null,
    enableWebSearch: false,
    costQualityTradeoff: 12
  });
  assert.equal('cost_quality_tradeoff' in extraWithInvalidTradeoff, false);
});

test('isGoogleOrGeminiModel detects Google and Gemini providers', () => {
  assert.equal(isGoogleOrGeminiModel('google/gemini-2.5-flash'), true);
  assert.equal(isGoogleOrGeminiModel('google/gemini-2.5-pro'), true);
  assert.equal(isGoogleOrGeminiModel('google/palm-2'), true);
  assert.equal(isGoogleOrGeminiModel('openai/gpt-4o'), false);
  assert.equal(isGoogleOrGeminiModel(null), false);
});

test('buildProviderExtraBody appends reasoning effort when valid and omits when none', () => {
  const extraWithReasoning = buildProviderExtraBody({
    fallbackModels: null,
    allowedModels: null,
    enableWebSearch: false,
    reasoningEffort: 'low'
  });
  assert.deepEqual(extraWithReasoning.reasoning, { effort: 'low', enabled: true });

  const extraWithoutReasoning = buildProviderExtraBody({
    fallbackModels: null,
    allowedModels: null,
    enableWebSearch: false,
    reasoningEffort: null
  });
  assert.equal('reasoning' in extraWithoutReasoning, false);

  const extraWithNoneReasoning = buildProviderExtraBody({
    fallbackModels: null,
    allowedModels: null,
    enableWebSearch: false,
    reasoningEffort: 'none',
    model: 'google/gemini-2.5-flash'
  });
  assert.equal('reasoning' in extraWithNoneReasoning, false);
});

/**
 * Test case for consumeFullStream throttling of reasoning-delta updates.
 */
test('consumeFullStream throttles reasoning-delta updates to at least 250ms apart', async () => {
  const events = [];
  await consumeFullStream({
    result: {
      fullStream: (async function* fullStream() {
        yield { type: 'reasoning-delta', text: 'first' };
        yield { type: 'reasoning-delta', text: 'second' };
        await new Promise((resolve) => setTimeout(resolve, 300));
        yield { type: 'reasoning-delta', text: 'third' };
      }())
    },
    onEvent: (event) => events.push(event),
    enableWebSearch: false
  });

  assert.deepEqual(events.map((event) => event.text), [
    'first',
    'third'
  ]);
});

test('transcribeAudio sends requested model to OpenRouter API', async () => {
  const originalFetch = globalThis.fetch;
  let capturedBody = null;

  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/audio/transcriptions');
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({ text: 'transcribed text' })
    };
  };

  try {
    const dummyBuffer = new ArrayBuffer(8);
    const resultDefault = await transcribeAudio('test-api-key', dummyBuffer);
    assert.equal(resultDefault, 'transcribed text');
    assert.equal(capturedBody.model, 'openai/whisper-1');

    const resultCustom = await transcribeAudio('test-api-key', dummyBuffer, 'custom/whisper-v2');
    assert.equal(resultCustom, 'transcribed text');
    assert.equal(capturedBody.model, 'custom/whisper-v2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('isAnthropicOpenRouterModel matches direct Anthropic models and Anthropic-only auto-router allowlists', () => {
  assert.equal(isAnthropicOpenRouterModel('anthropic/claude-sonnet-4.5', null), true);
  assert.equal(isAnthropicOpenRouterModel('ANTHROPIC/claude-opus-4', []), true);
  assert.equal(isAnthropicOpenRouterModel('openrouter/auto', ['anthropic/*']), true);
  assert.equal(isAnthropicOpenRouterModel('openrouter/auto', ['anthropic/claude-sonnet-4.5', 'anthropic/claude-haiku-4.5']), true);
  assert.equal(isAnthropicOpenRouterModel('openrouter/auto', ['anthropic/*', 'openai/*']), false);
  assert.equal(isAnthropicOpenRouterModel('openai/gpt-4o', null), false);
  assert.equal(isAnthropicOpenRouterModel('google/gemini-2.5-pro', undefined), false);
});

test('buildProviderExtraBody sets cache_control only for Anthropic models when enablePromptCaching is true', () => {
  assert.deepEqual(
    buildProviderExtraBody({
      model: 'anthropic/claude-sonnet-4.5',
      enablePromptCaching: true
    }),
    { cache_control: { type: 'ephemeral' } }
  );
  assert.deepEqual(
    buildProviderExtraBody({
      model: 'openrouter/auto',
      allowedModels: ['anthropic/*'],
      enablePromptCaching: true
    }),
    {
      plugins: [{ id: 'auto-router', allowed_models: ['anthropic/*'] }],
      cache_control: { type: 'ephemeral' }
    }
  );
  assert.deepEqual(
    buildProviderExtraBody({
      model: 'anthropic/claude-sonnet-4.5',
      enablePromptCaching: false
    }),
    {}
  );
  assert.deepEqual(
    buildProviderExtraBody({
      model: 'openai/gpt-4o',
      enablePromptCaching: true
    }),
    {}
  );
  assert.deepEqual(
    buildProviderExtraBody({
      model: 'openrouter/auto',
      allowedModels: ['anthropic/*', 'openai/*'],
      enablePromptCaching: true
    }),
    {
      plugins: [{ id: 'auto-router', allowed_models: ['anthropic/*', 'openai/*'] }]
    }
  );
});
