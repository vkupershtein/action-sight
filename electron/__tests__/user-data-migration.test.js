const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { migrateLegacyUserDataDatabase } = require('../user-data-migration');

/**
 * Create a temporary appData root directory for migration tests.
 * @returns {string}
 */
function createTempAppDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-migration-test-'));
}

test('migrates prompts.db and sidecar files from legacy PromptCatcher directory when target is empty', () => {
  const appDataPath = createTempAppDataDir();
  const legacyDir = path.join(appDataPath, 'PromptCatcher');
  const userDataPath = path.join(appDataPath, 'ActionSight');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'prompts.db'), 'sqlite-bytes');
  fs.writeFileSync(path.join(legacyDir, 'prompts.db-wal'), 'wal-bytes');

  try {
    const result = migrateLegacyUserDataDatabase({ userDataPath, appDataPath });
    assert.equal(result.migrated, true);
    assert.equal(result.sourceDir, legacyDir);
    assert.deepEqual(result.copiedFiles, ['prompts.db', 'prompts.db-wal']);
    assert.equal(fs.readFileSync(path.join(userDataPath, 'prompts.db'), 'utf8'), 'sqlite-bytes');
    assert.equal(fs.readFileSync(path.join(userDataPath, 'prompts.db-wal'), 'utf8'), 'wal-bytes');
  } finally {
    fs.rmSync(appDataPath, { recursive: true, force: true });
  }
});

test('falls back to legacy prompt-catcher directory when PromptCatcher directory is absent', () => {
  const appDataPath = createTempAppDataDir();
  const legacyDir = path.join(appDataPath, 'prompt-catcher');
  const userDataPath = path.join(appDataPath, 'ActionSight');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'prompts.db'), 'legacy-kebab-bytes');

  try {
    const result = migrateLegacyUserDataDatabase({ userDataPath, appDataPath });
    assert.equal(result.migrated, true);
    assert.equal(result.sourceDir, legacyDir);
    assert.equal(fs.readFileSync(path.join(userDataPath, 'prompts.db'), 'utf8'), 'legacy-kebab-bytes');
  } finally {
    fs.rmSync(appDataPath, { recursive: true, force: true });
  }
});

test('does not overwrite an existing prompts.db in ActionSight userData', () => {
  const appDataPath = createTempAppDataDir();
  const legacyDir = path.join(appDataPath, 'PromptCatcher');
  const userDataPath = path.join(appDataPath, 'ActionSight');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'prompts.db'), 'old-bytes');
  fs.writeFileSync(path.join(userDataPath, 'prompts.db'), 'current-bytes');

  try {
    const result = migrateLegacyUserDataDatabase({ userDataPath, appDataPath });
    assert.equal(result.migrated, false);
    assert.equal(result.reason, 'already_exists');
    assert.equal(fs.readFileSync(path.join(userDataPath, 'prompts.db'), 'utf8'), 'current-bytes');
  } finally {
    fs.rmSync(appDataPath, { recursive: true, force: true });
  }
});
