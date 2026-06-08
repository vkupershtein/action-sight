const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  downloadGlobalSettings,
  getGlobalDefaultModel,
  SETTINGS_FILE_NAME
} = require('../global-settings-manager');

/**
 * Creates an in-memory database mock for settings.
 * 
 * @param {Record<string, string>} [initialSettings] - Initial settings mapping.
 * @returns {Object} Database mock.
 */
function createDbMock(initialSettings = {}) {
  const store = new Map(Object.entries(initialSettings));
  return {
    getSetting(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setSetting(key, value) {
      store.set(key, value);
    }
  };
}

test('downloadGlobalSettings fetches JSON and saves it', async () => {
  const db = createDbMock({ global_settings_url: 'http://custom-url' });
  const tempDir = path.join(__dirname, 'temp_userData_' + Date.now());
  fs.mkdirSync(tempDir);

  const testData = {
    default_models: {
      google: 'google/gemini-2.5-flash',
      free: 'google/gemini-2.5-flash-free'
    }
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, 'http://custom-url');
    return {
      ok: true,
      json: async () => testData
    };
  };

  try {
    const success = await downloadGlobalSettings(db, tempDir);
    assert.equal(success, true);

    const savedFilePath = path.join(tempDir, SETTINGS_FILE_NAME);
    assert.equal(fs.existsSync(savedFilePath), true);

    const fileContent = fs.readFileSync(savedFilePath, 'utf-8');
    const parsed = JSON.parse(fileContent);
    assert.deepEqual(parsed, testData);

    const resolvedGoogle = getGlobalDefaultModel(tempDir, 'google');
    assert.equal(resolvedGoogle, 'google/gemini-2.5-flash');

    const resolvedFree = getGlobalDefaultModel(tempDir, 'free');
    assert.equal(resolvedFree, 'google/gemini-2.5-flash-free');

    const resolvedMissing = getGlobalDefaultModel(tempDir, 'missing');
    assert.equal(resolvedMissing, null);
  } finally {
    globalThis.fetch = originalFetch;
    if (fs.existsSync(path.join(tempDir, SETTINGS_FILE_NAME))) {
      fs.unlinkSync(path.join(tempDir, SETTINGS_FILE_NAME));
    }
    fs.rmdirSync(tempDir);
  }
});

test('downloadGlobalSettings handles fetch error gracefully', async () => {
  const db = createDbMock({ global_settings_url: 'http://custom-url' });
  const tempDir = path.join(__dirname, 'temp_userData_fail_' + Date.now());
  fs.mkdirSync(tempDir);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, 'http://custom-url');
    return {
      ok: false,
      status: 500
    };
  };

  try {
    const success = await downloadGlobalSettings(db, tempDir);
    assert.equal(success, false);

    const savedFilePath = path.join(tempDir, SETTINGS_FILE_NAME);
    assert.equal(fs.existsSync(savedFilePath), false);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmdirSync(tempDir);
  }
});

test('downloadGlobalSettings skips when no URL is configured', async () => {
  const db = createDbMock();
  const tempDir = path.join(__dirname, 'temp_userData_empty_' + Date.now());
  fs.mkdirSync(tempDir);

  const originalExistsSync = fs.existsSync;
  fs.existsSync = (p) => {
    if (typeof p === 'string' && p.endsWith('global-settings-config.json')) {
      return false;
    }
    return originalExistsSync(p);
  };

  let fetchCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return {
      ok: false,
      status: 404
    };
  };

  try {
    const success = await downloadGlobalSettings(db, tempDir);
    assert.equal(success, false);
    assert.equal(fetchCalled, false);

    const savedFilePath = path.join(tempDir, SETTINGS_FILE_NAME);
    assert.equal(fs.existsSync(savedFilePath), false);
  } finally {
    globalThis.fetch = originalFetch;
    fs.existsSync = originalExistsSync;
    fs.rmdirSync(tempDir);
  }
});
