const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeMessages,
  buildOpenRouterHttpErrorMessage,
  buildPlugins
} = require('../ai-provider-client');

test('normalizeMessages keeps valid roles and trims content', () => {
  const messages = normalizeMessages([
    { role: 'user', content: ' hello ' },
    { role: 'assistant', content: 'world' },
    { role: 'tool', content: 'ignored' },
    { role: 'system', content: '' },
    null
  ]);

  assert.deepEqual(messages, [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'world' }
  ]);
});

test('buildOpenRouterHttpErrorMessage prefers structured error message', () => {
  const message = buildOpenRouterHttpErrorMessage(401, JSON.stringify({ error: { message: 'Invalid API key' } }));
  assert.equal(message, 'OpenRouter error 401: Invalid API key');
});

test('buildOpenRouterHttpErrorMessage falls back to status only', () => {
  const message = buildOpenRouterHttpErrorMessage(429, '');
  assert.equal(message, 'OpenRouter error 429');
});

test('buildPlugins includes auto-router and web plugin when requested', () => {
  const plugins = buildPlugins({
    allowedModels: ['model/a', 'model/b'],
    enableWebSearch: true
  });

  assert.deepEqual(plugins, [
    { id: 'auto-router', allowed_models: ['model/a', 'model/b'] },
    { id: 'web' }
  ]);
});

test('buildPlugins returns undefined when no plugins are enabled', () => {
  const plugins = buildPlugins({
    allowedModels: null,
    enableWebSearch: false
  });

  assert.equal(plugins, undefined);
});
