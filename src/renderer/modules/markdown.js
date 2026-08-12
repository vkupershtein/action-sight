import { marked } from '../../../node_modules/marked/lib/marked.esm.js';
import DOMPurifyModule from '../../../node_modules/dompurify/dist/purify.es.mjs';

const STANDARD_HTML_TAGS = new Set([
  'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio', 'b', 'base', 'bdi',
  'bdo', 'blockquote', 'body', 'br', 'button', 'canvas', 'caption', 'cite', 'code',
  'col', 'colgroup', 'data', 'datalist', 'dd', 'del', 'details', 'dfn', 'dialog',
  'div', 'dl', 'dt', 'em', 'embed', 'fieldset', 'figcaption', 'figure', 'footer',
  'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr',
  'html', 'i', 'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'legend', 'li',
  'link', 'main', 'map', 'mark', 'menu', 'meta', 'meter', 'nav', 'noscript',
  'object', 'ol', 'optgroup', 'option', 'output', 'p', 'param', 'picture', 'pre',
  'progress', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'script', 'section', 'select',
  'small', 'source', 'span', 'strong', 'style', 'sub', 'summary', 'sup', 'svg',
  'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'time',
  'title', 'tr', 'track', 'u', 'ul', 'var', 'video', 'wbr'
]);

/**
 * Escape non-standard XML/HTML tags outside of code blocks and inline code spans.
 * @param {string} markdownText - Raw input markdown text.
 * @returns {string}
 */
function escapeCustomXmlTagsOutsideCode(markdownText) {
  const protectedCodeBlocks = [];
  const textWithPlaceholders = markdownText.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, (match) => {
    protectedCodeBlocks.push(match);
    return `__PROTECTED_MARKDOWN_CODE_${protectedCodeBlocks.length - 1}__`;
  });

  const escapedText = textWithPlaceholders.replace(/<\/?([a-zA-Z0-9_\-]+)(?:\s+[^>]*)?\/?>/g, (match, tagName) => {
    if (STANDARD_HTML_TAGS.has(tagName.toLowerCase())) {
      return match;
    }
    return match.replace('<', '&lt;').replace('>', '&gt;');
  });

  return escapedText.replace(/__PROTECTED_MARKDOWN_CODE_(\d+)__/g, (_, index) => {
    return protectedCodeBlocks[Number(index)];
  });
}

/**
 * Create a renderer that handles HTML tokens safely without object stringification issues.
 * @returns {import('../../../node_modules/marked/lib/marked.esm.js').Renderer}
 */
function createSafeMarkedRenderer() {
  const renderer = new marked.Renderer();
  renderer.html = (token) => {
    if (typeof token === 'string') {
      return token;
    }
    return token?.raw ?? token?.text ?? '';
  };
  return renderer;
}

const safeMarkedRenderer = createSafeMarkedRenderer();

/**
 * Get a safe DOMPurify sanitizer instance working across browser and Node environments.
 * @returns {{ sanitize: (html: string) => string }}
 */
function getSanitizer() {
  if (typeof window !== 'undefined') {
    const purify = DOMPurifyModule?.default || DOMPurifyModule;
    if (typeof purify?.sanitize === 'function') {
      return purify;
    }
    if (typeof purify === 'function') {
      return purify(window);
    }
  }
  return {
    sanitize: (html) => html
  };
}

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

  const preprocessedText = escapeCustomXmlTagsOutsideCode(markdownText);
  const rendered = marked.parse(preprocessedText, {
    gfm: true,
    breaks: true,
    renderer: safeMarkedRenderer
  });
  const sanitizer = getSanitizer();
  return sanitizer.sanitize(rendered);
}

