const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const Database = require('better-sqlite3');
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

/**
 * Helper to create a temporary database with a legacy NOT NULL reasoning_effort schema.
 * @returns {{db: TemplateDatabase, cleanup: () => void}}
 */
function createLegacyReasoningSchemaDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptcatcher-test-legacy-'));
  const dbPath = path.join(tmpDir, 'test-prompts.db');
  const seedDb = new Database(dbPath);
  seedDb.exec(`
    CREATE TABLE templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_id TEXT,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      template_hotkey TEXT DEFAULT NULL,
      allow_pre_send_input INTEGER NOT NULL DEFAULT 0,
      allow_screenshot_input INTEGER NOT NULL DEFAULT 0,
      allow_image_input INTEGER NOT NULL DEFAULT 0,
      allow_pdf_input INTEGER NOT NULL DEFAULT 0,
      enable_web_search INTEGER NOT NULL DEFAULT 0,
      reasoning_effort TEXT NOT NULL DEFAULT 'none',
      deleted_at DATETIME DEFAULT NULL,
      last_modified_by TEXT DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  seedDb.close();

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
    assert.equal(match.prompt, 'Local prompt');
  } finally {
    cleanup();
  }
});

test('applySyncSnapshot preserves local template fields on name conflict while linking remote sync id', () => {
  const { db, cleanup } = createTestDb();
  try {
    const local = db.addTemplate({
      name: 'Conflict Action',
      prompt: 'Local prompt',
      allowPreSendInput: true,
      allowScreenshotInput: true,
      allowImageInput: true,
      allowPdfInput: true,
      enableWebSearch: true,
      reasoningEffort: 'high'
    });

    const remoteSnapshot = {
      templates: [
        {
          sync_id: 'remote-conflict-id',
          name: 'Conflict Action',
          prompt: 'Remote prompt should not win',
          allow_pre_send_input: 0,
          allow_screenshot_input: 0,
          allow_image_input: 0,
          allow_pdf_input: 0,
          enable_web_search: 0,
          reasoning_effort: null,
          updated_at: new Date(Date.now() + 10000).toISOString()
        }
      ]
    };

    db.applySyncSnapshot(remoteSnapshot);

    const match = db.getTemplateByName('Conflict Action');
    assert.ok(match);
    assert.equal(match.id, local.id);
    assert.equal(match.sync_id, 'remote-conflict-id');
    assert.equal(match.prompt, 'Local prompt');
    assert.equal(match.allow_pre_send_input, true);
    assert.equal(match.allow_screenshot_input, true);
    assert.equal(match.allow_image_input, true);
    assert.equal(match.allow_pdf_input, true);
    assert.equal(match.enable_web_search, true);
    assert.equal(match.reasoning_effort, 'high');
  } finally {
    cleanup();
  }
});

test('applySyncSnapshot does not apply delete tombstones through name-only fallback', () => {
  const { db, cleanup } = createTestDb();
  try {
    const local = db.addTemplate({
      name: 'Delete Conflict Action',
      prompt: 'Local prompt'
    });

    db.applySyncSnapshot({
      templates: [
        {
          sync_id: 'remote-deleted-template',
          name: 'Delete Conflict Action',
          prompt: 'Remote prompt',
          deleted_at: '2026-07-26T12:00:00.000Z',
          updated_at: '2026-07-26T12:00:00.000Z'
        }
      ]
    });

    const row = db.getTemplate(local.id, { includeDeleted: true });
    assert.ok(row);
    assert.equal(row.deleted_at, null);
    assert.notEqual(row.sync_id, 'remote-deleted-template');
  } finally {
    cleanup();
  }
});

test('applySyncSnapshot defaults null reasoning effort to none for legacy schemas', () => {
  const { db, cleanup } = createLegacyReasoningSchemaDb();
  try {
    db.applySyncSnapshot({
      templates: [
        {
          sync_id: 'legacy-null-reasoning',
          name: 'Legacy Synced Action',
          prompt: 'Imported prompt',
          reasoning_effort: null,
          updated_at: new Date().toISOString()
        }
      ]
    });

    const row = db.getTemplateByName('Legacy Synced Action');
    assert.ok(row);
    assert.equal(row.reasoning_effort, 'none');

    const reasoningColumn = db.db.prepare('PRAGMA table_info(templates)').all()
      .find((column) => column.name === 'reasoning_effort');
    assert.ok(reasoningColumn);
    assert.equal(Number(reasoningColumn.notnull), 0);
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

test('exportInteractionEventsSince and applyInteractionEvents support version 2 sync', () => {
  const { db, cleanup } = createTestDb();
  try {
    const timestamp1 = '2026-07-26T12:00:00.000Z';
    const timestamp2 = '2026-07-26T12:05:00.000Z';

    db.insertSyncedInteraction({
      conversation_id: 'conv-test-1',
      turn_index: 1,
      template_name: 'Action 1',
      model: 'model-a',
      prompt_text: 'hello',
      status: 'completed',
      last_modified_by: 'local-client-id',
      created_at: timestamp1,
      updated_at: timestamp1
    });

    db.insertSyncedInteraction({
      conversation_id: 'conv-test-1',
      turn_index: 2,
      template_name: 'Action 1',
      model: 'model-a',
      prompt_text: 'follow up',
      status: 'completed',
      last_modified_by: 'local-client-id',
      created_at: timestamp2,
      updated_at: timestamp2
    });

    const allEvents = db.exportInteractionEventsSince(null);
    assert.equal(allEvents.length, 2);
    assert.equal(allEvents[0].conversation_id, 'conv-test-1');
    assert.equal(allEvents[0].turn_index, 1);
    assert.equal(allEvents[0].data.prompt_text, 'hello');
    assert.equal(allEvents[0].data.created_at, timestamp1);

    const sinceEvents = db.exportInteractionEventsSince('2026-07-26T12:02:00.000Z');
    assert.equal(sinceEvents.length, 1);
    assert.equal(sinceEvents[0].turn_index, 2);
    assert.equal(sinceEvents[0].data.prompt_text, 'follow up');

    const remoteTimestamp = '2026-07-26T12:10:00.000Z';
    const remoteEvents = [
      {
        type: 'upsert',
        conversation_id: 'conv-test-1',
        turn_index: 3,
        timestamp: remoteTimestamp,
        data: {
          template_name: 'Action 1',
          model: 'model-a',
          prompt_text: 'remote turn',
          status: 'completed',
          last_modified_by: 'remote-client-id',
          created_at: remoteTimestamp,
          updated_at: remoteTimestamp
        }
      }
    ];

    const result = db.applyInteractionEvents(remoteEvents);
    assert.equal(result.appliedCount, 1);

    // Verify client ID filtering: only local events are exported when filtered
    const filteredEvents = db.exportInteractionEventsSince(null, 'local-client-id');
    assert.equal(filteredEvents.length, 2);
    assert.ok(!filteredEvents.some(event => event.turn_index === 3));

    // Verify when no client ID filter is set, all events (including remote replayed) are exported
    const unfilteredEvents = db.exportInteractionEventsSince(null, null);
    assert.equal(unfilteredEvents.length, 3);

    const turns = db.getInteractionsByConversationId('conv-test-1');
    assert.equal(turns.length, 3);
    assert.equal(turns[2].turn_index, 3);
    assert.equal(turns[2].prompt_text, 'remote turn');
    assert.equal(turns[2].created_at, remoteTimestamp);
    assert.equal(turns[2].updated_at, remoteTimestamp);

    const olderRemoteEvents = [
      {
        type: 'upsert',
        conversation_id: 'conv-test-1',
        turn_index: 3,
        timestamp: '2026-07-26T12:09:00.000Z',
        data: {
          template_name: 'Action 1',
          model: 'model-a',
          prompt_text: 'older text should not win',
          status: 'completed',
          created_at: '2026-07-26T12:09:00.000Z',
          updated_at: '2026-07-26T12:09:00.000Z'
        }
      }
    ];

    const resultOlder = db.applyInteractionEvents(olderRemoteEvents);
    assert.equal(resultOlder.appliedCount, 0);

    const turnsAfterOlder = db.getInteractionsByConversationId('conv-test-1');
    assert.equal(turnsAfterOlder[2].prompt_text, 'remote turn');

    // Verify batch deduplication and conflict resolution within a single batch
    const duplicateEvents = [
      {
        type: 'upsert',
        conversation_id: 'conv-test-1',
        turn_index: 4,
        timestamp: '2026-07-26T12:20:00.000Z',
        data: {
          prompt_text: 'first edit',
          updated_at: '2026-07-26T12:20:00.000Z'
        }
      },
      {
        type: 'upsert',
        conversation_id: 'conv-test-1',
        turn_index: 4,
        timestamp: '2026-07-26T12:21:00.000Z',
        data: {
          prompt_text: 'second edit',
          updated_at: '2026-07-26T12:21:00.000Z'
        }
      }
    ];

    const duplicateResult = db.applyInteractionEvents(duplicateEvents);
    assert.equal(duplicateResult.appliedCount, 2);

    const turnsAfterDup = db.getInteractionsByConversationId('conv-test-1');
    assert.equal(turnsAfterDup.length, 4);
    assert.equal(turnsAfterDup[3].turn_index, 4);
    assert.equal(turnsAfterDup[3].prompt_text, 'second edit');
  } finally {
    cleanup();
  }
});

test('normalizeOptionalTimestamp treats timezone-less SQLite timestamps as UTC', () => {
  const { db, cleanup } = createTestDb();
  try {
    const exported = db.normalizeOptionalTimestamp('2026-07-26 12:26:58');
    assert.equal(exported, '2026-07-26T12:26:58.000Z');

    const isoWithoutZone = db.normalizeOptionalTimestamp('2026-07-26T10:35:44.000');
    assert.equal(isoWithoutZone, '2026-07-26T10:35:44.000Z');

    const alreadyUtc = db.normalizeOptionalTimestamp('2026-07-26T10:35:44.000Z');
    assert.equal(alreadyUtc, '2026-07-26T10:35:44.000Z');
  } finally {
    cleanup();
  }
});
