const test = require('node:test');
const assert = require('node:assert/strict');
const { streamText } = require('ai');

const {
  translatePromptToResponsesInput,
  translateToolsToResponsesFormat,
  parseSseEvents,
    ChatGptLanguageModel,
  createChatGptProvider
} = require('../chatgpt-ai-provider');

const {
  formatModelDisplayName,
  normalizeModelsPayload,
  fetchDiscoveredModels
} = require('../chatgpt-model-catalog');

const {
  streamChatCompletion,
  generateChatCompletion
} = require('../ai-provider-client');

test('translatePromptToResponsesInput translates system, user, image, and tool messages', () => {
  const prompt = [
    { role: 'system', content: 'You are an assistant.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Analyze this image.' },
        {
          type: 'file',
          mimeType: 'image/png',
          data: Buffer.from('fake-image-bytes')
        },
        {
          type: 'file',
          mimeType: 'application/pdf',
          filename: 'report.pdf',
          data: 'base64pdfcontent'
        }
      ]
    },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Calling tool.' },
        {
          type: 'tool-call',
          toolCallId: 'call-1',
          toolName: 'search_web',
          input: { query: 'PromptCatcher' }
        }
      ]
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call-1',
          result: { answer: 'PromptCatcher is an open-source app' }
        }
      ]
    }
  ];

  const items = translatePromptToResponsesInput(prompt);

  assert.equal(items.length, 5);
  assert.equal(items[0].role, 'developer');
  assert.equal(items[0].content, 'You are an assistant.');

  assert.equal(items[1].role, 'user');
  assert.equal(items[1].content[0].type, 'input_text');
  assert.equal(items[1].content[1].type, 'input_image');
  assert.ok(items[1].content[1].image_url.startsWith('data:image/png;base64,'));
  assert.equal(items[1].content[2].type, 'input_file');
  assert.equal(items[1].content[2].filename, 'report.pdf');

  assert.equal(items[2].role, 'assistant');
  assert.equal(items[2].content[0].type, 'output_text');
  assert.equal(items[3].type, 'function_call');
  assert.equal(items[3].name, 'search_web');

  assert.equal(items[4].type, 'function_call_output');
  assert.equal(items[4].call_id, 'call-1');
});

test('translateToolsToResponsesFormat includes function tools and native web search', () => {
  const tools = [
    {
      type: 'function',
      name: 'get_weather',
      description: 'Get weather for a city',
      parameters: { type: 'object', properties: { city: { type: 'string' } } }
    }
  ];

  const translated = translateToolsToResponsesFormat(tools, true);
  assert.equal(translated.length, 2);
  assert.equal(translated[0].type, 'web_search_preview');
  assert.equal(translated[1].type, 'function');
  assert.equal(translated[1].name, 'get_weather');
});

test('parseSseEvents splits multi-line SSE events accurately', () => {
  const payload = 'event: response.output_text.delta\ndata: {"delta":"Hello "}\n\nevent: response.output_text.delta\ndata: {"delta":"World"}\n\n';
  const { events, rest } = parseSseEvents(payload);

  assert.equal(events.length, 2);
  assert.equal(events[0].type, 'response.output_text.delta');
  assert.equal(events[0].data.delta, 'Hello ');
  assert.equal(events[1].data.delta, 'World');
  assert.equal(rest, '');
});

test('ChatGptLanguageModel streams text deltas and finish event', async () => {
  const sseChunks = [
    'event: response.output_text.delta\ndata: {"delta":"Hi "}\n\n',
    'event: response.output_text.delta\ndata: {"delta":"there!"}\n\n',
    'event: response.completed\ndata: {"response":{"status":"completed","usage":{"input_tokens":5,"output_tokens":2,"total_tokens":7}}}\n\n'
  ];

  const mockFetch = async () => {
    let index = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (index < sseChunks.length) {
          controller.enqueue(new TextEncoder().encode(sseChunks[index]));
          index += 1;
        } else {
          controller.close();
        }
      }
    });

    return {
      ok: true,
      status: 200,
      body: stream
    };
  };

  const provider = createChatGptProvider({
    getAccessToken: async () => 'test-token',
    fetchFn: mockFetch
  });

  const model = provider('gpt-4o');
  const result = streamText({
    model,
    prompt: 'Hello!'
  });

  let text = '';
  for await (const chunk of result.textStream) {
    text += chunk;
  }

  assert.equal(text, 'Hi there!');
  const usage = await result.usage;
  assert.equal(usage.totalTokens, 7);
});

test('normalizeModelsPayload preserves server-provided display_name and filters non-list models', () => {
  const rawPayload = {
    models: [
      { slug: 'chatgpt-plan-model-a', display_name: 'ChatGPT Plus Intelligence', visibility: 'list', supported_features: ['web_search'] },
      { slug: 'internal-experimental', visibility: 'hidden' },
      { slug: 'agent-model-b', display_name: 'ChatGPT Pro Deep Reasoning', visibility: 'list' }
    ]
  };

  const models = normalizeModelsPayload(rawPayload);
  assert.equal(models.length, 2);
  assert.equal(models[0].slug, 'chatgpt-plan-model-a');
  assert.equal(models[0].displayName, 'ChatGPT Plus Intelligence');
  assert.deepEqual(models[0].supportedFeatures, ['web_search']);
  assert.equal(models[1].slug, 'agent-model-b');
  assert.equal(models[1].displayName, 'ChatGPT Pro Deep Reasoning');
});

test('streamChatCompletion routes chatgpt: prefixed models through ChatGPT provider', async () => {
  const sseChunks = [
    'event: response.output_text.delta\ndata: {"delta":"Streaming from ChatGPT"}\n\n',
    'event: response.completed\ndata: {"response":{"status":"completed","usage":{"input_tokens":10,"output_tokens":4,"total_tokens":14}}}\n\n'
  ];

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    let index = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (index < sseChunks.length) {
          controller.enqueue(new TextEncoder().encode(sseChunks[index]));
          index += 1;
        } else {
          controller.close();
        }
      }
    });

    return {
      ok: true,
      status: 200,
      body: stream
    };
  };

  try {
    let accumulated = '';
    const result = await streamChatCompletion({
      apiKey: 'chatgpt-oauth-access-token',
      model: 'chatgpt:gpt-4o',
      promptText: 'Hello',
      onDelta: (payload) => {
        accumulated += payload?.delta || '';
      }
    });

    assert.equal(result.text, 'Streaming from ChatGPT');
    assert.equal(accumulated, 'Streaming from ChatGPT');
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('formatModelDisplayName dynamically formats slugs without hardcoded assumptions', () => {
  assert.equal(formatModelDisplayName('chatgpt-advanced-reasoning'), 'Chatgpt Advanced Reasoning');
  assert.equal(formatModelDisplayName('agent-preview-pro'), 'Agent Preview Pro');
  assert.equal(formatModelDisplayName('custom_interactive_model'), 'Custom Interactive Model');
});

test('fetchDiscoveredModels retrieves and parses models payload', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      models: [
        { slug: 'gpt-4o', visibility: 'list', supported_features: ['web_search'] }
      ]
    })
  });

  const models = await fetchDiscoveredModels({
    accessToken: 'test-token',
    fetchFn: mockFetch
  });

  assert.equal(models.length, 1);
  assert.equal(models[0].slug, 'gpt-4o');
});

test('generateChatCompletion routes chatgpt: prefixed models', async () => {
  const sseChunks = [
    'event: response.output_text.delta\ndata: {"delta":"Non-streaming response"}\n\n',
    'event: response.completed\ndata: {"response":{"status":"completed","usage":{"input_tokens":5,"output_tokens":3,"total_tokens":8}}}\n\n'
  ];

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    let index = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (index < sseChunks.length) {
          controller.enqueue(new TextEncoder().encode(sseChunks[index]));
          index += 1;
        } else {
          controller.close();
        }
      }
    });

    return {
      ok: true,
      status: 200,
      body: stream
    };
  };

  try {
    const result = await generateChatCompletion({
      apiKey: 'chatgpt-oauth-access-token',
      model: 'chatgpt:gpt-4o',
      promptText: 'Hello'
    });

    assert.equal(result.text, 'Non-streaming response');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ChatGptLanguageModel metadata verification', () => {
  const lm = new ChatGptLanguageModel('gpt-4o', { getAccessToken: async () => 't' });
  assert.equal(lm.specificationVersion, 'v3');
  assert.equal(lm.provider, 'chatgpt');
});
