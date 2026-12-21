import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSandboxedPreviewSrcDoc, parseRichMarkdownSegments } from '../../modules/rich-markdown';

test('parseRichMarkdownSegments extracts complete and streaming mermaid, html, and svg blocks', () => {
  const input = [
    'Intro text.',
    '',
    '```mermaid',
    'graph TD',
    '  A --> B',
    '```',
    '',
    '```html',
    '<div>Hello</div>',
    '```',
    '',
    '```svg',
    '<svg viewBox="0 0 10 10"></svg>',
    '```',
    '',
    '```mermaid',
    'graph LR',
    '  X -->'
  ].join('\n');

  const segments = parseRichMarkdownSegments(input);
  assert.equal(segments.length, 5);
  assert.deepEqual(segments[0], { type: 'markdown', content: 'Intro text.\n' });
  assert.deepEqual(segments[1], { type: 'mermaid', code: 'graph TD\n  A --> B', isComplete: true });
  assert.deepEqual(segments[2], { type: 'code-preview', language: 'html', code: '<div>Hello</div>', isComplete: true });
  assert.deepEqual(segments[3], { type: 'code-preview', language: 'svg', code: '<svg viewBox="0 0 10 10"></svg>', isComplete: true });
  assert.deepEqual(segments[4], { type: 'mermaid', code: 'graph LR\n  X -->', isComplete: false });
});

test('parseRichMarkdownSegments keeps non-previewable code fences inside markdown segments', () => {
  const input = [
    'Example:',
    '```ts',
    'const x = 1;',
    '```',
    'Done.'
  ].join('\n');

  const segments = parseRichMarkdownSegments(input);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].type, 'markdown');
  if (segments[0].type === 'markdown') {
    assert.ok(segments[0].content.includes('```ts'));
    assert.ok(segments[0].content.includes('Done.'));
  }
});

test('buildSandboxedPreviewSrcDoc injects strict network-blocking CSP and theme styles', () => {
  const svgDocDark = buildSandboxedPreviewSrcDoc('svg', '<svg><circle r="5"/></svg>', 'dark');
  assert.ok(svgDocDark.includes("default-src 'none'"));
  assert.ok(svgDocDark.includes('#272B3F'));
  assert.ok(svgDocDark.includes('<svg><circle r="5"/></svg>'));

  const htmlFragmentLight = buildSandboxedPreviewSrcDoc('html', '<p>Hi</p>', 'light');
  assert.ok(htmlFragmentLight.includes("default-src 'none'"));
  assert.ok(htmlFragmentLight.includes('#FFFFFF'));
  assert.ok(htmlFragmentLight.includes('<p>Hi</p>'));

  const fullHtml = '<html><head><title>Test</title></head><body><h1>Hi</h1></body></html>';
  const injected = buildSandboxedPreviewSrcDoc('html', fullHtml, 'light');
  assert.ok(injected.includes("default-src 'none'"));
  assert.ok(injected.includes('<title>Test</title>'));
});
