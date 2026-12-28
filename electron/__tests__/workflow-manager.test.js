const test = require('node:test');
const assert = require('node:assert/strict');
const WorkflowManager = require('../workflow-manager');

/**
 * Create a lightweight WorkflowManager harness with in-memory DB and mock mainWindow.
 * @param {object} [aiExecutionEngine] Optional injected AI execution engine stub.
 * @returns {{manager: WorkflowManager, db: object, sentEvents: Array<{channel: string, payload: unknown}>}}
 */
function createManagerHarness(aiExecutionEngine = null, options = {}) {
  const sentEvents = [];
  const interactions = [];
  const templates = new Map((options.templates || []).map((tpl) => [tpl.id, tpl]));
  const chatTemplateIds = new Set(options.chatTemplateIds || []);
  let nextId = 1;

  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    hide: () => {},
    show: () => {},
    focus: () => {},
    setSkipTaskbar: () => {},
    webContents: {
      send: (channel, payload) => {
        sentEvents.push({ channel, payload });
      }
    }
  };

  const db = {
    interactions,
    addInteraction(record) {
      const saved = { id: nextId++, title: null, ...record };
      interactions.push(saved);
      return saved;
    },
    updateInteraction(id, updates) {
      const target = interactions.find((item) => item.id === id);
      if (!target) return null;
      Object.assign(target, updates);
      return target;
    },
    getInteractionByConversationTurn(conversationId, turnIndex) {
      return interactions.find(
        (item) => item.conversation_id === conversationId && item.turn_index === turnIndex
      ) || null;
    },
    getInteractionsByConversationId(conversationId) {
      return interactions.filter((item) => item.conversation_id === conversationId);
    },
    getConversationTitle(conversationId) {
      const found = interactions.find(
        (item) => item.conversation_id === conversationId && typeof item.title === 'string' && item.title.trim().length > 0
      );
      return found ? found.title.trim() : null;
    },
    updateConversationTitle(conversationId, title) {
      const cleanTitle = typeof title === 'string' ? title.trim() : '';
      if (!cleanTitle) return [];
      const rows = interactions.filter((item) => item.conversation_id === conversationId);
      for (const row of rows) {
        row.title = cleanTitle;
      }
      return rows;
    },
    getNextTurnIndex(conversationId) {
      return interactions.filter((item) => item.conversation_id === conversationId).length + 1;
    },
    getTemplate(id) {
      return templates.get(id) ?? null;
    },
    getTemplateById(id) {
      return templates.get(id) ?? null;
    },
    getTemplateByName() {
      return null;
    },
    isChatTemplate(id) {
      return chatTemplateIds.has(id);
    }
  };

  const manager = new WorkflowManager(mainWindow, db, null, null, aiExecutionEngine);
  return { manager, db, sentEvents };
}

test('startLlmRequest delegates execution to aiExecutionEngine and persists completed interaction', async () => {
  const executedInputs = [];
  const stubEngine = {
    getActiveProviderId: () => null,
    abortActive: () => false,
    async execute(input, callbacks) {
      executedInputs.push(input);
      callbacks.onStart({
        providerId: 'openrouter',
        primaryModel: input.model,
        candidates: [input.model],
        credential: 'test-key'
      });
      callbacks.onAttempt({ model: input.model, attemptIndex: 0, retryCount: 0 });
      callbacks.onDelta({ fullText: 'Streamed reply', model: input.model });
      callbacks.onComplete({ text: 'Streamed reply', model: input.model, sources: [] });
      return { status: 'completed', text: 'Streamed reply', model: input.model, sources: [] };
    },
    async generateChatTitle() {
      return null;
    }
  };

  const { manager, db, sentEvents } = createManagerHarness(stubEngine);

  await manager.startLlmRequest({
    templateId: 1,
    templateName: 'Rewrite',
    messages: [{ role: 'user', content: 'Polish this sentence.' }],
    model: 'openai/gpt-4o',
    streamTarget: 'main'
  });

  assert.equal(executedInputs.length, 1);
  assert.equal(executedInputs[0].promptText, 'Polish this sentence.');
  assert.equal(db.interactions.length, 1);
  assert.equal(db.interactions[0].status, 'completed');
  assert.equal(db.interactions[0].response_text, 'Streamed reply');
  assert.ok(sentEvents.some((evt) => evt.channel === 'interaction-created'));
  assert.ok(sentEvents.some((evt) => evt.channel === 'main-response-complete'));
});

test('resumeInteractionConversation restores Inline Action conversations cleanly', async () => {
  const { manager, db } = createManagerHarness();
  manager.showResponseReview = () => {};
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

/**
 * Create a stub AI execution engine that records execute and generateChatTitle calls.
 * @param {string|null} [generatedTitle] Title returned by generateChatTitle.
 * @returns {{engine: object, executedInputs: Array<object>, titleInputs: Array<object>}}
 */
function createRecordingEngine(generatedTitle = 'Generated Title') {
  const executedInputs = [];
  const titleInputs = [];
  const engine = {
    getActiveProviderId: () => null,
    abortActive: () => false,
    async execute(input, callbacks) {
      executedInputs.push(input);
      callbacks.onStart({
        providerId: 'openrouter',
        primaryModel: input.model,
        candidates: [input.model],
        credential: 'test-key'
      });
      callbacks.onComplete({ text: 'ok', model: input.model, sources: [] });
      return { status: 'completed', text: 'ok', model: input.model, sources: [] };
    },
    async generateChatTitle(input) {
      titleInputs.push(input);
      return generatedTitle;
    }
  };
  return { engine, executedInputs, titleInputs };
}

test('one-off turn 1 action disables prompt caching and skips title generation', async () => {
  const { engine, executedInputs, titleInputs } = createRecordingEngine();
  const { manager } = createManagerHarness(engine, {
    templates: [{ id: 10, name: 'Rewrite', allow_pre_send_input: 0 }]
  });

  await manager.startLlmRequest({
    templateId: 10,
    templateName: 'Rewrite',
    messages: [{ role: 'user', content: 'Polish this.' }],
    model: 'anthropic/claude-sonnet-4.5',
    enableWebSearch: false,
    enableWebFetch: false,
    turnIndex: 1,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[0].enablePromptCaching, false);
  assert.equal(titleInputs.length, 0);
});

test('chat mode action enables prompt caching and title generation on turn 1', async () => {
  const { engine, executedInputs, titleInputs } = createRecordingEngine('PDF Summary');
  const { manager, db } = createManagerHarness(engine, {
    templates: [{ id: 20, name: 'PDF Executive Summary', allow_pre_send_input: 1 }]
  });

  await manager.startLlmRequest({
    conversationId: 'conv-chat-mode',
    templateId: 20,
    templateName: 'PDF Executive Summary',
    messages: [{ role: 'user', content: 'Summarize this contract.' }],
    model: 'anthropic/claude-sonnet-4.5',
    enableWebSearch: false,
    enableWebFetch: false,
    turnIndex: 1,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[0].enablePromptCaching, true);
  assert.equal(titleInputs.length, 1);
  assert.equal(titleInputs[0].promptText, 'Summarize this contract.');
  assert.equal(db.getConversationTitle('conv-chat-mode'), 'PDF Summary');
});

test('one-off action with web access enables prompt caching and title generation on turn 1', async () => {
  const { engine, executedInputs, titleInputs } = createRecordingEngine('Web Search Title');
  const { manager } = createManagerHarness(engine, {
    templates: [{ id: 30, name: 'Web Research', allow_pre_send_input: 0 }]
  });

  await manager.startLlmRequest({
    conversationId: 'conv-web-1',
    templateId: 30,
    templateName: 'Web Research',
    messages: [{ role: 'user', content: 'Latest Node release' }],
    model: 'anthropic/claude-sonnet-4.5',
    enableWebSearch: true,
    enableWebFetch: false,
    turnIndex: 1,
    streamTarget: 'main'
  });
  await manager.startLlmRequest({
    conversationId: 'conv-web-2',
    templateId: 30,
    templateName: 'Web Research',
    messages: [{ role: 'user', content: 'Read this page' }],
    model: 'anthropic/claude-sonnet-4.5',
    enableWebSearch: false,
    enableWebFetch: true,
    turnIndex: 1,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[0].enablePromptCaching, true);
  assert.equal(executedInputs[1].enablePromptCaching, true);
  assert.equal(titleInputs.length, 2);
});

test('one-off action enables caching and generates title once when continued on turn 2', async () => {
  const { engine, executedInputs, titleInputs } = createRecordingEngine('Quantum Basics');
  const { manager, db } = createManagerHarness(engine, {
    templates: [{ id: 40, name: 'Explain', allow_pre_send_input: 0 }]
  });

  await manager.startLlmRequest({
    conversationId: 'conv-followup',
    templateId: 40,
    templateName: 'Explain',
    messages: [{ role: 'user', content: 'Explain quantum entanglement' }],
    model: 'anthropic/claude-sonnet-4.5',
    turnIndex: 1,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[0].enablePromptCaching, false);
  assert.equal(titleInputs.length, 0);

  await manager.startLlmRequest({
    conversationId: 'conv-followup',
    templateId: 40,
    templateName: 'Explain',
    messages: [
      { role: 'user', content: 'Explain quantum entanglement' },
      { role: 'assistant', content: 'Entanglement links particle states.' },
      { role: 'user', content: 'Give an analogy' }
    ],
    model: 'anthropic/claude-sonnet-4.5',
    turnIndex: 2,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[1].enablePromptCaching, true);
  assert.equal(titleInputs.length, 1);
  assert.equal(titleInputs[0].promptText, 'Explain quantum entanglement\n\nFollow-up: Give an analogy');
  assert.equal(db.getConversationTitle('conv-followup'), 'Quantum Basics');

  await manager.startLlmRequest({
    conversationId: 'conv-followup',
    templateId: 40,
    templateName: 'Explain',
    messages: [
      { role: 'user', content: 'Explain quantum entanglement' },
      { role: 'assistant', content: 'Entanglement links particle states.' },
      { role: 'user', content: 'Give an analogy' },
      { role: 'assistant', content: 'Like magic coins.' },
      { role: 'user', content: 'More details' }
    ],
    model: 'anthropic/claude-sonnet-4.5',
    turnIndex: 3,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[2].enablePromptCaching, true);
  assert.equal(titleInputs.length, 1);
});

test('regenerate turn does not trigger duplicate title generation', async () => {
  const { engine, executedInputs, titleInputs } = createRecordingEngine('Should Not Run');
  const { manager, db } = createManagerHarness(engine, {
    templates: [{ id: 50, name: 'Chat', allow_pre_send_input: 1 }],
    chatTemplateIds: [50]
  });

  db.addInteraction({
    conversation_id: 'conv-regen',
    turn_index: 1,
    template_id: 50,
    template_name: 'Chat',
    model: 'anthropic/claude-sonnet-4.5',
    prompt_text: 'Hello',
    response_text: 'Hi there',
    status: 'completed'
  });

  await manager.startLlmRequest({
    conversationId: 'conv-regen',
    templateId: 50,
    templateName: 'Chat',
    messages: [{ role: 'user', content: 'Hello' }],
    model: 'anthropic/claude-sonnet-4.5',
    turnIndex: 1,
    regenerate: true,
    streamTarget: 'main'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(executedInputs[0].enablePromptCaching, true);
  assert.equal(titleInputs.length, 0);
});
