const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const TemplateDatabase = require('../database');
const { AppDataTransferService } = require('../app-data-transfer');

/**
 * Create one temporary database and transfer service for tests.
 * @returns {{db: any, transfer: AppDataTransferService, cleanup: () => void}}
 */
function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptcatcher-transfer-test-'));
  const dbPath = path.join(tmpDir, 'test-prompts.db');
  const db = new TemplateDatabase(dbPath);
  const transfer = new AppDataTransferService({ db });

  return {
    db,
    transfer,
    cleanup() {
      db.db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test('exportData preserves enable_web_fetch in template payloads', () => {
  const { db, transfer, cleanup } = createHarness();

  try {
    db.addTemplate({
      name: 'Fetch Action',
      prompt: 'Summarize {{input}}',
      enableWebSearch: true,
      enableWebFetch: true
    });

    const payload = transfer.exportData();
    const exported = payload.data.templates.find((item) => item.name === 'Fetch Action');
    assert.ok(exported);
    assert.equal(exported.enable_web_fetch, true);
    assert.equal(exported.enableWebFetch, true);
  } finally {
    cleanup();
  }
});

test('importData preserves enable_web_fetch when inserting templates', () => {
  const { db, transfer, cleanup } = createHarness();

  try {
    transfer.importData({
      format: 'promptcatcher.sync',
      version: 1,
      exportedAt: '2026-08-01T10:00:00.000Z',
      appVersion: '3.3.1',
      metadata: {},
      data: {
        templates: [
          {
            id: 1,
            name: 'Imported Fetch Action',
            prompt: 'Read this URL',
            enable_web_fetch: 1,
            enable_web_search: 0,
            created_at: '2026-08-01T10:00:00.000Z',
            updated_at: '2026-08-01T10:00:00.000Z'
          }
        ],
        interactions: []
      }
    });

    const row = db.getTemplateByName('Imported Fetch Action');
    assert.ok(row);
    assert.equal(row.enable_web_fetch, true);
    assert.equal(row.enableWebFetch, true);
  } finally {
    cleanup();
  }
});

test('exportData and importData preserve usage_json and dedupe cleanly when usage_json is absent', () => {
  const source = createHarness();
  const target = createHarness();
  try {
    const usageJson = JSON.stringify({
      inputTokens: 400,
      outputTokens: 100,
      totalTokens: 500,
      costUsd: 0.0025,
      costSource: 'reported'
    });

    source.db.addInteraction({
      conversation_id: 'conv-export-usage',
      turn_index: 1,
      template_name: 'Chat',
      model: 'openai/gpt-4o',
      prompt_text: 'Hello',
      response_text: 'World',
      usage_json: usageJson,
      status: 'completed'
    });

    const exported = source.transfer.exportData({ includeTemplates: false, includeHistory: true });
    assert.equal(exported.data.interactions.length, 1);
    assert.equal(exported.data.interactions[0].usage_json, usageJson);

    const firstImport = target.transfer.importData(exported, { includeTemplates: false, includeHistory: true });
    assert.equal(firstImport.summary.historyInserted, 1);
    assert.equal(firstImport.summary.historyDuplicatesSkipped, 0);
    assert.equal(target.db.getInteractionByConversationTurn('conv-export-usage', 1).usage_json, usageJson);

    const withoutUsage = {
      ...exported,
      data: {
        templates: [],
        interactions: exported.data.interactions.map(({ usage_json: _ignored, ...rest }) => rest)
      }
    };
    const secondImport = target.transfer.importData(withoutUsage, { includeTemplates: false, includeHistory: true });
    assert.equal(secondImport.summary.historyInserted, 0);
    assert.equal(secondImport.summary.historyDuplicatesSkipped, 1);
  } finally {
    source.cleanup();
    target.cleanup();
  }
});
