const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

test('renderMarkdownToSafeHtml handles custom XML tags without returning [object Object]', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const input = '<thinking>\nThis is **bold** text inside custom xml tag.\n</thinking>';
  const rendered = renderMarkdownToSafeHtml(input);

  assert.ok(!rendered.includes('[object Object]'), 'Output should not contain [object Object]');
  assert.ok(rendered.includes('&lt;thinking&gt;'), 'Output should contain escaped opening tag');
  assert.ok(rendered.includes('&lt;/thinking&gt;'), 'Output should contain escaped closing tag');
  assert.ok(rendered.includes('<strong>bold</strong>'), 'Output should contain parsed markdown inside custom tag');
});

test('renderMarkdownToSafeHtml allows standard HTML tags like <b> and <i>', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const input = 'Standard <b>bold</b> and <i>italic</i> html tags.';
  const rendered = renderMarkdownToSafeHtml(input);

  assert.ok(!rendered.includes('[object Object]'), 'Output should not contain [object Object]');
  assert.ok(rendered.includes('<b>bold</b>'), 'Output should preserve standard <b> tag');
  assert.ok(rendered.includes('<i>italic</i>'), 'Output should preserve standard <i> tag');
});

test('renderMarkdownToSafeHtml preserves code blocks and inline code containing XML tags', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const input = '```xml\n<thinking>\n  <query>test</query>\n</thinking>\n```\n\nInline code: `<thinking>`';
  const rendered = renderMarkdownToSafeHtml(input);

  assert.ok(!rendered.includes('[object Object]'), 'Output should not contain [object Object]');
  assert.ok(rendered.includes('<code>'), 'Output should contain code element');
  assert.ok(rendered.includes('&lt;thinking&gt;'), 'Code content should contain escaped brackets');
});

test('renderMarkdownToSafeHtml handles empty input gracefully', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  assert.equal(renderMarkdownToSafeHtml(''), '');
  assert.equal(renderMarkdownToSafeHtml(null), '');
  assert.equal(renderMarkdownToSafeHtml(undefined), '');
});
