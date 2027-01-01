const test = require('node:test');
const assert = require('node:assert/strict');
const { streamText, tool, jsonSchema, stepCountIs } = require('ai');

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
} = require('../../dist/electron/electron/chatgpt-account-manager');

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
  assert.equal(translated[0].type, 'web_search');
  assert.equal(translated[1].type, 'namespace');
  assert.equal(translated[1].name, 'actionsight');
  assert.equal(translated[1].tools[0].type, 'function');
  assert.equal(translated[1].tools[0].name, 'get_weather');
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

/** Emulate the restricted ChatGPT route rather than accepting arbitrary request bodies. */
function createRestrictedResponsesFetch(requests) {
  /** Reject forbidden fields with the same admission error shape as the live service. */
  return async function fetchRestrictedResponses(_url, init) {
    const body = JSON.parse(init.body);
    requests.push(body);
    const unsupportedFields = [
      'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata',
      'moderation', 'multi_agent', 'prompt', 'prompt_cache_retention', 'safety_identifier',
      'temperature', 'top_logprobs', 'top_p', 'truncation', 'user', 'previous_response_id'
    ];
    const field = unsupportedFields.find((name) => Object.hasOwn(body, name));
    if (field) return new Response(JSON.stringify({ detail: `Unsupported parameter: ${field}` }), { status: 400 });
    for (const [index, item] of body.input.entries()) {
      if (!Array.isArray(item.content)) continue;
      const partIndex = item.content.findIndex((part) => Object.hasOwn(part, 'mime_type'));
      if (partIndex >= 0) {
        const param = `input[${index}].content[${partIndex}].mime_type`;
        return new Response(JSON.stringify({ error: { message: `Unknown parameter: '${param}'.`, type: 'invalid_request_error', param, code: 'unknown_parameter' } }), { status: 400 });
      }
    }
    const unsupportedTool = body.tools?.find((tool) => !['web_search', 'namespace'].includes(tool.type));
    if (unsupportedTool) return new Response(JSON.stringify({ detail: `Unsupported tool type: ${unsupportedTool.type}` }), { status: 400 });
    return new Response('event: response.output_text.delta\ndata: {"delta":"Accepted"}\n\nevent: response.completed\ndata: {"response":{"usage":{"input_tokens":1,"output_tokens":1}}}\n\n', {
      headers: { 'Content-Type': 'text/event-stream' }
    });
  };
}

/** App-level generation settings must never leak into the restricted inference body. */
test('ChatGPT streaming and auxiliary generation omit unsupported sampling and token limits', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = createRestrictedResponsesFetch(requests);
  try {
    const settings = { apiKey: 'test-oauth-token', model: 'chatgpt:gpt-5.6-luna', promptText: 'Hello', temperature: 0.7, maxTokens: 500 };
    const streamed = await streamChatCompletion(settings);
    const generated = await generateChatCompletion(settings);
    assert.equal(streamed.text, 'Accepted');
    assert.equal(generated.text, 'Accepted');
    assert.equal(requests.length, 2);
    for (const body of requests) {
      assert.deepEqual(Object.keys(body).sort(), ['input', 'model', 'reasoning', 'store', 'stream']);
      assert.equal(body.model, 'gpt-5.6-luna');
      assert.equal(body.store, false);
      assert.equal(body.stream, true);
    }
  } finally { globalThis.fetch = originalFetch; }
});

/** Both SDK execution modes must report ignored settings using V3 warnings. */
test('ChatGPT provider warns about unsupported options without sending them', async () => {
  const requests = [];
  const model = new ChatGptLanguageModel('gpt-5.6-luna', {
    getAccessToken: async () => 'test-oauth-token', fetchFn: createRestrictedResponsesFetch(requests)
  });
  const settings = {
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    temperature: 0, maxOutputTokens: 500, topP: 0.8, topK: 10, presencePenalty: 0,
    frequencyPenalty: 0, seed: 42, stopSequences: ['STOP'],
    providerOptions: { openai: { temperature: 1, max_output_tokens: 500, previous_response_id: 'old-response' } }
  };
  const streamed = await model.doStream(settings);
  const parts = [];
  for await (const part of streamed.stream) parts.push(part);
  const expectedFeatures = ['frequencyPenalty', 'maxOutputTokens', 'presencePenalty', 'seed', 'stopSequences', 'temperature', 'topK', 'topP'];
  const warnings = parts.find((part) => part.type === 'stream-start').warnings;
  assert.deepEqual(warnings.map((warning) => warning.feature).sort(), expectedFeatures);
  assert.ok(warnings.every((warning) => warning.type === 'unsupported'));
  const generated = await model.doGenerate(settings);
  assert.deepEqual(generated.warnings, warnings);
  for (const body of requests) assert.deepEqual(Object.keys(body).sort(), ['input', 'model', 'reasoning', 'store', 'stream']);
});

/** Web search must use the supported tool type through the actual app request path. */
test('ChatGPT web search uses web_search in streamed chat and auxiliary generation', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = createRestrictedResponsesFetch(requests);
  try {
    const options = { apiKey: 'test-oauth-token', model: 'chatgpt:gpt-5.6-luna', promptText: 'Search the web', enableWebSearch: true };
    assert.equal((await streamChatCompletion(options)).text, 'Accepted');
    assert.equal((await generateChatCompletion(options)).text, 'Accepted');
    assert.equal(requests.length, 2);
    for (const request of requests) assert.deepEqual(request.tools, [{ type: 'web_search' }]);
  } finally { globalThis.fetch = originalFetch; }
});

/** Search and the local fetch tool must coexist and complete an actual SDK tool cycle. */
test('ChatGPT Web Access namespaces local tools and resumes with their results', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let executions = 0;
  const sources = [];
  /** Emit complete Responses events so the SDK can execute and continue a tool call. */
  function sseResponse(events) {
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  }
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const invalidTool = body.tools.find((item) => !['web_search', 'namespace'].includes(item.type));
    if (invalidTool) return new Response(JSON.stringify({ detail: `Unsupported tool type: ${invalidTool.type}` }), { status: 400 });
    assert.equal(body.tools[0].type, 'web_search');
    const namespace = body.tools.find((item) => item.type === 'namespace');
    assert.equal(namespace.name, 'actionsight');
    assert.equal(namespace.tools[0].parameters.properties.url.type, 'string');
    if (requests.length === 1) {
      const item = { type: 'function_call', id: 'item-fetch', call_id: 'call-fetch', namespace: 'actionsight', name: 'fetch_web_page', arguments: '{"url":"https://example.com"}' };
      return sseResponse([
        { type: 'response.output_item.added', item: { ...item, arguments: '' } },
        { type: 'response.function_call_arguments.delta', item_id: 'item-fetch', delta: item.arguments },
        { type: 'response.function_call_arguments.done', item_id: 'item-fetch', arguments: item.arguments },
        { type: 'response.output_item.done', item },
        { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } }
      ]);
    }
    assert.equal(requests.length, 2);
    const call = body.input.find((item) => item.type === 'function_call');
    assert.equal(call.namespace, 'actionsight');
    assert.equal(call.name, 'fetch_web_page');
    const output = body.input.find((item) => item.type === 'function_call_output');
    assert.equal(output.call_id, 'call-fetch');
    assert.equal(JSON.parse(output.output).markdown, 'Fetched article');
    return sseResponse([
      { type: 'response.output_text.delta', delta: 'Search and fetch completed' },
      { type: 'response.output_text.annotation.added', annotation: { type: 'url_citation', url: 'https://example.com', title: 'Example' } },
      { type: 'response.completed', response: { usage: { input_tokens: 2, output_tokens: 2 } } }
    ]);
  };
  try {
    const result = await streamChatCompletion({
      apiKey: 'test-oauth-token', model: 'chatgpt:gpt-5.6-luna', promptText: 'Search and read this page', enableWebSearch: true,
      tools: { fetch_web_page: tool({
        inputSchema: jsonSchema({ type: 'object', properties: { url: { type: 'string' } }, required: ['url'], additionalProperties: false }),
        /** Return a local result through the real SDK execution boundary. */
        execute: async ({ url }) => { assert.equal(url, 'https://example.com'); executions += 1; return { markdown: 'Fetched article' }; }
      }) },
      stopWhen: stepCountIs(3), onEvent: (event) => { if (event.type === 'source') sources.push(event); }
    });
    assert.equal(result.text, 'Search and fetch completed');
    assert.equal(executions, 1);
    assert.equal(requests.length, 2);
    assert.equal(sources[0].source.url, 'https://example.com');
  } finally { globalThis.fetch = originalFetch; }
});

/** Screenshots must survive normalization and the real SDK boundary as inline image inputs. */
test('ChatGPT screenshots use input_image and preserve image bytes in both generation paths', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const imageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhYsAAAAASUVORK5CYII=';
  const imageUrl = `data:image/png;base64,${imageBase64}`;
  globalThis.fetch = createRestrictedResponsesFetch(requests);
  try {
    for (const attachment of [
      { type: 'image_url', image_url: { url: imageUrl } },
      { type: 'file', mediaType: 'image/png', filename: 'screenshot.png', data: Buffer.from(imageBase64, 'base64') },
      { type: 'file', mimeType: 'image/png', filename: 'screenshot.png', data: imageUrl }
    ]) {
      const settings = { apiKey: 'test-oauth-token', model: 'chatgpt:gpt-5.6-luna', promptText: 'Describe the screenshot', attachments: [attachment] };
      assert.equal((await streamChatCompletion(settings)).text, 'Accepted');
      assert.equal((await generateChatCompletion(settings)).text, 'Accepted');
    }
    assert.equal(requests.length, 6);
    for (const request of requests) {
      const user = request.input.find((item) => item.role === 'user');
      assert.deepEqual(user.content[1], { type: 'input_image', image_url: imageUrl });
    }
  } finally { globalThis.fetch = originalFetch; }
});

/** PDF documents use the documented file-data representation without custom MIME fields. */
test('ChatGPT PDF attachments use a data URI and filename without mime_type', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const pdfUrl = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\nfixture').toString('base64')}`;
  globalThis.fetch = createRestrictedResponsesFetch(requests);
  try {
    const settings = { apiKey: 'test-oauth-token', model: 'chatgpt:gpt-5.6-luna', promptText: 'Summarize the PDF', attachments: [{ type: 'file', file: { filename: 'report.pdf', file_data: pdfUrl } }] };
    assert.equal((await streamChatCompletion(settings)).text, 'Accepted');
    assert.equal((await generateChatCompletion(settings)).text, 'Accepted');
    for (const request of requests) {
      const user = request.input.find((item) => item.role === 'user');
      assert.deepEqual(user.content[1], { type: 'input_file', filename: 'report.pdf', file_data: pdfUrl });
    }
  } finally { globalThis.fetch = originalFetch; }
});

/** Replay documented Responses events through the actual SDK and shared AI client. */
function createReasoningResponsesFetch(requests) {
  /** Capture the wire contract and return a reasoning summary followed by an answer. */
  return async function fetchReasoningResponse(_url, init) {
    requests.push(JSON.parse(init.body));
    const events = [
      { type: 'response.reasoning_summary_text.delta', item_id: 'reason-1', summary_index: 0, delta: 'Checking the evidence' },
      { type: 'response.reasoning_summary_text.done', item_id: 'reason-1', summary_index: 0, text: 'Checking the evidence' },
      { type: 'response.output_text.delta', delta: 'Answer' },
      { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 2 } } }
    ];
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'Content-Type': 'text/event-stream' }
    });
  };
}

/** Explicit effort levels must reach both execution modes while Default preserves model defaults. */
test('ChatGPT forwards reasoning effort and requests summaries in both generation paths', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = createReasoningResponsesFetch(requests);
  try {
    for (const reasoningEffort of ['none', 'low', 'medium', 'high', undefined, null, '']) {
      for (const generate of [streamChatCompletion, generateChatCompletion]) {
        const result = await generate({ apiKey: 'test-oauth-token', model: 'chatgpt:custom-model', promptText: 'Question', reasoningEffort });
        assert.equal(result.text, 'Answer');
        assert.deepEqual(requests.at(-1).reasoning, {
          summary: 'auto', ...(reasoningEffort && reasoningEffort !== 'none' ? { effort: reasoningEffort } : {})
        });
      }
    }
  } finally { globalThis.fetch = originalFetch; }
});

/** Provider summaries must reach the same reasoning event used by the existing Thinking display. */
test('ChatGPT reasoning summaries reach workflow events without entering answer text', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = createReasoningResponsesFetch([]);
  const events = [];
  try {
    const result = await streamChatCompletion({
      apiKey: 'test-oauth-token', model: 'chatgpt:custom-model', promptText: 'Question', reasoningEffort: 'high',
      /** Record the real shared client's public status events. */
      onEvent(event) { events.push(event); }
    });
    assert.equal(result.text, 'Answer');
    assert.deepEqual(events.filter((event) => event.type === 'reasoning-delta'), [
      { type: 'reasoning-delta', text: 'Checking the evidence' }
    ]);
  } finally { globalThis.fetch = originalFetch; }
});

/** The legacy none setting must use model defaults instead of triggering the reported live rejection. */
test('ChatGPT Default succeeds for gpt-6.1-sol without sending unsupported none effort', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  /** Reproduce the actual service rejection whenever the unsupported none effort is present. */
  globalThis.fetch = async (_url, init) => {
    requests += 1;
    const body = JSON.parse(init.body);
    if (body.reasoning?.effort === 'none') {
      return new Response(JSON.stringify({ error: {
        message: "Unsupported value: 'none' is not supported with the 'gpt-6.1-sol' model. Supported values are: 'low', 'medium', 'high', 'xhigh', and 'max'.",
        type: 'invalid_request_error', param: 'reasoning.effort', code: 'unsupported_value'
      } }), { status: 400 });
    }
    assert.deepEqual(body.reasoning, { summary: 'auto' });
    return createReasoningResponsesFetch([])(_url, init);
  };
  try {
    for (const generate of [streamChatCompletion, generateChatCompletion]) {
      const result = await generate({
        apiKey: 'test-oauth-token', model: 'chatgpt:gpt-6.1-sol', promptText: 'Question', reasoningEffort: 'none'
      });
      assert.equal(result.text, 'Answer');
    }
    assert.equal(requests, 2);
  } finally { globalThis.fetch = originalFetch; }
});

/** Network reads can split summary events anywhere, including between data and the blank line. */
test('parseSseEvents retains incomplete reasoning events until the terminating blank line', () => {
  const payload = 'event: response.reasoning_summary_text.delta\ndata: {"delta":"Checking"}\n\n';
  for (let split = 1; split < payload.length; split += 1) {
    const first = parseSseEvents(payload.slice(0, split));
    const second = parseSseEvents(first.rest + payload.slice(split));
    assert.deepEqual([...first.events, ...second.events], [
      { type: 'response.reasoning_summary_text.delta', data: { delta: 'Checking' } }
    ], `Lost reasoning event at byte ${split}`);
  }
});

/** Multiple summary parts and legacy reasoning retain matching SDK lifecycles on fragmented reads. */
test('ChatGPT streams separate reasoning summaries across arbitrary network chunks', async () => {
  const events = [
    { type: 'response.reasoning_summary_part.added', item_id: 'r1', summary_index: 0, part: { type: 'summary_text', text: '' } },
    { type: 'response.reasoning_summary_text.delta', item_id: 'r1', summary_index: 0, delta: 'First thought' },
    { type: 'response.reasoning_summary_text.done', item_id: 'r1', summary_index: 0, text: 'First thought' },
    { type: 'response.reasoning_summary_part.done', item_id: 'r1', summary_index: 0, part: { type: 'summary_text', text: 'First thought' } },
    { type: 'response.reasoning_summary_text.delta', item_id: 'r1', summary_index: 1, delta: 'Second thought' },
    { type: 'response.reasoning_summary_text.done', item_id: 'r1', summary_index: 1, text: 'Second thought' },
    { type: 'response.reasoning_text.delta', item_id: 'r2', content_index: 0, delta: 'Legacy thought' },
    { type: 'response.completed', response: {} }
  ];
  const payload = new TextEncoder().encode(events.map((event) => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(''));
  const model = new ChatGptLanguageModel('custom-model', {
    /** Supply an isolated credential without consulting user state. */
    getAccessToken: async () => 'test-token',
    /** Deliver seven-byte reads that divide both JSON payloads and SSE delimiters. */
    fetchFn: async () => new Response(new ReadableStream({
      /** Queue fragmented data in its original wire order. */
      start(controller) {
        for (let offset = 0; offset < payload.length; offset += 7) controller.enqueue(payload.slice(offset, offset + 7));
        controller.close();
      }
    }))
  });
  const { stream } = await model.doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'Question' }] }] });
  const parts = [];
  for await (const part of stream) parts.push(part);
  const reasoning = parts.filter((part) => part.type.startsWith('reasoning-'));
  assert.deepEqual(reasoning.map((part) => part.type), [
    'reasoning-start', 'reasoning-delta', 'reasoning-end',
    'reasoning-start', 'reasoning-delta', 'reasoning-end',
    'reasoning-start', 'reasoning-delta', 'reasoning-end'
  ]);
  assert.deepEqual(reasoning.filter((part) => part.type === 'reasoning-delta').map((part) => part.delta), ['First thought', 'Second thought', 'Legacy thought']);
  for (let index = 0; index < reasoning.length; index += 3) {
    assert.equal(reasoning[index].id, reasoning[index + 1].id);
    assert.equal(reasoning[index].id, reasoning[index + 2].id);
  }
  assert.equal(new Set(reasoning.map((part) => part.id)).size, 3);
});

/** Default must preserve OpenRouter's Gemini-compatible omission of the reasoning parameter. */
test('OpenRouter Gemini keeps omitting reasoning for Default in both generation paths', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  /** Emulate OpenRouter's chat endpoint and capture its actual request bodies. */
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(init.body);
    requests.push(body);
    if (body.stream) {
      const chunk = { id: 'or-1', model: body.model, choices: [{ index: 0, delta: { content: 'Accepted' }, finish_reason: 'stop' }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return Response.json({ id: 'or-1', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Accepted' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  };
  try {
    for (const reasoningEffort of ['none', 'low']) {
      for (const generate of [streamChatCompletion, generateChatCompletion]) {
        const result = await generate({ apiKey: 'test-openrouter-key', model: 'google/gemini-2.5-flash', promptText: 'Question', reasoningEffort });
        assert.equal(result.text, 'Accepted');
        const body = requests.at(-1);
        if (reasoningEffort === 'none') assert.equal(Object.hasOwn(body, 'reasoning'), false);
        else assert.deepEqual(body.reasoning, { effort: 'low', enabled: true });
      }
    }
    assert.equal(requests.length, 4);
  } finally { globalThis.fetch = originalFetch; }
});

test('ChatGPT serializes execution-denied refusals and sanitized MCP tool names inside actionsight namespace', async () => {
  const { translatePromptToResponsesInput, translateToolsToResponsesFormat } = require('../chatgpt-ai-provider');

  const translatedTools = translateToolsToResponsesFormat([
    {
      type: 'function',
      name: 'mcp_github__list_issues',
      description: 'List issues',
      inputSchema: { type: 'object', properties: {} }
    }
  ], false);

  assert.equal(translatedTools[0].type, 'namespace');
  assert.equal(translatedTools[0].name, 'actionsight');
  assert.equal(translatedTools[0].tools[0].name, 'mcp_github__list_issues');

  const translatedInput = translatePromptToResponsesInput([
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call-denied-1',
          toolName: 'mcp_github__list_issues',
          output: {
            type: 'execution-denied',
            reason: 'The user denied execution. User note: Not now.'
          }
        }
      ]
    }
  ]);

  assert.deepEqual(translatedInput, [
    {
      type: 'function_call_output',
      call_id: 'call-denied-1',
      output: 'The user denied execution. User note: Not now.'
    }
  ]);
});
