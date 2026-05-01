const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getSelectedModel,
  getProviderModelOverrides,
  setProviderModelOverride
} = require('../openrouter-settings');

/**
 * Create an in-memory settings DB mock with get/set methods.
 * @param {Record<string, string>} initialSettings
 * @returns {{getSetting: (key: string) => string|null, setSetting: (key: string, value: string) => void, snapshot: () => Record<string, string>}}
 */
function createDbMock(initialSettings = {}) {
  const store = new Map(Object.entries(initialSettings));
  return {
    getSetting(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setSetting(key, value) {
      store.set(key, value);
    },
    snapshot() {
      return Object.fromEntries(store.entries());
    }
  };
}

test('unknown provider selection resets to openrouter/free', () => {
  const db = createDbMock({
    selected_model: 'provider:obsolete-provider'
  });

  const selectedModel = getSelectedModel(db);
  assert.equal(selectedModel, 'openrouter/free');
  assert.equal(db.getSetting('selected_model'), 'openrouter/free');
});

test('provider override parser keeps x-ai and removes unknown keys', () => {
  const db = createDbMock({
    provider_model_overrides: JSON.stringify({
      'x-ai': 'x-ai/grok-4.3',
      unknown: 'vendor/model'
    })
  });

  const overrides = getProviderModelOverrides(db);
  assert.deepEqual(overrides, { 'x-ai': 'x-ai/grok-4.3' });
  assert.equal(db.getSetting('provider_model_overrides'), JSON.stringify({ 'x-ai': 'x-ai/grok-4.3' }));
});

test('setProviderModelOverride accepts x-ai and rejects unknown providers', () => {
  const db = createDbMock();

  const successResult = setProviderModelOverride(db, 'x-ai', 'x-ai/grok-4.3');
  assert.equal(successResult.success, true);
  assert.deepEqual(successResult.overrides, { 'x-ai': 'x-ai/grok-4.3' });

  const rejectedResult = setProviderModelOverride(db, 'obsolete-provider', 'vendor/model');
  assert.equal(rejectedResult.success, false);
  assert.equal(rejectedResult.error, 'Invalid provider key');
});
