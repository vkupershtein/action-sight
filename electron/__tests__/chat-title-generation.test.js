/**
 * Unit test suite for Chat Title Generation logic.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const TemplateDatabase = require('../database');
const WorkflowManager = require('../workflow-manager');
const { SETTINGS_FILE_NAME } = require('../global-settings-manager');

/**
 * Helper to create a temporary database file path.
 * @returns {string}
 */
function createTempDbPath() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-catcher-title-test-'));
  return path.join(tmpDir, 'test-prompts.db');
}

/**
 * Helper to create a temporary user data directory path.
 * @returns {string}
 */
function createTempUserDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-catcher-user-data-'));
}

test('sanitizeGeneratedTitle cleans up raw LLM title responses', () => {
  const wm = new WorkflowManager(null, null, null);
  assert.equal(wm.sanitizeGeneratedTitle('  "Title: How to Fix Bugs"  '), 'How to Fix Bugs');
  assert.equal(wm.sanitizeGeneratedTitle('**Exploring Quantum Computing**'), 'Exploring Quantum Computing');
  assert.equal(wm.sanitizeGeneratedTitle('`Refactoring Database Code`'), 'Refactoring Database Code');
  assert.equal(wm.sanitizeGeneratedTitle('title:   Translate Document to French  '), 'Translate Document to French');
  assert.equal(wm.sanitizeGeneratedTitle(''), '');
  assert.equal(wm.sanitizeGeneratedTitle(null), '');
});

test('TemplateDatabase.updateConversationTitle updates title on all turns while preserving template_name', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);

  db.addInteraction({
    conversation_id: 'conv-123',
    turn_index: 1,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'Hello world',
    status: 'completed'
  });

  db.addInteraction({
    conversation_id: 'conv-123',
    turn_index: 2,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'Tell me more',
    status: 'completed'
  });

  const updated = db.updateConversationTitle('conv-123', '   Greeting Discussion   ');
  assert.equal(updated.length, 2);
  assert.equal(updated[0].title, 'Greeting Discussion');
  assert.equal(updated[0].template_name, 'Chat');
  assert.equal(updated[1].title, 'Greeting Discussion');
  assert.equal(updated[1].template_name, 'Chat');

  const metadata = db.getConversationsMetadata(10, 0);
  assert.equal(metadata.length, 1);
  assert.equal(metadata[0].title, 'Greeting Discussion');
  assert.equal(metadata[0].template_name, 'Chat');

  db.close();
});

test('maybeGenerateChatTitle executes background title generation when task_models.title_generation is present', async () => {
  const dbPath = createTempDbPath();
  const userDataDir = createTempUserDataDir();
  const db = new TemplateDatabase(dbPath);

  const settingsContent = {
    task_models: {
      title_generation: 'google/gemini-2.5-flash-lite'
    }
  };
  fs.writeFileSync(path.join(userDataDir, SETTINGS_FILE_NAME), JSON.stringify(settingsContent));

  let broadcastedEvent = null;
  let broadcastedPayload = null;
  const mockMainWindow = {
    isDestroyed: () => false,
    webContents: {
      send: (evt, payload) => {
        broadcastedEvent = evt;
        broadcastedPayload = payload;
      }
    }
  };

  let mockAiCalled = false;
  let mockAiParams = null;
  const mockAiProviderClient = {
    generateChatCompletion: async (params) => {
      mockAiCalled = true;
      mockAiParams = params;
      return { text: 'Title: Quantum Physics Intro' };
    }
  };

  const wm = new WorkflowManager(mockMainWindow, db, null);
  wm.getUserDataPath = () => userDataDir;
  wm.aiProviderClient = mockAiProviderClient;
  wm.getOpenRouterKey = () => 'test-api-key';

  db.addInteraction({
    conversation_id: 'conv-456',
    turn_index: 1,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'What is quantum entanglement?',
    status: 'completed'
  });

  await wm.maybeGenerateChatTitle({
    conversationId: 'conv-456',
    promptText: 'What is quantum entanglement?',
    apiKey: 'test-api-key'
  });

  await new Promise((r) => setTimeout(r, 100));

  assert.equal(mockAiCalled, true);
  assert.equal(mockAiParams.model, 'google/gemini-2.5-flash-lite');
  assert.equal(broadcastedEvent, 'interaction-updated');
  assert.equal(broadcastedPayload.title, 'Quantum Physics Intro');
  assert.equal(broadcastedPayload.template_name, 'Chat');

  const updatedInteractions = db.getInteractionsByConversationId('conv-456');
  assert.equal(updatedInteractions[0].title, 'Quantum Physics Intro');
  assert.equal(updatedInteractions[0].template_name, 'Chat');

  db.close();
});

test('maybeGenerateChatTitle skips generation when task_models.title_generation is missing', async () => {
  const dbPath = createTempDbPath();
  const userDataDir = createTempUserDataDir();
  const db = new TemplateDatabase(dbPath);

  fs.writeFileSync(path.join(userDataDir, SETTINGS_FILE_NAME), JSON.stringify({}));

  let mockAiCalled = false;
  const mockAiProviderClient = {
    generateChatCompletion: async () => {
      mockAiCalled = true;
      return { text: 'Title Should Not Generate' };
    }
  };

  const wm = new WorkflowManager(null, db, null);
  wm.getUserDataPath = () => userDataDir;
  wm.aiProviderClient = mockAiProviderClient;
  wm.getOpenRouterKey = () => 'test-api-key';

  db.addInteraction({
    conversation_id: 'conv-789',
    turn_index: 1,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'Hello',
    status: 'completed'
  });

  await wm.maybeGenerateChatTitle({
    conversationId: 'conv-789',
    promptText: 'Hello',
    apiKey: 'test-api-key'
  });

  await new Promise((r) => setTimeout(r, 50));

  assert.equal(mockAiCalled, false);
  const interactions = db.getInteractionsByConversationId('conv-789');
  assert.equal(interactions[0].template_name, 'Chat');
  assert.equal(interactions[0].title, null);

  db.close();
});

test('maybeGenerateChatTitle keeps Chat title on API error', async () => {
  const dbPath = createTempDbPath();
  const userDataDir = createTempUserDataDir();
  const db = new TemplateDatabase(dbPath);

  fs.writeFileSync(
    path.join(userDataDir, SETTINGS_FILE_NAME),
    JSON.stringify({ task_models: { title_generation: 'google/gemini-2.5-flash-lite' } })
  );

  const mockAiProviderClient = {
    generateChatCompletion: async () => {
      throw new Error('API Rate limit exceeded');
    }
  };

  const wm = new WorkflowManager(null, db, null);
  wm.getUserDataPath = () => userDataDir;
  wm.aiProviderClient = mockAiProviderClient;
  wm.getOpenRouterKey = () => 'test-api-key';

  db.addInteraction({
    conversation_id: 'conv-error',
    turn_index: 1,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'Prompt causing error',
    status: 'completed'
  });

  await wm.maybeGenerateChatTitle({
    conversationId: 'conv-error',
    promptText: 'Prompt causing error',
    apiKey: 'test-api-key'
  });

  await new Promise((r) => setTimeout(r, 50));

  const interactions = db.getInteractionsByConversationId('conv-error');
  assert.equal(interactions[0].template_name, 'Chat');
  assert.equal(interactions[0].title, null);

  db.close();
});

test('follow-up prompts inherit conversation title and preserve template_name as Chat', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);

  db.addInteraction({
    conversation_id: 'conv-followup',
    turn_index: 1,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'What is AI?',
    status: 'completed'
  });
  db.updateConversationTitle('conv-followup', 'Artificial Intelligence Intro');

  const turn2 = db.addInteraction({
    conversation_id: 'conv-followup',
    turn_index: 2,
    template_name: 'Chat',
    model: 'openrouter/auto',
    prompt_text: 'Can you give examples?',
    status: 'completed'
  });

  assert.equal(turn2.template_name, 'Chat');
  assert.equal(turn2.title, 'Artificial Intelligence Intro');

  const metadata = db.getConversationsMetadata(10, 0);
  assert.equal(metadata[0].title, 'Artificial Intelligence Intro');
  assert.equal(metadata[0].template_name, 'Chat');

  db.close();
});

test('database backfills legacy Chat interactions where template_name was mutated, while leaving non-chat actions untouched', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);

  const chatTemplate = db.getTemplateByName('Chat');
  assert.ok(chatTemplate);

  // 1. Insert legacy Chat record where template_name was mutated to 'Quantum Physics Intro'
  db.db.prepare(`
    INSERT INTO interactions (conversation_id, turn_index, template_id, template_name, title, model, prompt_text, status)
    VALUES ('legacy-chat-1', 1, ?, 'Quantum Physics Intro', NULL, 'openrouter/auto', 'Explain physics', 'completed')
  `).run(chatTemplate.id);

  // 2. Insert non-chat action record (e.g. 'Summarize Document' or custom action)
  const summarizeTemplate = db.addTemplate({ name: 'Summarize Document', prompt: 'Summarize' });
  db.db.prepare(`
    INSERT INTO interactions (conversation_id, turn_index, template_id, template_name, title, model, prompt_text, status)
    VALUES ('action-summarize-1', 1, ?, 'Summarize Document', NULL, 'openrouter/auto', 'Summarize this', 'completed')
  `).run(summarizeTemplate.id);

  // Run backfill
  db.backfillLegacyInteractionTitles();

  const chatRows = db.getInteractionsByConversationId('legacy-chat-1');
  assert.equal(chatRows[0].template_name, 'Chat');
  assert.equal(chatRows[0].title, 'Quantum Physics Intro');

  const actionRows = db.getInteractionsByConversationId('action-summarize-1');
  assert.equal(actionRows[0].template_name, 'Summarize Document');
  assert.equal(actionRows[0].title, null);

  db.close();
});
