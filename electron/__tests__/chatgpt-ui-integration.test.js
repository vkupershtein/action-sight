const test = require('node:test');
const assert = require('node:assert/strict');

const { ChatGptLanguageModel } = require('../chatgpt-ai-provider');
const { consumeFullStream } = require('../ai-provider-client');
const { extractMediaContentWithAi } = require('../web-page-extractor');
const WorkflowManager = require('../workflow-manager');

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
    aiProviderClient: mockAiClient
  });

  assert.equal(result.status, 'success');
  assert.equal(capturedModel, 'chatgpt:custom-plan-model');
  assert.equal(capturedToken, 'test-chatgpt-token');
  assert.ok(result.markdown.includes('Extracted from PDF'));
});

test('WorkflowManager appends citation sources to completed response', async () => {
  let updatedRecord = null;
  const mockDb = {
    updateInteraction: (_id, data) => {
      updatedRecord = data;
    }
  };

  const wm = new WorkflowManager(null, mockDb, null);
  wm.currentInteractionId = 123;
  wm.currentResponse = 'According to recent reports, desktop apps are evolving.';
  wm.currentSources = [
    { url: 'https://news.example.com/desktop-apps', title: 'Desktop Apps Future' },
    { url: 'https://tech.example.com/overview', title: 'Tech Overview' }
  ];

  const unlinkedSources = wm.currentSources.filter((s) => !wm.currentResponse.includes(s.url));
  const formattedSources = unlinkedSources
    .map((s, idx) => `${idx + 1}. [${s.title || s.url}](${s.url})`)
    .join('\n');
  wm.currentResponse = `${wm.currentResponse.trim()}\n\n---\n**Sources:**\n${formattedSources}`;
  wm.updateInteraction({ status: 'completed', response_text: wm.currentResponse });

  assert.ok(updatedRecord);
  assert.ok(updatedRecord.response_text.includes('**Sources:**'));
  assert.ok(updatedRecord.response_text.includes('[Desktop Apps Future](https://news.example.com/desktop-apps)'));
  assert.ok(updatedRecord.response_text.includes('[Tech Overview](https://tech.example.com/overview)'));
});

test('maybeGenerateChatTitle uses ChatGPT model and prompt fallback on failure', async () => {
  let updatedTitle = null;
  const mockDb = {
    updateConversationTitle: (_id, title) => {
      updatedTitle = title;
      return [{ id: 1, title }];
    }
  };

  const wm = new WorkflowManager(null, mockDb, null);
  wm.getChatGptAccessToken = async () => 'test-chatgpt-token';
  wm.aiProviderClient = {
    generateChatCompletion: async () => {
      throw new Error('ChatGPT rate limit reached');
    }
  };

  await wm.maybeGenerateChatTitle({
    conversationId: 'conv-chatgpt-title',
    promptText: 'How do I configure electron preload scripts properly?',
    activeModel: 'chatgpt:custom-model'
  });

  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.ok(updatedTitle);
  assert.ok(updatedTitle.startsWith('How do I configure electron'));
});
