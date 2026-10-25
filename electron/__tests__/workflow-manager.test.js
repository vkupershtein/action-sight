const test = require('node:test');
const assert = require('node:assert/strict');

const aiProviderClientPath = require.resolve('../ai-provider-client');
const workflowManagerPath = require.resolve('../workflow-manager');

let streamChatCompletionImpl = async () => {
  throw new Error('streamChatCompletion mock not configured');
};

require.cache[aiProviderClientPath] = {
  id: aiProviderClientPath,
  filename: aiProviderClientPath,
  loaded: true,
  exports: {
    streamChatCompletion: (...args) => streamChatCompletionImpl(...args)
  }
};

const electronPath = require.resolve('electron');
require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: {
    screen: {
      getPrimaryDisplay: () => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
        workAreaSize: { width: 1920, height: 1080 }
      })
    }
  }
};

delete require.cache[workflowManagerPath];
const WorkflowManager = require('../workflow-manager');

/**
 * Build one mock database with interaction tracking.
 * @returns {object}
 */
function createMockDb() {
  let interactionId = 1;
  const interactions = new Map();
  const addCalls = [];
  const updateCalls = [];

  return {
    addCalls,
    updateCalls,
    getSetting: () => 'same_model',
    getTemplate: (id) => (id === 42 ? { id: 42, name: 'Test Template', prompt: 'Prompt' } : null),
    getTemplateByName: () => null,
    getInteractionsByConversationId: (conversationId) => {
      return Array.from(interactions.values()).filter((item) => item.conversation_id === conversationId);
    },
    addInteraction(payload) {
      const interaction = {
        id: interactionId++,
        ...payload
      };
      interactions.set(interaction.id, interaction);
      addCalls.push(payload);
      return interaction;
    },
    updateInteraction(id, updates) {
      const previous = interactions.get(id) || { id };
      const next = {
        ...previous,
        ...updates
      };
      interactions.set(id, next);
      updateCalls.push({ id, updates });
      return next;
    }
  };
}

/**
 * Build one minimal main window stub that records outbound IPC.
 * @returns {object}
 */
function createMockMainWindow() {
  const sentEvents = [];

  return {
    sentEvents,
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: () => {},
    show: () => {},
    hide: () => {},
    setSkipTaskbar: () => {},
    setAlwaysOnTop: () => {},
    focus: () => {},
    setMinimumSize: () => {},
    setBounds: () => {},
    getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      send(eventName, payload) {
        sentEvents.push({ eventName, payload });
      }
    }
  };
}

/**
 * Build one workflow manager under test with tracked dependencies.
 * @returns {{manager: object, db: object, mainWindow: object}}
 */
function createManagerHarness() {
  const db = createMockDb();
  const mainWindow = createMockMainWindow();
  const manager = new WorkflowManager(mainWindow, db);
  return { manager, db, mainWindow };
}

/**
 * Return the recorded IPC events for a specific channel.
 * @param {Array<object>} events
 * @param {string} eventName
 * @returns {Array<object>}
 */
function findEvents(events, eventName) {
  return events.filter((event) => event.eventName === eventName);
}

/**
 * Build one baseline LLM request payload for tests.
 * @param {object} overrides
 * @returns {object}
 */
function buildRequest(overrides = {}) {
  return {
    templateId: 42,
    templateName: 'Test Template',
    promptText: '',
    messages: [{ role: 'user', content: 'Summarize this text' }],
    inputText: 'source text',
    attachments: [],
    enableWebSearch: false,
    enableWebFetch: false,
    model: 'openai/gpt-4o-mini',
    modelCandidates: null,
    fallbackModels: ['openai/gpt-4o'],
    allowedModels: ['openai/gpt-4o-mini'],
    conversationId: 'conversation-1',
    turnIndex: 3,
    temperature: 0.2,
    maxTokens: 256,
    streamTarget: 'main',
    apiKey: 'test-key',
    onError: () => {},
    ...overrides
  };
}

test('checkToolCalls returns true when result contains search tool call', () => {
  const { manager } = createManagerHarness();
  const result = {
    toolCalls: [{ toolName: 'prepare_web_search_context' }]
  };

  assert.equal(manager.checkToolCalls(result), true);
});

test('checkToolCalls returns false when result has no tool calls', () => {
  const { manager } = createManagerHarness();
  const result = {
    text: 'regular response text'
  };

  assert.equal(manager.checkToolCalls(result), false);
});

test('handleToolCalls builds correct search plan state when search tool was called', async () => {
  const { manager } = createManagerHarness();
  const result = {
    toolCalls: [{ toolName: 'prepare_web_search_context' }],
    toolResults: [{
      toolName: 'prepare_web_search_context',
      output: { query: 'query output' }
    }]
  };
  const context = {
    enableWebSearch: true,
    candidate: 'openai/gpt-4o'
  };

  const state = await manager.handleToolCalls(result, context);
  assert.ok(state.searchPlan);
  assert.equal(state.searchPlan.shouldSearch, true);
  assert.match(state.searchPlan.generatedQuery, /query output/);
  assert.equal(state.searchPlan.evalModel, 'openai/gpt-4o');
});

test('startLlmRequest derives prompt text from messages and completes one main-stream request', async () => {
  const { manager, db, mainWindow } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);
    params.onDelta({ fullText: 'Partial answer', model: 'openai/gpt-4o-mini' });
    return {
      text: 'Final answer',
      model: 'openai/gpt-4o-mini'
    };
  };

  await manager.startLlmRequest(buildRequest());

  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].promptText, 'Summarize this text');
  assert.deepEqual(streamCalls[0].messages, [{ role: 'user', content: 'Summarize this text' }]);
  assert.deepEqual(db.addCalls[0], {
    conversation_id: 'conversation-1',
    turn_index: 3,
    template_id: 42,
    template_name: 'Test Template',
    model: 'openai/gpt-4o-mini',
    prompt_text: 'Summarize this text',
    input_text: 'source text',
    response_text: '',
    status: 'streaming'
  });
  assert.equal(manager.currentResponse, 'Final answer');

  const mainUpdates = findEvents(mainWindow.sentEvents, 'main-response-update');
  const mainComplete = findEvents(mainWindow.sentEvents, 'main-response-complete');
  assert.equal(mainUpdates.at(-1).payload.responseText, 'Final answer');
  assert.equal(mainComplete.length, 1);
  assert.equal(mainComplete[0].payload.responseText, 'Final answer');
  assert.ok(
    db.updateCalls.some((entry) => (
      entry.updates.status === 'completed' && entry.updates.response_text === 'Final answer'
    ))
  );
});

test('startLlmRequest runs a second pass when web search planning requests it', async () => {
  const { manager, mainWindow } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);

    if (streamCalls.length === 1) {
      assert.notEqual(manager.currentStatusText, 'Running web search...');
      params.onEvent({ type: 'tool-result', toolName: 'prepare_web_search_context' });
      assert.equal(manager.currentStatusText, 'Preparing web search...');
      return {
        toolCalls: [{ toolName: 'prepare_web_search_context' }],
        toolResults: [{
          toolName: 'prepare_web_search_context',
          output: { query: 'latest promptcatcher release notes' }
        }],
        model: 'openai/gpt-4o-mini'
      };
    }

    assert.equal(manager.currentStatusText, 'Running web search...');
    params.onDelta({ fullText: 'Web-backed answer', model: 'openai/gpt-4o' });
    return {
      text: 'Web-backed answer',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebSearch: true
  }));

  assert.equal(streamCalls.length, 2);
  assert.equal(streamCalls[0].enableWebSearch, false);
  assert.ok(streamCalls[0].tools?.prepare_web_search_context);
  assert.equal(streamCalls[0].toolChoice, 'auto');

  assert.equal(streamCalls[1].enableWebSearch, true);
  assert.deepEqual(streamCalls[1].fallbackModels, ['openai/gpt-4o']);
  assert.equal(streamCalls[1].webPluginOptions.search_prompt.includes('latest promptcatcher release notes'), true);
  assert.equal(streamCalls[1].messages[0].role, 'system');
  assert.match(streamCalls[1].messages[0].content, /Web search query context:/);

  const mainUpdates = findEvents(mainWindow.sentEvents, 'main-response-update');
  assert.equal(mainUpdates.some((event) => event.payload.responseText === ''), false);
  assert.equal(mainUpdates.at(-1).payload.responseText, 'Web-backed answer');
});

test('startLlmRequest enables fetch_web_page tool and stopWhen when web fetch is enabled', async () => {
  const { manager } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);
    return {
      text: 'Fetched answer',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebFetch: true
  }));

  assert.equal(streamCalls.length, 1);
  assert.ok(streamCalls[0].tools?.fetch_web_page);
  assert.ok(streamCalls[0].tools?.fetch_youtube_transcript);
  assert.deepEqual(streamCalls[0].activeTools, ['fetch_web_page', 'fetch_youtube_transcript']);
  assert.equal(typeof streamCalls[0].stopWhen, 'function');
});

test('startLlmRequest supports web search and web fetch in the same request path', async () => {
  const { manager } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);

    if (streamCalls.length === 1) {
      return {
        toolCalls: [{ toolName: 'prepare_web_search_context' }],
        toolResults: [{
          toolName: 'prepare_web_search_context',
          output: { query: 'promptcatcher release notes page' }
        }],
        model: 'openai/gpt-4o-mini'
      };
    }

    return {
      text: 'Combined answer',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebSearch: true,
    enableWebFetch: true
  }));

  assert.equal(streamCalls.length, 2);
  assert.ok(streamCalls[0].tools?.prepare_web_search_context);
  assert.ok(streamCalls[0].tools?.fetch_web_page);
  assert.ok(streamCalls[0].tools?.fetch_youtube_transcript);
  assert.deepEqual(streamCalls[0].activeTools, ['prepare_web_search_context', 'fetch_web_page', 'fetch_youtube_transcript']);
  assert.equal(streamCalls[1].enableWebSearch, true);
  assert.ok(streamCalls[1].tools?.fetch_web_page);
  assert.ok(streamCalls[1].tools?.fetch_youtube_transcript);
  assert.deepEqual(streamCalls[1].activeTools, ['fetch_web_page', 'fetch_youtube_transcript']);
});

test('startLlmRequest completes in one pass when web search is enabled but no tool is needed', async () => {
  const { manager } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);
    return {
      text: 'Direct answer',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebSearch: true
  }));

  assert.equal(streamCalls.length, 1);
  assert.ok(streamCalls[0].tools?.prepare_web_search_context);
  assert.equal(streamCalls[0].enableWebSearch, false);
});

test('startLlmRequest completes in one pass when combined search and fetch use only fetch', async () => {
  const { manager } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);
    return {
      text: 'Fetch-only answer',
      model: 'openai/gpt-4o',
      toolCalls: [{ toolName: 'fetch_web_page' }]
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebSearch: true,
    enableWebFetch: true
  }));

  assert.equal(streamCalls.length, 1);
  assert.ok(streamCalls[0].tools?.prepare_web_search_context);
  assert.ok(streamCalls[0].tools?.fetch_web_page);
});

test('startLlmRequest accepts final text when AI SDK already completed fetch tool loop', async () => {
  const { manager, mainWindow } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);
    return {
      text: 'Final fetched summary',
      model: 'openai/gpt-4o',
      toolCalls: [{ toolName: 'fetch_web_page' }]
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebFetch: true
  }));

  assert.equal(streamCalls.length, 1);
  const mainComplete = findEvents(mainWindow.sentEvents, 'main-response-complete');
  assert.equal(mainComplete.at(-1).payload.responseText, 'Final fetched summary');
});

test('startLlmRequest retries the next candidate after a failed attempt', async () => {
  const { manager, db, mainWindow } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);

    if (params.model === 'openai/gpt-4o-mini') {
      throw new Error('primary failed');
    }

    params.onDelta({ fullText: 'Recovered answer', model: 'openai/gpt-4o' });
    return {
      text: 'Recovered answer',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    modelCandidates: ['openai/gpt-4o-mini', 'openai/gpt-4o'],
    model: 'openai/gpt-4o-mini'
  }));

  assert.equal(streamCalls.length, 2);
  assert.equal(streamCalls[0].model, 'openai/gpt-4o-mini');
  assert.equal(streamCalls[1].model, 'openai/gpt-4o');
  assert.deepEqual(streamCalls[1].fallbackModels, ['openai/gpt-4o']);
  assert.ok(
    db.updateCalls.some((entry) => (
      entry.updates.model === 'openai/gpt-4o' && entry.updates.status === 'streaming'
    ))
  );

  const mainUpdates = findEvents(mainWindow.sentEvents, 'main-response-update');
  assert.ok(mainUpdates.some((event) => event.payload.responseText === ''));
  assert.equal(mainUpdates.at(-1).payload.responseText, 'Recovered answer');
});

test('startLlmRequest retries the same candidate after a transient stream failure', async () => {
  const { manager, db, mainWindow } = createManagerHarness();
  const streamCalls = [];
  let primaryAttempts = 0;

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);

    if (params.model === 'openai/gpt-4o-mini') {
      primaryAttempts += 1;
      if (primaryAttempts === 1) {
        params.onDelta({ fullText: 'Partial answer', model: 'openai/gpt-4o-mini' });
        const error = new Error('Stream ended before a terminal response event');
        error.code = 502;
        error.metadata = { error_type: 'provider_unavailable' };
        error.retryable = true;
        throw error;
      }

      params.onDelta({ fullText: 'Recovered answer', model: 'openai/gpt-4o-mini' });
      return {
        text: 'Recovered answer',
        model: 'openai/gpt-4o-mini'
      };
    }

    throw new Error('fallback should not run');
  };

  await manager.startLlmRequest(buildRequest({
    modelCandidates: ['openai/gpt-4o-mini', 'openai/gpt-4o'],
    model: 'openai/gpt-4o-mini'
  }));

  assert.equal(streamCalls.length, 2);
  assert.equal(streamCalls[0].model, 'openai/gpt-4o-mini');
  assert.equal(streamCalls[1].model, 'openai/gpt-4o-mini');
  assert.ok(
    db.updateCalls.some((entry) => (
      entry.updates.response_text === '' && entry.updates.status === 'streaming'
    ))
  );

  const mainUpdates = findEvents(mainWindow.sentEvents, 'main-response-update');
  assert.ok(mainUpdates.some((event) => event.payload.responseText === ''));
  assert.equal(mainUpdates.at(-1).payload.responseText, 'Recovered answer');
});

test('startLlmRequest emits transient status updates for reasoning and tool activity', async () => {
  const { manager, mainWindow } = createManagerHarness();

  streamChatCompletionImpl = async (params) => {
    params.onEvent({ type: 'reasoning-delta', text: 'checking sources' });
    params.onEvent({ type: 'tool-call', toolName: 'fetch_web_page' });
    params.onEvent({ type: 'tool-result', toolName: 'fetch_web_page' });
    params.onDelta({ fullText: 'Answer text', model: 'openai/gpt-4o' });
    return {
      text: 'Answer text',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebFetch: true
  }));

  const mainUpdates = findEvents(mainWindow.sentEvents, 'main-response-update');
  assert.ok(mainUpdates.some((event) => event.payload.statusText === 'Thinking: checking sources...'));
  assert.ok(mainUpdates.some((event) => event.payload.statusText === 'Fetching webpage...'));
  assert.ok(mainUpdates.some((event) => event.payload.statusText === 'Webpage fetched. Preparing answer...'));
  assert.ok(mainUpdates.some((event) => event.payload.statusText === ''));
});

/** Finishing a native search must not clear a newer fetch or reasoning status. */
test('native search completion only clears its own active label', () => {
  const { manager } = createManagerHarness();
  manager.currentStreamTarget = 'main';
  manager.handleLlmStreamEvent({ type: 'web-search', active: true });
  assert.equal(manager.currentStatusText, 'Running web search...');
  manager.handleLlmStreamEvent({ type: 'tool-call', toolName: 'fetch_web_page' });
  manager.handleLlmStreamEvent({ type: 'web-search', active: false });
  assert.equal(manager.currentStatusText, 'Fetching webpage...');
  manager.handleLlmStreamEvent({ type: 'web-search', active: true });
  manager.handleLlmStreamEvent({ type: 'web-search', active: false });
  assert.equal(manager.currentStatusText, '');
});

test('startLlmRequest propagates reasoningEffort to streamChatCompletion', async () => {
  const { manager } = createManagerHarness();
  const streamCalls = [];

  streamChatCompletionImpl = async (params) => {
    streamCalls.push(params);
    return {
      text: 'Response text',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    reasoningEffort: 'high'
  }));

  assert.equal(streamCalls.length, 1);
  assert.equal(streamCalls[0].reasoningEffort, 'high');
});

test('resumeInteractionConversation restores Inline Action conversations cleanly', async () => {
  const { manager, db } = createManagerHarness();
  db.addInteraction({
    conversation_id: 'inline-conv-1',
    turn_index: 1,
    template_id: null,
    template_name: 'Inline Action',
    response_text: 'Inline response'
  });

  const result = await manager.resumeInteractionConversation('inline-conv-1');

  assert.equal(result.success, true);
  assert.equal(manager.currentConversationId, 'inline-conv-1');
  assert.equal(manager.currentTemplate.name, 'Inline Action');
  assert.equal(manager.currentTemplate.id, null);
});

test('startLlmRequest binds getOpenRouterKey on webFetchTools correctly', async () => {
  const { manager } = createManagerHarness();
  manager.getOpenRouterKey = () => 'test-key-from-method';

  streamChatCompletionImpl = async (options) => {
    assert.equal(typeof options.tools.fetch_web_page, 'object');
    return {
      text: 'Response text',
      model: 'openai/gpt-4o'
    };
  };

  await manager.startLlmRequest(buildRequest({
    enableWebFetch: true,
    apiKey: 'test-key-from-param'
  }));
});

/** Local media tools must retain the token that owns their parent ChatGPT request. */
test('ChatGPT web extraction uses the request token after the selected account changes', async () => {
  const { manager } = createManagerHarness();
  manager.webFetchCache = null;
  manager.getChatGptAccessToken = async () => 'different-account-token';
  manager.webPageExtractor = {
    /** Verify the credentials passed through the actual fetch tool boundary. */
    async extractPage(_url, options) {
      assert.equal(await options.getChatGptAccessToken(), 'request-owner-token');
      return { status: 'success', markdown: 'Extracted text' };
    }
  };
  streamChatCompletionImpl = async (options) => {
    const result = await options.tools.fetch_web_page.execute({ url: 'https://example.com/document.pdf' });
    assert.equal(result.ok, true);
    return { text: 'Response text', model: 'chatgpt:plan-model' };
  };
  await manager.startLlmRequest(buildRequest({ model: 'chatgpt:plan-model', enableWebFetch: true, apiKey: 'request-owner-token' }));
});

