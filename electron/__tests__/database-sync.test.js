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
    assert.equal(match.prompt, 'Remote updated prompt');
  } finally {
    cleanup();
  }
});

test('applySyncSnapshot applies remote template fields on name conflict while preserving local hotkey', () => {
  const { db, cleanup } = createTestDb();
  try {
    const local = db.addTemplate({
      name: 'Conflict Action',
      prompt: 'Local prompt',
      templateHotkey: 'CommandOrControl+Shift+9',
      allowPreSendInput: true,
      allowScreenshotInput: true,
      allowImageInput: false,
      allowPdfInput: false,
      enableWebSearch: false,
      reasoningEffort: 'low'
    });

    const remoteSnapshot = {
      templates: [
        {
          sync_id: 'remote-conflict-id',
          name: 'Conflict Action',
          prompt: 'Remote prompt should win',
          allow_pre_send_input: 0,
          allow_screenshot_input: 1,
          allow_image_input: 1,
          allow_pdf_input: 1,
          enable_web_search: 1,
          reasoning_effort: 'high',
          template_hotkey: 'CommandOrControl+6',
          updated_at: new Date(Date.now() + 10000).toISOString()
        }
      ]
    };

    db.applySyncSnapshot(remoteSnapshot);

    const match = db.getTemplateByName('Conflict Action');
    assert.ok(match);
    assert.equal(match.id, local.id);
    assert.equal(match.sync_id, 'remote-conflict-id');
    assert.equal(match.prompt, 'Remote prompt should win');
    assert.equal(match.allow_pre_send_input, false);
    assert.equal(match.allow_screenshot_input, true);
    assert.equal(match.allow_image_input, true);
    assert.equal(match.allow_pdf_input, true);
    assert.equal(match.enable_web_search, true);
    assert.equal(match.reasoning_effort, 'high');
    assert.equal(match.template_hotkey, 'CommandOrControl+Shift+9');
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

test('applySyncSnapshot ignores deleted remote name match when an active remote replacement exists', () => {
  const { db, cleanup } = createTestDb();
  try {
    const local = db.addTemplate({
      name: 'Replacement Action',
      prompt: 'Local prompt'
    });
    const deletedTimestamp = new Date(Date.now() + 10000).toISOString();
    const activeTimestamp = new Date(Date.now() + 20000).toISOString();

    db.applySyncSnapshot({
      templates: [
        {
          sync_id: 'remote-deleted-template',
          name: 'Replacement Action',
          prompt: 'Old remote prompt',
          deleted_at: deletedTimestamp,
          updated_at: deletedTimestamp
        },
        {
          sync_id: 'remote-active-template',
          name: 'Replacement Action',
          prompt: 'New remote prompt',
          allow_pre_send_input: 1,
          enable_web_search: 1,
          updated_at: activeTimestamp
        }
      ]
    });

    const row = db.getTemplate(local.id, { includeDeleted: true });
    assert.ok(row);
    assert.equal(row.deleted_at, null);
    assert.equal(row.sync_id, 'remote-active-template');
    assert.equal(row.prompt, 'New remote prompt');
    assert.equal(row.allow_pre_send_input, true);
    assert.equal(row.enable_web_search, true);
  } finally {
    cleanup();
  }
});

test('insertSyncedTemplate does not copy remote hotkey values', () => {
  const { db, cleanup } = createTestDb();
  try {
    db.applySyncSnapshot({
      templates: [
        {
          sync_id: 'remote-inserted-template',
          name: 'Imported Action',
          prompt: 'Imported prompt',
          template_hotkey: 'CommandOrControl+7',
          updated_at: '2026-07-26T12:00:00.000Z'
        }
      ]
    });

    const row = db.getTemplateByName('Imported Action');
    assert.ok(row);
    assert.equal(row.template_hotkey, null);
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

    db.addTemplate({ name: 'Action 1', prompt: 'Prompt 1' });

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

test('applyInteractionEvents preserves timestamp during sync for existing interactions', () => {
  const { db, cleanup } = createTestDb();
  try {
    db.addTemplate({ name: 'Action 1', prompt: 'Prompt 1' });
    const timestamp = '2026-07-26T12:00:00.000Z';
    db.insertSyncedInteraction({
      conversation_id: 'timestamp-preserve-test',
      turn_index: 1,
      template_name: 'Action 1',
      model: 'model-a',
      prompt_text: 'hello',
      status: 'completed',
      last_modified_by: 'local-client-id',
      created_at: timestamp,
      updated_at: timestamp
    });

    const existingBefore = db.getInteractionsByConversationId('timestamp-preserve-test')[0];
    assert.equal(existingBefore.updated_at, timestamp);

    const remoteEvents = [
      {
        type: 'upsert',
        conversation_id: 'timestamp-preserve-test',
        turn_index: 1,
        timestamp: timestamp,
        data: {
          template_name: 'Action 1',
          model: 'model-a',
          prompt_text: 'hello',
          status: 'completed',
          last_modified_by: 'remote-client-id',
          created_at: timestamp,
          updated_at: timestamp
        }
      }
    ];

    const result = db.applyInteractionEvents(remoteEvents);
    assert.equal(result.appliedCount, 1);

    const existingAfter = db.getInteractionsByConversationId('timestamp-preserve-test')[0];
    assert.equal(existingAfter.updated_at, timestamp);
    assert.equal(existingAfter.last_modified_by, 'remote-client-id');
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

test('local template writes persist ISO UTC timestamps with Z suffix', () => {
  const { db, cleanup } = createTestDb();
  try {
    const created = db.addTemplate({
      name: 'Timestamp Action',
      prompt: 'Initial prompt'
    });

    assert.match(created.created_at || '', /Z$/);
    assert.match(created.updated_at || '', /Z$/);
    assert.ok(!(created.created_at || '').includes(' '));
    assert.ok(!(created.updated_at || '').includes(' '));

    db.updateTemplate(created.id, {
      name: 'Timestamp Action',
      prompt: 'Updated prompt',
      templateHotkey: created.template_hotkey
    });

    const rawRow = db.db.prepare('SELECT created_at, updated_at FROM templates WHERE id = ?').get(created.id);
    assert.match(String(rawRow.created_at || ''), /Z$/);
    assert.match(String(rawRow.updated_at || ''), /Z$/);
    assert.ok(!String(rawRow.created_at || '').includes(' '));
    assert.ok(!String(rawRow.updated_at || '').includes(' '));
  } finally {
    cleanup();
  }
});

test('interaction getters normalize bare SQLite timestamps back to UTC ISO', () => {
  const { db, cleanup } = createTestDb();
  try {
    db.addTemplate({ name: 'Timestamp Action', prompt: 'Timestamp Prompt' });
    db.db.prepare(`
      INSERT INTO interactions (
        conversation_id,
        turn_index,
        template_name,
        model,
        prompt_text,
        status,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'conv-timestamp-normalize',
      1,
      'Timestamp Action',
      'test-model',
      'Prompt text',
      'completed',
      '2026-07-26 12:26:58',
      '2026-07-26 12:30:00'
    );

    const turns = db.getInteractionsByConversationId('conv-timestamp-normalize');
    assert.equal(turns.length, 1);
    assert.equal(turns[0].created_at, '2026-07-26T12:26:58.000Z');
    assert.equal(turns[0].updated_at, '2026-07-26T12:30:00.000Z');
  } finally {
    cleanup();
  }
});

test('database initializes templates.enable_web_fetch and normalizes it in rows', () => {
  const { db, cleanup } = createTestDb();
  try {
    const column = db.db.prepare('PRAGMA table_info(templates)').all()
      .find((entry) => entry.name === 'enable_web_fetch');
    assert.ok(column);

    const created = db.addTemplate({
      name: 'Fetch Enabled Action',
      prompt: 'Read this page',
      enableWebFetch: true
    });

    assert.equal(created.enable_web_fetch, true);
    assert.equal(created.enableWebFetch, true);
  } finally {
    cleanup();
  }
});

test('startup template-id backfill preserves interaction updated_at for resolved same-name rows', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptcatcher-test-backfill-'));
  const dbPath = path.join(tmpDir, 'test-prompts.db');
  const seedDb = new Database(dbPath);

  try {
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
        reasoning_effort TEXT DEFAULT 'none',
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE interactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT,
        turn_index INTEGER NOT NULL DEFAULT 1,
        template_id INTEGER,
        template_name TEXT,
        model TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        input_text TEXT,
        response_text TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    seedDb.prepare(`
      INSERT INTO templates (name, prompt, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(
      'Shared Sync Action',
      'Prompt text',
      '2026-07-24T10:00:00.000Z',
      '2026-07-24T10:00:00.000Z'
    );

    seedDb.prepare(`
      INSERT INTO interactions (
        conversation_id,
        turn_index,
        template_id,
        template_name,
        model,
        prompt_text,
        response_text,
        status,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'conv-backfill-preserve',
      1,
      null,
      'Shared Sync Action',
      'test-model',
      'Prompt text',
      'Response text',
      'completed',
      '2026-07-24T10:05:00.000Z',
      '2026-07-24T10:06:00.000Z'
    );
  } finally {
    seedDb.close();
  }

  const db = new TemplateDatabase(dbPath);
  try {
    const turns = db.getInteractionsByConversationId('conv-backfill-preserve');
    assert.equal(turns.length, 1);
    assert.ok(Number(turns[0].template_id) > 0);
    assert.equal(turns[0].updated_at, '2026-07-24T10:06:00.000Z');
  } finally {
    db.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('startup template-id backfill leaves unresolved Inline Action rows untouched', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptcatcher-test-inline-backfill-'));
  const dbPath = path.join(tmpDir, 'test-prompts.db');
  const seedDb = new Database(dbPath);

  try {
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
        reasoning_effort TEXT DEFAULT 'none',
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE interactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT,
        turn_index INTEGER NOT NULL DEFAULT 1,
        template_id INTEGER,
        template_name TEXT,
        model TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        input_text TEXT,
        response_text TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        deleted_at DATETIME DEFAULT NULL,
        last_modified_by TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    seedDb.prepare(`
      INSERT INTO interactions (
        conversation_id,
        turn_index,
        template_id,
        template_name,
        model,
        prompt_text,
        response_text,
        status,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'conv-inline-preserve',
      1,
      null,
      'Inline Action',
      'test-model',
      'Inline prompt',
      'Inline response',
      'completed',
      '2026-07-23T08:00:00.000Z',
      '2026-07-23T08:05:00.000Z'
    );
  } finally {
    seedDb.close();
  }

  const db = new TemplateDatabase(dbPath);
  try {
    const turns = db.getInteractionsByConversationId('conv-inline-preserve');
    assert.equal(turns.length, 1);
    assert.equal(turns[0].template_id, null);
    assert.equal(turns[0].template_name, 'Inline Action');
    assert.equal(turns[0].updated_at, '2026-07-23T08:05:00.000Z');
  } finally {
    db.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('applyInteractionEvents preserves and syncs interaction title across devices', () => {
  const { db, cleanup } = createTestDb();
  try {
    const timestamp = '2026-08-13T10:00:00.000Z';
    db.insertSyncedInteraction({
      conversation_id: 'conv-title-sync',
      turn_index: 1,
      template_name: 'Chat',
      title: 'Synced Chat Title',
      model: 'openrouter/auto',
      prompt_text: 'hello world',
      status: 'completed',
      last_modified_by: 'client-1',
      created_at: timestamp,
      updated_at: timestamp
    });

    const exported = db.exportInteractionEventsSince(null);
    assert.equal(exported.length, 1);
    assert.equal(exported[0].data.template_name, 'Chat');
    assert.equal(exported[0].data.title, 'Synced Chat Title');

    const { db: db2, cleanup: cleanup2 } = createTestDb();
    try {
      db2.applyInteractionEvents(exported);
      const turns = db2.getInteractionsByConversationId('conv-title-sync');
      assert.equal(turns.length, 1);
      assert.equal(turns[0].template_name, 'Chat');
      assert.equal(turns[0].title, 'Synced Chat Title');
    } finally {
      cleanup2();
    }
  } finally {
    cleanup();
  }
});

test('local title update on synced interaction updates last_modified_by and exports to other devices', () => {
  const { db: db1, cleanup: cleanup1 } = createTestDb();
  const { db: db2, cleanup: cleanup2 } = createTestDb();
  try {
    db1.setSyncClientId('client-1');
    db2.setSyncClientId('client-2');

    db1.addInteraction({
      conversation_id: 'conv-cross-title',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/auto',
      prompt_text: 'What is relativity?',
      status: 'completed'
    });

    const eventsFromDevice1 = db1.exportInteractionEventsSince(null, 'client-1');
    assert.equal(eventsFromDevice1.length, 1);
    assert.equal(eventsFromDevice1[0].data.title, null);

    db2.applyInteractionEvents(eventsFromDevice1);

    db2.addInteraction({
      conversation_id: 'conv-cross-title',
      turn_index: 2,
      template_name: 'Chat',
      model: 'openrouter/auto',
      prompt_text: 'Tell me more',
      status: 'completed'
    });

    db2.updateConversationTitle('conv-cross-title', 'Physics Discussion');

    const metaDevice2 = db2.getConversationsMetadata(10, 0);
    assert.equal(metaDevice2.length, 1);
    assert.equal(metaDevice2[0].title, 'Physics Discussion');

    const eventsFromDevice2 = db2.exportInteractionEventsSince(null, 'client-2');
    assert.equal(eventsFromDevice2.length >= 1, true);

    const titleEvent = eventsFromDevice2.find((evt) => evt.turn_index === 1 && evt.data.title === 'Physics Discussion');
    assert.notEqual(titleEvent, undefined);
    assert.equal(titleEvent.data.last_modified_by, 'client-2');

    db1.applyInteractionEvents(eventsFromDevice2);

    const turnsOnDevice1 = db1.getInteractionsByConversationId('conv-cross-title');
    assert.equal(turnsOnDevice1[0].title, 'Physics Discussion');

    const metaDevice1 = db1.getConversationsMetadata(10, 0);
    assert.equal(metaDevice1.length, 1);
    assert.equal(metaDevice1[0].title, 'Physics Discussion');
  } finally {
    cleanup1();
    cleanup2();
  }
});

test('interactions persist and retrieve lightweight attachments_json metadata', () => {
  const { db, cleanup } = createTestDb();

  try {
    const attachmentsJson = JSON.stringify([{
      id: 'att-1',
      kind: 'image',
      name: 'chart.png',
      mimeType: 'image/png',
      sizeBytes: 256,
      relativePath: 'conv-att-db/att-1.png'
    }]);

    const created = db.addInteraction({
      conversation_id: 'conv-att-db',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Explain this chart',
      attachments_json: attachmentsJson,
      status: 'completed'
    });

    assert.equal(created.attachments_json, attachmentsJson);

    const turns = db.getInteractionsByConversationId('conv-att-db');
    assert.equal(turns.length, 1);
    assert.equal(turns[0].attachments_json, attachmentsJson);
  } finally {
    cleanup();
  }
});

test('getConversationIdsByLastActivityRange matches older-than cutoffs, recent ranges, and multi-turn latest activity', () => {
  const { db, cleanup } = createTestDb();

  try {
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
    const isoDaysAgo = (days) => new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

    db.addInteraction({
      conversation_id: 'conv-ancient',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Ancient prompt',
      response_text: 'Ancient reply',
      status: 'completed',
      created_at: isoDaysAgo(200),
      updated_at: isoDaysAgo(200)
    });

    db.addInteraction({
      conversation_id: 'conv-100d',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: '100 day prompt',
      response_text: '100 day reply',
      status: 'completed',
      created_at: isoDaysAgo(100),
      updated_at: isoDaysAgo(100)
    });

    db.addInteraction({
      conversation_id: 'conv-45d',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: '45 day prompt',
      response_text: '45 day reply',
      status: 'completed',
      created_at: isoDaysAgo(45),
      updated_at: isoDaysAgo(45)
    });

    db.addInteraction({
      conversation_id: 'conv-revived',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Old turn 1',
      response_text: 'Old reply 1',
      status: 'completed',
      created_at: isoDaysAgo(120),
      updated_at: isoDaysAgo(120)
    });
    db.addInteraction({
      conversation_id: 'conv-revived',
      turn_index: 2,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Recent turn 2',
      response_text: 'Recent reply 2',
      status: 'completed',
      created_at: isoDaysAgo(5),
      updated_at: isoDaysAgo(5)
    });

    assert.deepEqual(
      db.getConversationIdsByLastActivityRange({ dateFrom: null, dateTo: isoDaysAgo(30) }),
      ['conv-45d', 'conv-100d', 'conv-ancient']
    );
    assert.deepEqual(
      db.getConversationIdsByLastActivityRange({ dateFrom: null, dateTo: isoDaysAgo(90) }),
      ['conv-100d', 'conv-ancient']
    );
    assert.deepEqual(
      db.getConversationIdsByLastActivityRange({ dateFrom: null, dateTo: isoDaysAgo(180) }),
      ['conv-ancient']
    );
    assert.deepEqual(
      db.getConversationIdsByLastActivityRange({ dateFrom: isoDaysAgo(30), dateTo: isoDaysAgo(0) }),
      ['conv-revived']
    );
  } finally {
    cleanup();
  }
});

test('executeConversationBulkDelete removes targeted conversations in both local and sync-enabled modes', () => {
  const local = createTestDb();

  try {
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
    const isoDaysAgo = (days) => new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

    local.db.addInteraction({
      conversation_id: 'conv-old-1',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'uniqueoldqueryone',
      response_text: 'Old response 1',
      status: 'completed',
      created_at: isoDaysAgo(60),
      updated_at: isoDaysAgo(60)
    });
    local.db.addInteraction({
      conversation_id: 'conv-old-1',
      turn_index: 2,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Follow up old',
      response_text: 'Old response 2',
      status: 'completed',
      created_at: isoDaysAgo(59),
      updated_at: isoDaysAgo(59)
    });
    local.db.addInteraction({
      conversation_id: 'conv-keep-1',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'uniquerecentqueryone',
      response_text: 'Recent response',
      status: 'completed',
      created_at: isoDaysAgo(3),
      updated_at: isoDaysAgo(3)
    });

    const mutationEvents = [];
    local.db.setMutationListener((evt) => mutationEvents.push(evt));

    const toDelete = local.db.getConversationIdsByLastActivityRange({ dateFrom: null, dateTo: isoDaysAgo(30) });
    assert.deepEqual(toDelete, ['conv-old-1']);

    const deleted = local.db.executeConversationBulkDelete(toDelete);
    assert.equal(deleted.deletedConversationCount, 1);
    assert.equal(deleted.deletedInteractionCount, 2);
    assert.equal(local.db.getConversationsCount(), 1);
    assert.deepEqual(local.db.getConversationsMetadata(10, 0).map((item) => item.id), ['conv-keep-1']);
    assert.equal(local.db.searchInteractionsFts({ query: 'uniqueoldqueryone', limit: 10, filters: {} }).length, 0);
    assert.equal(local.db.searchInteractionsFts({ query: 'uniquerecentqueryone', limit: 10, filters: {} }).length, 1);
    assert.equal(mutationEvents.some((evt) => evt.entity === 'history' && evt.operation === 'delete'), true);
  } finally {
    local.cleanup();
  }

  const synced = createTestDb();

  try {
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
    const isoDaysAgo = (days) => new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

    synced.db.setSetting('sync_enabled', 'true');
    synced.db.setSyncClientId('client-bulk');

    synced.db.addInteraction({
      conversation_id: 'conv-old-sync',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Old sync prompt',
      response_text: 'Old sync reply',
      status: 'completed',
      created_at: isoDaysAgo(95),
      updated_at: isoDaysAgo(95)
    });
    synced.db.addInteraction({
      conversation_id: 'conv-keep-sync',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openrouter/free',
      prompt_text: 'Recent sync prompt',
      response_text: 'Recent sync reply',
      status: 'completed',
      created_at: isoDaysAgo(2),
      updated_at: isoDaysAgo(2)
    });

    const toDelete = synced.db.getConversationIdsByLastActivityRange({ dateFrom: null, dateTo: isoDaysAgo(90) });
    assert.deepEqual(toDelete, ['conv-old-sync']);

    const deleted = synced.db.executeConversationBulkDelete(toDelete);
    assert.equal(deleted.deletedConversationCount, 1);
    assert.equal(deleted.deletedInteractionCount, 1);
    assert.equal(synced.db.getConversationsCount(), 1);
    assert.deepEqual(synced.db.getConversationsMetadata(10, 0).map((item) => item.id), ['conv-keep-sync']);
    assert.deepEqual(synced.db.getConversationIdsByLastActivityRange({ dateFrom: null, dateTo: isoDaysAgo(90) }), []);

    const tombstoneRow = synced.db.db.prepare('SELECT deleted_at, last_modified_by FROM interactions WHERE conversation_id = ?').get('conv-old-sync');
    assert.notEqual(tombstoneRow.deleted_at, null);
    assert.equal(tombstoneRow.last_modified_by, 'client-bulk');
  } finally {
    synced.cleanup();
  }
});

test('usage_json migrates additively on legacy databases and syncs backward-compatibly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-usage-migration-'));
  const dbPath = path.join(tmpDir, 'legacy.db');
  const legacyRawDb = new Database(dbPath);
  try {
    legacyRawDb.exec(`
      CREATE TABLE interactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT,
        turn_index INTEGER NOT NULL DEFAULT 1,
        template_id INTEGER,
        template_name TEXT,
        model TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        input_text TEXT,
        response_text TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO interactions (conversation_id, turn_index, template_name, model, prompt_text, response_text, status)
      VALUES ('conv-legacy', 1, 'Chat', 'openai/gpt-4o', 'Old prompt', 'Old reply', 'completed');
    `);
    legacyRawDb.close();

    const migrated = new TemplateDatabase(dbPath);
    try {
      const cols = migrated.db.prepare('PRAGMA table_info(interactions)').all().map((c) => c.name);
      assert.ok(cols.includes('usage_json'));

      const legacyTurn = migrated.getInteractionByConversationTurn('conv-legacy', 1);
      assert.ok(legacyTurn);
      assert.equal(legacyTurn.prompt_text, 'Old prompt');
      assert.equal(legacyTurn.usage_json, null);

      const usageJson = JSON.stringify({ inputTokens: 150, outputTokens: 50, totalTokens: 200, costUsd: 0.001, costSource: 'reported' });
      const applyResult = migrated.applyInteractionEvents([
        {
          type: 'upsert',
          conversation_id: 'conv-sync-usage',
          turn_index: 1,
          timestamp: '2026-12-28T10:00:00.000Z',
          data: {
            template_name: 'Chat',
            model: 'openai/gpt-4o',
            prompt_text: 'With usage',
            response_text: 'Answer',
            usage_json: usageJson,
            status: 'completed',
            created_at: '2026-12-28T10:00:00.000Z',
            updated_at: '2026-12-28T10:00:00.000Z'
          }
        },
        {
          type: 'upsert',
          conversation_id: 'conv-sync-usage',
          turn_index: 2,
          timestamp: '2026-12-28T10:01:00.000Z',
          data: {
            template_name: 'Chat',
            model: 'openai/gpt-4o',
            prompt_text: 'Without usage',
            response_text: 'Older client answer',
            status: 'completed',
            created_at: '2026-12-28T10:01:00.000Z',
            updated_at: '2026-12-28T10:01:00.000Z'
          }
        }
      ]);

      assert.equal(applyResult.appliedCount, 2);
      assert.equal(migrated.getInteractionByConversationTurn('conv-sync-usage', 1).usage_json, usageJson);
      assert.equal(migrated.getInteractionByConversationTurn('conv-sync-usage', 2).usage_json, null);
    } finally {
      migrated.db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
