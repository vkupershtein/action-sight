/**
 * Unit test suite for Chat Title Generation logic.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const TemplateDatabase = require('../database');

/**
 * Helper to create a temporary database file path.
 * @returns {string}
 */
function createTempDbPath() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-catcher-title-test-'));
  return path.join(tmpDir, 'test-prompts.db');
}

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
