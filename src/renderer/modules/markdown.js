import { marked } from '../../../node_modules/marked/lib/marked.esm.js';
import DOMPurify from '../../../node_modules/dompurify/dist/purify.es.mjs';

/**
 * Create a renderer that escapes inline HTML blocks from markdown input.
 * @returns {import('../../../node_modules/marked/lib/marked.esm.js').Renderer}
 */
function createSafeMarkedRenderer() {
  const renderer = new marked.Renderer();
  renderer.html = (html) => {
    const span = document.createElement('span');
    span.textContent = html;
    return span.innerHTML;
  };
  return renderer;
}

const safeMarkedRenderer = createSafeMarkedRenderer();

/**
 * Convert raw markdown text to sanitized HTML.
 * @param {string} sourceText - Raw markdown source text.
 * @returns {string}
 */
export function renderMarkdownToSafeHtml(sourceText) {
  const markdownText = typeof sourceText === 'string' ? sourceText : '';
  if (!markdownText.trim()) {
    return '';
  }

  const rendered = marked.parse(markdownText, {
    gfm: true,
    breaks: true,
    renderer: safeMarkedRenderer
  });
  return DOMPurify.sanitize(rendered);
}
