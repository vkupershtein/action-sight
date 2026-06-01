const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeMessages,
  buildCurrentDateSystemMessage,
  prependDateSystemMessage,
  maybePrependDateSystemMessage,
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

test('normalizeMessages converts legacy image_url parts to AI SDK image parts', () => {
  const messages = normalizeMessages([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'describe this' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } }
      ]
    }
  ]);

  assert.deepEqual(messages, [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'describe this' },
        { type: 'image', image: 'data:image/png;base64,abc' }
      ]
    }
  ]);
});

test('normalizeMessages converts legacy file_data parts to AI SDK file parts', () => {
  const messages = normalizeMessages([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'read this' },
        { type: 'file', file: { file_data: 'data:application/pdf;base64,abc', filename: 'doc.pdf' } }
      ]
    }
  ]);

  assert.deepEqual(messages, [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'read this' },
        { type: 'file', data: 'data:application/pdf;base64,abc', mimeType: 'application/pdf' }
      ]
    }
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

test('buildCurrentDateSystemMessage creates a system message with UTC timestamp', () => {
  const msg = buildCurrentDateSystemMessage();
  assert.equal(msg.role, 'system');
  assert.match(msg.content, /^Current date: \d{4}-\d{2}-\d{2}\. Current datetime \(UTC\): \d{4}-\d{2}-\d{2}T/);
});

test('prependDateSystemMessage prepends date system prompt', () => {
  const messages = prependDateSystemMessage([{ role: 'user', content: 'hello' }]);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
});

test('maybePrependDateSystemMessage injects only when enabled', () => {
  const base = [{ role: 'user', content: 'hello' }];
  const injected = maybePrependDateSystemMessage(base, true);
  const untouched = maybePrependDateSystemMessage(base, false);

  assert.equal(injected[0].role, 'system');
  assert.deepEqual(untouched, base);
});

test('maybePrependDateSystemMessage does not duplicate existing system message', () => {
  const base = [
    { role: 'system', content: 'existing system' },
    { role: 'user', content: 'hello' }
  ];
  const result = maybePrependDateSystemMessage(base, true);
  assert.deepEqual(result, base);
});
