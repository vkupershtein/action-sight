const path = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');
const assert = require('node:assert/strict');

const { ChatGptLanguageModel } = require('../chatgpt-ai-provider');
const { consumeFullStream, streamChatCompletion, generateChatCompletion } = require('../ai-provider-client');
const { extractMediaContentWithAi } = require('../../dist/electron/electron/web-access-manager');
const { createAiExecutionEngine } = require('../../dist/electron/electron/ai-execution');
const {
  createOpenRouterProviderAdapter,
  createChatGptProviderAdapter
} = require('../../dist/electron/electron/ai-provider-adapters');

/**
 * Create a mock readable stream from SSE text lines.
 * @param {string[]} lines
 * @returns {ReadableStream}
 */
function createMockSseStream(lines) {
  const text = lines.join('\n') + '\n';
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    }
  });
}

test('ChatGptLanguageModel translates SSE url annotations into source parts', async () => {
  const sseLines = [
    'event: response.output_text.delta',
    'data: {"type":"response.output_text.delta","delta":"Information found"}',
    '',
    'event: response.output_text.annotation.added',
    'data: {"type":"response.output_text.annotation.added","annotation":{"type":"url_citation","url":"https://openai.com/blog","title":"OpenAI Blog"}}',
    '',
    'event: response.completed',
    'data: {"type":"response.completed","response":{"usage":{"total_tokens":42}}}',
    ''
  ];

  const model = new ChatGptLanguageModel('test-model', {
    getAccessToken: async () => 'mock-token',
    fetchFn: async () => ({
      ok: true,
      body: createMockSseStream(sseLines)
    })
  });

  const { stream } = await model.doStream({
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'Search query' }] }]
  });

  const receivedParts = [];
  const reader = stream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    receivedParts.push(value);
  }

  const sourcePart = receivedParts.find((part) => part.type === 'source');
  assert.ok(sourcePart);
  assert.equal(sourcePart.sourceType, 'url');
  assert.equal(sourcePart.url, 'https://openai.com/blog');
  assert.equal(sourcePart.title, 'OpenAI Blog');
});

test('consumeFullStream passes source events through onEvent callback', async () => {
  const mockStream = new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'text-delta', text: 'Hello' });
      controller.enqueue({
        type: 'source',
        sourceType: 'url',
        url: 'https://example.com',
        title: 'Example Domain'
      });
      controller.enqueue({ type: 'finish', finishReason: 'stop' });
      controller.close();
    }
  });

  const capturedEvents = [];
  const result = await consumeFullStream({
    result: { fullStream: mockStream },
    onEvent: (evt) => capturedEvents.push(evt)
  });

  assert.equal(result.fullText, 'Hello');
  const sourceEvent = capturedEvents.find((evt) => evt.type === 'source');
  assert.ok(sourceEvent);
  assert.equal(sourceEvent.source.url, 'https://example.com');
  assert.equal(sourceEvent.source.title, 'Example Domain');
});

test('extractMediaContentWithAi routes ChatGPT model requests without OpenRouter key', async () => {
  let capturedModel = null;
  let capturedToken = null;

  const mockAiClient = {
    generateChatCompletion: async (opts) => {
      capturedModel = opts.model;
      capturedToken = opts.chatGptAccessToken;
      return { text: '# Extracted from PDF\n\nContent here.' };
    }
  };

  const buffer = Buffer.from('%PDF-1.4 test document');
  const result = await extractMediaContentWithAi({
    url: 'https://example.com/doc.pdf',
    finalUrl: 'https://example.com/doc.pdf',
    buffer,
    mimeType: 'application/pdf',
    isPdf: true,
    _isImage: false,
    model: 'chatgpt:custom-plan-model',
    getChatGptAccessToken: async () => 'test-chatgpt-token',
    generateMediaCompletion: mockAiClient.generateChatCompletion
  });

  assert.equal(result.status, 'success');
  assert.equal(capturedModel, 'chatgpt:custom-plan-model');
  assert.equal(capturedToken, 'test-chatgpt-token');
  assert.ok(result.markdown.includes('Extracted from PDF'));
});

/** Title generation must use the actual shared client with the subscription credential. */
test('ChatGPT generates AI titles with and without an OpenRouter connection', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const hasOpenRouter of [false, true]) {
      const requests = [];
      /** Verify the auxiliary request stays on the selected subscriber model and token. */
      globalThis.fetch = async (url, init) => {
        requests.push(JSON.parse(init.body));
        assert.equal(url, 'https://api.openai.com/v1/responses');
        assert.equal(init.headers.Authorization, 'Bearer test-chatgpt-token');
        return new Response('event: response.output_text.delta\ndata: {"delta":"Electron Preload Configuration Guide"}\n\nevent: response.completed\ndata: {"response":{"usage":{"input_tokens":1,"output_tokens":1}}}\n\n', {
          headers: { 'Content-Type': 'text/event-stream' }
        });
      };

      const engine = createAiExecutionEngine({
        providers: [
          createOpenRouterProviderAdapter({
            getApiKey: () => (hasOpenRouter ? 'test-openrouter-key' : null),
            getTitleModel: () => null,
            streamChatCompletion,
            generateChatCompletion
          }),
          createChatGptProviderAdapter({
            getAccessToken: async () => 'test-chatgpt-token',
            streamChatCompletion,
            generateChatCompletion
          })
        ],
        routing: {
          normalizeLegacyModelId: (id) => id,
          normalizeProvider: (raw) => raw,
          getProviderOverrides: () => ({}),
          getGlobalDefaultModel: () => null
        }
      });

      const title = await engine.generateChatTitle({
        promptText: 'How should I configure Electron preload scripts?',
        activeModel: 'chatgpt:custom-model'
      });

      assert.equal(title, 'Electron Preload Configuration Guide');
      assert.equal(requests.length, 1);
      assert.equal(requests[0].model, 'custom-model');
    }
  } finally { globalThis.fetch = originalFetch; }
});

/** Replay native search events through the provider, installed SDK, shared client and AI Execution status handler. */
async function replaySearchStatusEvents(events) {
  const originalFetch = globalThis.fetch;
  const statuses = [];
  const answers = [];
  let currentStatus = '';
  let requests = 0;

  globalThis.fetch = async () => {
    requests += 1;
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'Content-Type': 'text/event-stream' }
    });
  };

  const engine = createAiExecutionEngine({
    providers: [
      createChatGptProviderAdapter({
        getAccessToken: async () => 'test-token',
        streamChatCompletion,
        generateChatCompletion
      })
    ],
    routing: {
      normalizeLegacyModelId: (id) => id,
      normalizeProvider: (raw) => raw,
      getProviderOverrides: () => ({}),
      getGlobalDefaultModel: () => null
    }
  });

  try {
    const outcome = await engine.execute(
      {
        model: 'chatgpt:custom-model',
        promptText: 'Question',
        enableWebSearch: true
      },
      {
        onStatus(statusText) {
          currentStatus = statusText;
          statuses.push(statusText);
        },
        onDelta({ fullText }) {
          answers.push({ fullText, status: currentStatus });
        }
      }
    );
    return {
      statuses,
      answers,
      result: { text: outcome.text, toolCalls: [] },
      requests
    };
  } finally { globalThis.fetch = originalFetch; }
}

/** Metadata, citations and reasoning must not claim that search is executing. */
test('ChatGPT Web Access shows no search label when the model answers without searching', async () => {
  const { statuses, result, requests } = await replaySearchStatusEvents([
    { type: 'response.created', response: {} },
    { type: 'response.reasoning_summary_text.delta', item_id: 'r1', summary_index: 0, delta: 'No lookup needed' },
    { type: 'response.output_text.annotation.added', annotation: { type: 'url_citation', url: 'https://example.com', title: 'Existing reference' } },
    { type: 'response.output_text.delta', delta: 'Direct answer' },
    { type: 'response.completed', response: {} }
  ]);
  assert.equal(result.text, 'Direct answer\n\n---\n**Sources:**\n1. [Existing reference](https://example.com)');
  assert.equal(requests, 1);
  assert.deepEqual(statuses, ['Thinking: No lookup needed...', '']);
});

/** Native searching/completed signals must control the label even after preliminary answer text. */
test('ChatGPT search label follows actual search execution and clears before answer generation', async () => {
  const { statuses, answers, result, requests } = await replaySearchStatusEvents([
    { type: 'response.output_text.delta', delta: 'Preamble. ' },
    { type: 'response.web_search_call.in_progress', item_id: 'ws1' },
    { type: 'response.web_search_call.searching', item_id: 'ws1' },
    { type: 'response.web_search_call.searching', item_id: 'ws1' },
    { type: 'response.web_search_call.completed', item_id: 'ws1' },
    { type: 'response.output_item.done', item: { type: 'web_search_call', id: 'ws1', status: 'completed' } },
    { type: 'response.output_text.delta', delta: 'First result. ' },
    { type: 'response.web_search_call.searching', item_id: 'ws2' },
    { type: 'response.web_search_call.searching', item_id: 'ws3' },
    { type: 'response.web_search_call.completed', item_id: 'ws2' },
    { type: 'response.web_search_call.completed', item_id: 'ws3' },
    { type: 'response.output_text.delta', delta: 'Final answer.' },
    { type: 'response.completed', response: {} }
  ]);
  assert.deepEqual(statuses, ['Running web search...', '', 'Running web search...', '']);
  assert.ok(answers.every((answer) => answer.status === ''));
  assert.equal(result.text, 'Preamble. First result. Final answer.');
  assert.equal(requests, 1);
  assert.deepEqual(result.toolCalls, []);
});

/** Terminal response events must clear the label when no search-completed signal arrives. */
test('ChatGPT clears active search status when the response completes without a search-completed event', async () => {
  const { statuses } = await replaySearchStatusEvents([
    { type: 'response.web_search_call.searching', item_id: 'ws1' },
    { type: 'response.completed', response: {} }
  ]);
  assert.deepEqual(statuses, ['Running web search...', '']);
});

/** Email masking must hide all characters before "@" except the first character. */
test('maskEmail and maskAccountLabel mask local-part characters except the first', async () => {
  const { maskEmail, maskAccountLabel } = await import(pathToFileURL(path.join(__dirname, '../../src/renderer/modules/utils.js')).href);
  assert.equal(maskEmail('tester@example.com'), 't*****@example.com');
  assert.equal(maskEmail('john.doe@openai.com'), 'j*******@openai.com');
  assert.equal(maskEmail('ab@example.com'), 'a*@example.com');
  assert.equal(maskEmail('a@example.com'), 'a@example.com');
  assert.equal(maskEmail(''), '');
  assert.equal(maskEmail(null), '');
  assert.equal(maskAccountLabel('tester@example.com (Account 1)'), 't*****@example.com (Account 1)');
  assert.equal(maskAccountLabel('ChatGPT User (Account 1)'), 'ChatGPT User (Account 1)');
});
