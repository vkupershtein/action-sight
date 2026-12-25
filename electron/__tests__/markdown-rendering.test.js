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

test('renderMarkdownToSafeHtml renders inline and block KaTeX math without external network calls', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const inlineRendered = renderMarkdownToSafeHtml('Energy is $E = mc^2$ and \\(a^2 + b^2 = c^2\\).');
  assert.ok(inlineRendered.includes('class="katex-inline-wrapper"'), 'Inline math should wrap in katex-inline-wrapper');
  assert.ok(inlineRendered.includes('class="katex"'), 'Inline math should contain rendered KaTeX markup');

  const blockRendered = renderMarkdownToSafeHtml('$$\n\\int_0^\\infty e^{-x} dx = 1\n$$\n\n\\[\\sum_{i=1}^n i\\]');
  assert.ok(blockRendered.includes('class="katex-block-wrapper"'), 'Block math should wrap in katex-block-wrapper');
  assert.ok(blockRendered.includes('katex-display'), 'Block math should use KaTeX display mode');
});

test('renderMarkdownToSafeHtml avoids currency false positives and preserves math inside code', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const currencyRendered = renderMarkdownToSafeHtml('Total is $10 and $20, or $10-$20, price $5.00.');
  assert.ok(!currencyRendered.includes('katex'), 'Currency amounts must not be parsed as KaTeX');
  assert.ok(currencyRendered.includes('$10 and $20'));

  const codeRendered = renderMarkdownToSafeHtml('Inline `$E = mc^2$` and:\n```\n$$x + y$$\n```');
  assert.ok(!codeRendered.includes('katex'), 'Math inside code blocks must not be parsed as KaTeX');
  assert.ok(codeRendered.includes('$E = mc^2$'));
  assert.ok(codeRendered.includes('$$x + y$$'));
});

test('renderMarkdownToSafeHtml falls back gracefully on invalid or incomplete LaTeX', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const invalidBlock = renderMarkdownToSafeHtml('$$\\invalidcommand{$$');
  assert.ok(!invalidBlock.includes('katex-error'), 'Invalid math should fall back to raw text');
  assert.ok(invalidBlock.includes('$$\\invalidcommand{$$'));

  const incompleteInline = renderMarkdownToSafeHtml('Streaming $\\frac{1');
  assert.ok(incompleteInline.includes('$\\frac{1'));
});

test('renderMarkdownToSafeHtml wraps GFM tables and preserves column alignments', async () => {
  const markdownModulePath = path.join(__dirname, '../../src/renderer/modules/markdown.js');
  const { renderMarkdownToSafeHtml } = await import(`file:///${markdownModulePath.replace(/\\/g, '/')}`);

  const input = [
    '| Film | Year | His role |',
    '|---|---:|---|',
    '| *Pride* | 2014 | Gethin, a bookshop owner |'
  ].join('\n');
  const rendered = renderMarkdownToSafeHtml(input);

  assert.ok(rendered.includes('<div class="chat-table-wrapper"><table>'), 'Table should be wrapped in .chat-table-wrapper');
  assert.ok(rendered.includes('</table>\n</div>') || rendered.includes('</table></div>'), 'Wrapper should close after table');
  assert.ok(rendered.includes('<th align="right">Year</th>'), 'Header alignment should be preserved');
  assert.ok(rendered.includes('<td align="right">2014</td>'), 'Cell alignment should be preserved');
  assert.ok(rendered.includes('<td><em>Pride</em></td>'), 'Inline markdown inside cells should render');
});
