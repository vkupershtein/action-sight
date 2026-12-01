const test = require('node:test');
const assert = require('node:assert/strict');
const WorkflowManager = require('../workflow-manager');

/**
 * Create a lightweight WorkflowManager harness with in-memory DB and mock mainWindow.
 * @param {object} [aiExecutionEngine] Optional injected AI execution engine stub.
 * @returns {{manager: WorkflowManager, db: object, sentEvents: Array<{channel: string, payload: unknown}>}}
 */
function createManagerHarness(aiExecutionEngine = null) {
  const sentEvents = [];
  const interactions = [];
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
      const saved = { id: nextId++, ...record };
      interactions.push(saved);
      return saved;
    },
    updateInteraction(id, updates) {
      const target = interactions.find((item) => item.id === id);
      if (!target) return null;
      Object.assign(target, updates);
      return target;
    },
    getInteractionsByConversationId(conversationId) {
      return interactions.filter((item) => item.conversation_id === conversationId);
    },
    getNextTurnIndex(conversationId) {
      return interactions.filter((item) => item.conversation_id === conversationId).length + 1;
    },
    getTemplateById() {
      return null;
    },
    getTemplateByName() {
      return null;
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
