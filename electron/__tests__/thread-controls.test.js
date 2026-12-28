const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const TemplateDatabase = require('../database');
const { AttachmentManager } = require('../../dist/electron/electron/attachment-manager');

/**
 * Create a temporary SQLite database for thread-control unit tests.
 * @returns {{ db: TemplateDatabase, tmpDir: string, cleanup: () => void }}
 */
function createTestDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-thread-ctrl-'));
  const dbPath = path.join(tmpDir, 'test-prompts.db');
  const db = new TemplateDatabase(dbPath);
  return {
    db,
    tmpDir,
    cleanup() {
      try {
        db.db.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (err) {
        console.error('Cleanup error:', err);
      }
    }
  };
}

test('forkConversation copies turns 1..N, preserves metadata, numbers branch titles cleanly, and emits V2 sync events', () => {
  const { db, cleanup } = createTestDb();
  try {
    const template = db.addTemplate({ name: 'Research Helper', prompt: 'Research: {{input}}' });
    const mutations = [];
    db.setMutationListener((event) => mutations.push(event));

    db.addInteraction({
      conversation_id: 'conv-src',
      turn_index: 1,
      template_id: template.id,
      template_name: template.name,
      title: 'Quantum Notes',
      model: 'openai/gpt-4o',
      prompt_text: 'Turn 1 prompt',
      input_text: 'Turn 1 input',
      response_text: 'Turn 1 answer',
      status: 'completed'
    });
    db.addInteraction({
      conversation_id: 'conv-src',
      turn_index: 2,
      template_id: template.id,
      template_name: template.name,
      model: 'anthropic/claude-sonnet-4',
      prompt_text: 'Turn 2 prompt',
      input_text: 'Turn 2 input',
      response_text: 'Turn 2 answer',
      status: 'completed'
    });
    db.addInteraction({
      conversation_id: 'conv-src',
      turn_index: 3,
      template_id: template.id,
      template_name: template.name,
      model: 'openai/gpt-4o',
      prompt_text: 'Turn 3 prompt',
      input_text: 'Turn 3 input',
      response_text: 'Turn 3 answer',
      status: 'completed'
    });

    mutations.length = 0;

    const firstFork = db.forkConversation('conv-src', 2);
    assert.ok(firstFork);
    assert.equal(firstFork.title, 'Quantum Notes (Branch)');
    assert.equal(firstFork.interactions.length, 2);
    assert.equal(firstFork.interactions[0].turn_index, 1);
    assert.equal(firstFork.interactions[1].turn_index, 2);
    assert.equal(firstFork.interactions[0].template_id, template.id);
    assert.equal(firstFork.interactions[1].model, 'anthropic/claude-sonnet-4');
    assert.equal(firstFork.interactions[1].title, 'Quantum Notes (Branch)');

    const upsertEvents = mutations.filter((m) => m.entity === 'interaction' && m.operation === 'upsert');
    assert.equal(upsertEvents.length, 2);

    const syncEvents = db.exportInteractionEventsSince(null);
    const forkedSyncEvents = syncEvents.filter((evt) => evt.conversation_id === firstFork.conversationId);
    assert.equal(forkedSyncEvents.length, 2);
    assert.equal(forkedSyncEvents[0].type, 'upsert');
    assert.equal(forkedSyncEvents[1].data.title, 'Quantum Notes (Branch)');

    const secondFork = db.forkConversation(firstFork.conversationId, 2);
    assert.ok(secondFork);
    assert.equal(secondFork.title, 'Quantum Notes (Branch 2)');

    const thirdFork = db.forkConversation(secondFork.conversationId, 1);
    assert.ok(thirdFork);
    assert.equal(thirdFork.title, 'Quantum Notes (Branch 3)');
  } finally {
    cleanup();
  }
});

test('regenerateInteractionTurn updates row in place, refreshes FTS5 index, and exports V2 sync event', () => {
  const { db, cleanup } = createTestDb();
  try {
    db.setSyncClientId('client-local-1');
    const created = db.addInteraction({
      conversation_id: 'conv-regen',
      turn_index: 1,
      template_name: 'Chat',
      title: 'Regen Test',
      model: 'openai/gpt-4o-mini',
      prompt_text: 'Explain photosynthesis',
      input_text: 'Explain photosynthesis',
      response_text: 'Old chloroplast explanation',
      status: 'completed',
      updated_at: '2026-01-01T00:00:00.000Z'
    });

    const beforeOldFts = db.searchInteractionsFts({ query: 'chloroplast', limit: 50 });
    assert.equal(beforeOldFts.length, 1);

    const mutations = [];
    db.setMutationListener((event) => mutations.push(event));

    const updated = db.regenerateInteractionTurn('conv-regen', 1, {
      model: 'anthropic/claude-3.7-sonnet',
      prompt_text: 'Explain cellular respiration',
      response_text: 'New mitochondria explanation',
      status: 'completed'
    });

    assert.ok(updated);
    assert.equal(updated.id, created.id);
    assert.equal(updated.model, 'anthropic/claude-3.7-sonnet');
    assert.equal(updated.response_text, 'New mitochondria explanation');
    assert.equal(updated.last_modified_by, 'client-local-1');

    const afterOldFts = db.searchInteractionsFts({ query: 'chloroplast', limit: 50 });
    assert.equal(afterOldFts.length, 0);
    const afterNewFts = db.searchInteractionsFts({ query: 'mitochondria', limit: 50 });
    assert.equal(afterNewFts.length, 1);
    assert.equal(afterNewFts[0].id, created.id);

    assert.equal(mutations.length, 1);
    assert.equal(mutations[0].entity, 'interaction');
    assert.equal(mutations[0].operation, 'upsert');

    const exported = db.exportInteractionEventsSince('2026-01-01T00:00:00.000Z');
    assert.equal(exported.length, 1);
    assert.equal(exported[0].conversation_id, 'conv-regen');
    assert.equal(exported[0].turn_index, 1);
    assert.equal(exported[0].data.response_text, 'New mitochondria explanation');
  } finally {
    cleanup();
  }
});

test('forkConversation clears usage_json on copied turns while regenerateInteractionTurn updates usage_json', () => {
  const { db, cleanup } = createTestDb();
  try {
    const usageJson = JSON.stringify({ inputTokens: 200, outputTokens: 100, totalTokens: 300, costUsd: 0.002, costSource: 'reported' });
    db.addInteraction({
      conversation_id: 'conv-usage',
      turn_index: 1,
      template_name: 'Chat',
      title: 'Usage Test',
      model: 'openai/gpt-4o',
      prompt_text: 'Hi',
      input_text: 'Hi',
      response_text: 'Hello',
      usage_json: usageJson,
      status: 'completed'
    });

    const forked = db.forkConversation('conv-usage', 1);
    assert.ok(forked);
    assert.equal(forked.interactions[0].usage_json, null);

    const newUsageJson = JSON.stringify({ inputTokens: 250, outputTokens: 150, totalTokens: 400, costUsd: 0.003, costSource: 'reported' });
    const regen = db.regenerateInteractionTurn('conv-usage', 1, {
      response_text: 'Hello again',
      usage_json: newUsageJson,
      status: 'completed'
    });
    assert.ok(regen);
    assert.equal(regen.usage_json, newUsageJson);

    const exported = db.exportInteractionEventsSince(null);
    const sourceEvent = exported.find((evt) => evt.conversation_id === 'conv-usage' && evt.turn_index === 1);
    assert.equal(sourceEvent.data.usage_json, newUsageJson);
  } finally {
    cleanup();
  }
});

test('AttachmentManager.copyTurnAttachments duplicates files into forked conversation so deleting source leaves fork intact', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-fork-att-'));
  try {
    const sourceDir = path.join(tmpDir, 'sources');
    const storeDir = path.join(tmpDir, 'store');
    fs.mkdirSync(sourceDir, { recursive: true });

    const imgPath = path.join(sourceDir, 'diagram.png');
    const imgBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    fs.writeFileSync(imgPath, imgBytes);

    const manager = new AttachmentManager({ baseDir: storeDir });
    const persisted = await manager.persistTurnAttachments('conv-orig', [
      { kind: 'image', name: 'diagram.png', path: imgPath, source: 'file' }
    ]);
    assert.equal(persisted.length, 1);

    const copiedJson = manager.copyTurnAttachments(JSON.stringify(persisted), 'conv-branch');
    assert.ok(copiedJson);
    const copied = JSON.parse(copiedJson);
    assert.equal(copied.length, 1);
    assert.notEqual(copied[0].id, persisted[0].id);
    assert.ok(copied[0].relativePath.startsWith('conv-branch/'));

    manager.deleteConversationAttachments('conv-orig');
    const preview = manager.readAttachmentPreview(copied[0].relativePath, copied[0].mimeType);
    assert.equal(preview.success, true);
    assert.ok(preview.dataUrl.startsWith('data:image/png;base64,'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
