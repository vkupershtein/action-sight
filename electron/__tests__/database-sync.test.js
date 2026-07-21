const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const TemplateDatabase = require('../database');

/**
 * Helper to create a temporary test database.
 * @returns {{db: TemplateDatabase, cleanup: () => void}}
 */
function createTestDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptcatcher-test-'));
  const dbPath = path.join(tmpDir, 'test-prompts.db');
  const db = new TemplateDatabase(dbPath);
  return {
    db,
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

test('applySyncSnapshot matches existing templates by name to avoid duplicate actions', () => {
  const { db, cleanup } = createTestDb();
  try {
    const local = db.addTemplate({
      name: 'Custom Action Alpha',
      prompt: 'Local prompt'
    });

    const remoteSnapshot = {
      templates: [
        {
          sync_id: 'custom-alpha-remote-id',
          name: 'Custom Action Alpha',
          prompt: 'Remote updated prompt',
          updated_at: new Date(Date.now() + 10000).toISOString()
        }
      ]
    };

    db.applySyncSnapshot(remoteSnapshot);

    const match = db.getTemplateByName('Custom Action Alpha');
    assert.ok(match);
    assert.equal(match.id, local.id);
    assert.equal(match.sync_id, 'custom-alpha-remote-id');
    assert.equal(match.prompt, 'Remote updated prompt');
  } finally {
    cleanup();
  }
});

test('applySyncSnapshot resolves template_id for synced interactions', () => {
  const { db, cleanup } = createTestDb();
  try {
    const template = db.addTemplate({
      name: 'Custom Action Beta',
      prompt: 'Translate {{input}}'
    });

    const remoteSnapshot = {
      interactions: [
        {
          conversation_id: 'conv-remote-1',
          turn_index: 1,
          template_name: 'Custom Action Beta',
          model: 'openrouter/auto',
          prompt_text: 'Hello world',
          response_text: 'Hallo Welt',
          status: 'completed'
        }
      ]
    };

    db.applySyncSnapshot(remoteSnapshot);

    const turns = db.getInteractionsByConversationId('conv-remote-1');
    assert.equal(turns.length, 1);
    assert.equal(turns[0].template_id, template.id);
    assert.equal(turns[0].template_name, 'Custom Action Beta');
  } finally {
    cleanup();
  }
});

test('deduplicateTemplatesOnStartup merges duplicate templates and relinks interactions', () => {
  const { db, cleanup } = createTestDb();
  try {
    const t1 = db.addTemplate({ name: 'Duplicate Action Gamma', prompt: 'Prompt 1' });

    db.db.prepare(`
      INSERT INTO templates (sync_id, name, prompt, allow_pre_send_input, allow_screenshot_input, allow_image_input, allow_pdf_input, enable_web_search, created_at, updated_at)
      VALUES (?, ?, ?, 0, 0, 0, 0, 0, ?, ?)
    `).run('sync-dup-2', 'Duplicate Action Gamma', 'Prompt 2', new Date().toISOString(), new Date().toISOString());

    const t2Row = db.db.prepare('SELECT id FROM templates WHERE sync_id = ?').get('sync-dup-2');
    const t2Id = t2Row.id;

    db.addInteraction({
      conversation_id: 'conv-dup-test',
      turn_index: 1,
      template_id: t2Id,
      template_name: 'Duplicate Action Gamma',
      model: 'test-model',
      prompt_text: 'Test prompt'
    });

    db.deduplicateTemplatesOnStartup();

    const activeDuplicate = db.getTemplateByName('Duplicate Action Gamma');
    assert.ok(activeDuplicate);
    assert.equal(activeDuplicate.id, t1.id);

    const turns = db.getInteractionsByConversationId('conv-dup-test');
    assert.equal(turns[0].template_id, t1.id);
  } finally {
    cleanup();
  }
});
