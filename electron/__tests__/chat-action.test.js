const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const TemplateDatabase = require('../database');

function isChatTool(tool) {
  if (!tool || typeof tool !== 'object') return false;
  const nameMatch = String(tool.name || '').trim().toLowerCase() === 'chat';
  const syncIdMatch = String(tool.sync_id || '').trim().toLowerCase() === 'chat-basic';
  return nameMatch || syncIdMatch;
}

function getDefaultOrChatToolId(templates, defaultTemplateId) {
  if (!Array.isArray(templates) || templates.length === 0) return null;
  const pinnedId = Number(defaultTemplateId);
  if (Number.isFinite(pinnedId) && pinnedId > 0 && templates.some((t) => Number(t.id) === pinnedId)) {
    return pinnedId;
  }
  const chatTool = templates.find((t) => isChatTool(t));
  if (chatTool && Number.isFinite(Number(chatTool.id)) && Number(chatTool.id) > 0) {
    return Number(chatTool.id);
  }
  const firstId = Number(templates[0]?.id);
  return Number.isFinite(firstId) && firstId > 0 ? firstId : null;
}

function getOrderedToolsForSidebar(templates, defaultTemplateId) {
  if (!Array.isArray(templates) || templates.length === 0) return [];
  const pinnedId = Number(defaultTemplateId);
  const hasPinned = Number.isFinite(pinnedId) && pinnedId > 0;

  const pinnedTools = hasPinned ? templates.filter((tool) => Number(tool.id) === pinnedId) : [];
  const unpinnedTools = hasPinned ? templates.filter((tool) => Number(tool.id) !== pinnedId) : [...templates];

  const chatTools = unpinnedTools.filter((tool) => isChatTool(tool));
  const otherTools = unpinnedTools.filter((tool) => !isChatTool(tool));

  return [...pinnedTools, ...chatTools, ...otherTools];
}

function createTempDbPath() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-catcher-chat-test-'));
  return path.join(tmpDir, 'test-prompts.db');
}

test('isChatTool accurately identifies Chat action by name or sync_id', () => {
  assert.equal(isChatTool({ name: 'Chat' }), true);
  assert.equal(isChatTool({ name: 'chat' }), true);
  assert.equal(isChatTool({ sync_id: 'chat-basic' }), true);
  assert.equal(isChatTool({ name: 'Rewrite for Clarity' }), false);
  assert.equal(isChatTool(null), false);
});

test('getOrderedToolsForSidebar places Chat first when unpinned, and after pinned action when another is pinned', () => {
  const chat = { id: 1, name: 'Chat', sync_id: 'chat-basic' };
  const actionA = { id: 2, name: 'Action A' };
  const actionB = { id: 3, name: 'Action B' };
  const templates = [actionA, chat, actionB];

  // Case 1: No pinned action -> Chat comes first
  const ordered1 = getOrderedToolsForSidebar(templates, null);
  assert.deepEqual(ordered1.map((t) => t.id), [1, 2, 3]);

  // Case 2: Action B is pinned -> Action B, Chat, Action A
  const ordered2 = getOrderedToolsForSidebar(templates, 3);
  assert.deepEqual(ordered2.map((t) => t.id), [3, 1, 2]);

  // Case 3: Chat itself is pinned -> Chat, Action A, Action B
  const ordered3 = getOrderedToolsForSidebar(templates, 1);
  assert.deepEqual(ordered3.map((t) => t.id), [1, 2, 3]);
});

test('getDefaultOrChatToolId returns pinned id if valid, otherwise Chat id, otherwise first template id', () => {
  const chat = { id: 10, name: 'Chat', sync_id: 'chat-basic' };
  const actionA = { id: 20, name: 'Action A' };
  const templates = [actionA, chat];

  // No pin -> returns Chat id (10)
  assert.equal(getDefaultOrChatToolId(templates, null), 10);

  // Valid pin -> returns pinned id (20)
  assert.equal(getDefaultOrChatToolId(templates, 20), 20);

  // Invalid pin -> falls back to Chat id (10)
  assert.equal(getDefaultOrChatToolId(templates, 999), 10);

  // No Chat in templates -> returns first template id (20)
  assert.equal(getDefaultOrChatToolId([actionA], null), 20);
});

test('TemplateDatabase prevents deleting and renaming Chat action', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);

  try {
    const chat = db.getTemplateByName('Chat');
    assert.ok(chat, 'Chat template should be seeded on initialization');
    assert.equal(db.isChatTemplate(chat.id), true);

    // Attempting to rename Chat preserves the name 'Chat'
    const updated = db.updateTemplate(chat.id, {
      ...chat,
      name: 'Renamed Chat',
      prompt: 'Updated prompt text for Chat'
    });
    assert.equal(updated.name, 'Chat');
    assert.equal(updated.prompt, 'Updated prompt text for Chat');

    // Attempting to delete Chat throws an error
    assert.throws(() => {
      db.deleteTemplate(chat.id);
    }, /cannot be deleted/);

    // markTemplateDeleted returns false for Chat
    assert.equal(db.markTemplateDeleted(chat.id, 'client-id', new Date().toISOString()), false);

    // Verify Chat is still present in database
    const loaded = db.getTemplate(chat.id);
    assert.ok(loaded !== null);
    assert.equal(loaded.name, 'Chat');
  } finally {
    db.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
});

test('TemplateDatabase lazily converts orphaned conversation turns to Chat action and preserves original title', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);

  try {
    const chatTemplate = db.getTemplateByName('Chat');
    assert.ok(chatTemplate);

    const customTemplate = db.addTemplate({
      name: 'Translate to Spanish',
      prompt: 'Translate {{input}} to Spanish'
    });

    const turn1 = db.addInteraction({
      conversation_id: 'conv-orphaned-1',
      turn_index: 1,
      template_id: customTemplate.id,
      template_name: 'Translate to Spanish',
      model: 'openrouter/auto',
      prompt_text: 'Hello world',
      response_text: 'Hola mundo',
      status: 'completed'
    });

    const turn2 = db.addInteraction({
      conversation_id: 'conv-orphaned-1',
      turn_index: 2,
      template_id: customTemplate.id,
      template_name: 'Translate to Spanish',
      model: 'openrouter/auto',
      prompt_text: 'How are you?',
      response_text: '¿Cómo estás?',
      status: 'completed'
    });

    assert.equal(turn1.template_name, 'Translate to Spanish');
    assert.equal(turn2.template_name, 'Translate to Spanish');

    db.deleteTemplate(customTemplate.id);

    const turnsBeforeFetch = db.fetchRawInteractionsByConversationId('conv-orphaned-1');
    assert.equal(turnsBeforeFetch[0].template_name, 'Translate to Spanish');

    const turnsAfterFetch = db.getInteractionsByConversationId('conv-orphaned-1');
    assert.equal(turnsAfterFetch.length, 2);
    assert.equal(turnsAfterFetch[0].template_id, chatTemplate.id);
    assert.equal(turnsAfterFetch[0].template_name, 'Chat');
    assert.equal(turnsAfterFetch[0].title, 'Translate to Spanish');
    assert.equal(turnsAfterFetch[1].template_id, chatTemplate.id);
    assert.equal(turnsAfterFetch[1].template_name, 'Chat');
    assert.equal(turnsAfterFetch[1].title, 'Translate to Spanish');
  } finally {
    db.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
});
