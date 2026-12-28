/**
 * Unit tests for one-off action folders, metadata timestamps, and follow-up promotion.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TemplateDatabase = require('../database');
const WorkflowManager = require('../workflow-manager');

/**
 * Create a temporary SQLite database path for one test.
 * @returns {string}
 */
function createTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-folders-test-'));
  return path.join(dir, 'test.db');
}

test('getConversationsMetadata returns normalized timestamps, IDs, template_id, and preview_text', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);
  try {
    const grammar = db.addTemplate({ name: 'Fix Grammar', prompt: 'Fix {{input}}' });
    db.addInteraction({
      conversation_id: 'conv-meta-1',
      turn_index: 1,
      template_id: grammar.id,
      template_name: grammar.name,
      model: 'openai/gpt-4o',
      prompt_text: 'Fix this sentence',
      input_text: 'me goes store yesterday',
      response_text: 'I went to the store yesterday.',
      status: 'completed',
      created_at: '2026-12-20 14:30:00',
      updated_at: '2026-12-20 14:31:00'
    });

    const rows = db.getConversationsMetadata(10, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'conv-meta-1');
    assert.equal(rows[0].conversation_id, 'conv-meta-1');
    assert.equal(rows[0].template_id, grammar.id);
    assert.equal(rows[0].created_at, '2026-12-20T14:30:00.000Z');
    assert.equal(rows[0].updated_at, '2026-12-20T14:31:00.000Z');
    assert.equal(rows[0].latest_time, '2026-12-20T14:31:00.000Z');
    assert.equal(rows[0].preview_text, 'me goes store yesterday');
  } finally {
    db.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
});

test('regular queries exclude untitled one-offs while folders group by live action, rename, delete, and promote', () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);
  try {
    const chatTemplate = db.getTemplateByName('Chat');
    const fixAction = db.addTemplate({ name: 'Fix Grammar', prompt: 'Fix {{input}}' });
    const translateAction = db.addTemplate({ name: 'Translate', prompt: 'Translate {{input}}' });

    db.addInteraction({
      conversation_id: 'chat-untitled',
      turn_index: 1,
      template_id: chatTemplate.id,
      template_name: 'Chat',
      model: 'openai/gpt-4o',
      prompt_text: 'New chat in flight',
      status: 'completed',
      updated_at: '2026-12-20T10:00:00.000Z'
    });

    db.addInteraction({
      conversation_id: 'fix-oneoff-1',
      turn_index: 1,
      template_id: fixAction.id,
      template_name: 'Fix Grammar',
      model: 'openai/gpt-4o',
      prompt_text: 'Fix this',
      input_text: 'She dont like apples',
      status: 'completed',
      updated_at: '2026-12-20T12:00:00.000Z'
    });

    db.addInteraction({
      conversation_id: 'fix-titled',
      turn_index: 1,
      template_id: fixAction.id,
      template_name: 'Fix Grammar',
      title: 'Email Grammar Review',
      model: 'openai/gpt-4o',
      prompt_text: 'Fix email',
      status: 'completed',
      updated_at: '2026-12-20T11:00:00.000Z'
    });

    db.addInteraction({
      conversation_id: 'translate-oneoff-1',
      turn_index: 1,
      template_id: translateAction.id,
      template_name: 'Translate',
      model: 'openai/gpt-4o',
      prompt_text: 'Translate hello',
      input_text: 'Bonjour',
      status: 'completed',
      updated_at: '2026-12-20T13:00:00.000Z'
    });

    assert.equal(db.getRegularConversationsCount(), 2);
    assert.deepEqual(
      db.getRegularConversationsMetadata(10, 0).map((r) => r.conversation_id),
      ['fix-titled', 'chat-untitled']
    );

    const folders = db.getOneOffActionFolders();
    assert.deepEqual(
      folders.map((f) => ({ folderKey: f.folderKey, name: f.name, count: f.count, isDeletedGroup: f.isDeletedGroup })),
      [
        { folderKey: `action:${translateAction.id}`, name: 'Translate', count: 1, isDeletedGroup: false },
        { folderKey: `action:${fixAction.id}`, name: 'Fix Grammar', count: 1, isDeletedGroup: false }
      ]
    );

    db.updateTemplate(fixAction.id, { ...fixAction, name: 'Polish Grammar' });
    const renamedFolders = db.getOneOffActionFolders();
    assert.equal(renamedFolders[1].name, 'Polish Grammar');
    assert.equal(renamedFolders[1].folderKey, `action:${fixAction.id}`);

    db.deleteTemplate(translateAction.id);
    const afterDeleteFolders = db.getOneOffActionFolders();
    assert.deepEqual(
      afterDeleteFolders.map((f) => ({ folderKey: f.folderKey, name: f.name, isDeletedGroup: f.isDeletedGroup })),
      [
        { folderKey: `action:${fixAction.id}`, name: 'Polish Grammar', isDeletedGroup: false },
        { folderKey: 'deleted-actions', name: 'Deleted Actions', isDeletedGroup: true }
      ]
    );

    const viewedDeleted = db.getInteractionsByConversationId('translate-oneoff-1');
    assert.equal(viewedDeleted.length, 1);
    assert.equal(viewedDeleted[0].title, null);
    assert.equal(viewedDeleted[0].template_name, 'Translate');
    assert.equal(db.getOneOffFolderConversations('deleted-actions', 10, 0).length, 1);

    db.updateConversationTitle('fix-oneoff-1', 'Apple Sentence Fix');
    assert.equal(db.getRegularConversationsCount(), 3);
    const finalFolders = db.getOneOffActionFolders();
    assert.deepEqual(finalFolders.map((f) => f.folderKey), ['deleted-actions']);
  } finally {
    db.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
});

test('maybeGenerateChatTitle falls back to follow-up prompt when title generation returns null or throws', async () => {
  const dbPath = createTempDbPath();
  const db = new TemplateDatabase(dbPath);
  const broadcasts = [];
  try {
    const action = db.addTemplate({ name: 'Summarize', prompt: 'Summarize {{input}}' });
    db.addInteraction({
      conversation_id: 'conv-promote-null',
      turn_index: 1,
      template_id: action.id,
      template_name: action.name,
      model: 'openai/gpt-4o',
      prompt_text: 'Summarize article',
      status: 'completed'
    });
    db.addInteraction({
      conversation_id: 'conv-promote-throw',
      turn_index: 1,
      template_id: action.id,
      template_name: action.name,
      model: 'openai/gpt-4o',
      prompt_text: 'Summarize book',
      status: 'completed'
    });

    const manager = new WorkflowManager(
      { isDestroyed: () => false, webContents: { send: (ch, payload) => broadcasts.push({ ch, payload }) } },
      db,
      null,
      null,
      {
        async generateChatTitle({ promptText }) {
          if (promptText.includes('throw')) {
            throw new Error('Network error');
          }
          return null;
        }
      }
    );

    await manager.maybeGenerateChatTitle({
      conversationId: 'conv-promote-null',
      promptText: 'Summarize article\n\nFollow-up: Can you list key dates?',
      fallbackPromptText: 'Can you list key dates?',
      isFollowUp: true
    });
    await manager.maybeGenerateChatTitle({
      conversationId: 'conv-promote-throw',
      promptText: 'throw test',
      fallbackPromptText: 'Explain chapter three briefly',
      isFollowUp: true
    });

    assert.equal(db.getConversationTitle('conv-promote-null'), 'Can you list key dates?');
    assert.equal(db.getConversationTitle('conv-promote-throw'), 'Explain chapter three briefly');
    assert.equal(db.getOneOffActionFolders().length, 0);
    assert.equal(db.getRegularConversationsCount(), 2);
    assert.ok(broadcasts.some((entry) => entry.ch === 'interaction-updated'));
  } finally {
    db.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
});
