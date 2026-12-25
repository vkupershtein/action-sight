import { marked } from '../../../node_modules/marked/lib/marked.esm.js';
import DOMPurifyModule from '../../../node_modules/dompurify/dist/purify.es.mjs';
import katex from '../../../node_modules/katex/dist/katex.mjs';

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

  const escapedText = textWithPlaceholders.replace(/<\/?([a-zA-Z0-9_-]+)(?:\s+[^>]*)?\/?>/g, (match, tagName) => {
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
  const defaultTableRenderer = marked.Renderer.prototype.table;
  renderer.html = (token) => {
    if (typeof token === 'string') {
      return token;
    }
    return token?.raw ?? token?.text ?? '';
  };
  renderer.table = function renderTable(...args) {
    return `<div class="chat-table-wrapper">${defaultTableRenderer.apply(this, args)}</div>`;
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
 * Escape HTML special characters for safe fallback text rendering.
 * @param {string} text - Raw text to escape.
 * @returns {string}
 */
function escapeHtmlText(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Extract LaTeX math expressions outside code blocks into alphanumeric placeholders.
 * @param {string} markdownText - Raw input markdown text.
 * @returns {{ text: string, mathTokens: Array<{ expression: string, displayMode: boolean, raw: string }> }}
 */
function extractMathPlaceholders(markdownText) {
  const protectedCodeBlocks = [];
  const textWithProtectedCode = markdownText.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, (match) => {
    protectedCodeBlocks.push(match);
    return `PROTECTEDCODEBLOCK${protectedCodeBlocks.length - 1}END`;
  });

  const mathTokens = [];
  const registerMath = (expression, displayMode, raw) => {
    const index = mathTokens.length;
    mathTokens.push({ expression, displayMode, raw });
    return `KATEXMATHPLACEHOLDER${index}END`;
  };

  let processed = textWithProtectedCode.replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, (raw, expr) => {
    return registerMath(expr.trim(), true, raw);
  });

  processed = processed.replace(/(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g, (raw, expr) => {
    return registerMath(expr.trim(), true, raw);
  });

  processed = processed.replace(/(?<!\\)\\\(([^\n]+?)(?<!\\)\\\)/g, (raw, expr) => {
    return registerMath(expr.trim(), false, raw);
  });

  processed = processed.replace(/(?<![\\$])\$(?!\s)([^\n$]+?)(?<!\s)(?<!\\)\$(?![\d$])/g, (raw, expr) => {
    return registerMath(expr, false, raw);
  });

  const restoredText = processed.replace(/PROTECTEDCODEBLOCK(\d+)END/g, (_, index) => {
    return protectedCodeBlocks[Number(index)];
  });

  return { text: restoredText, mathTokens };
}

/**
 * Render extracted math placeholders using KaTeX with graceful raw fallback on parse errors.
 * @param {string} sanitizedHtml - Sanitized HTML containing math placeholders.
 * @param {Array<{ expression: string, displayMode: boolean, raw: string }>} mathTokens - Extracted math tokens.
 * @returns {string}
 */
function restoreMathPlaceholders(sanitizedHtml, mathTokens) {
  if (!mathTokens.length) {
    return sanitizedHtml;
  }

  let output = sanitizedHtml;
  mathTokens.forEach((token, index) => {
    const placeholder = `KATEXMATHPLACEHOLDER${index}END`;
    let renderedMath;
    try {
      const katexHtml = katex.renderToString(token.expression, {
        displayMode: token.displayMode,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
        maxExpand: 1000,
        maxSize: 100
      });
      renderedMath = token.displayMode
        ? `<div class="katex-block-wrapper">${katexHtml}</div>`
        : `<span class="katex-inline-wrapper">${katexHtml}</span>`;
    } catch {
      renderedMath = escapeHtmlText(token.raw);
    }

    if (token.displayMode) {
      const paragraphPattern = new RegExp(`<p>\\s*${placeholder}\\s*</p>`, 'g');
      output = output.replace(paragraphPattern, () => renderedMath);
    }
    output = output.split(placeholder).join(renderedMath);
  });

  return output;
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

  const { text: textWithMathPlaceholders, mathTokens } = extractMathPlaceholders(markdownText);
  const preprocessedText = escapeCustomXmlTagsOutsideCode(textWithMathPlaceholders);
  const rendered = marked.parse(preprocessedText, {
    gfm: true,
    breaks: true,
    renderer: safeMarkedRenderer
  });
  const sanitizer = getSanitizer();
  const sanitized = sanitizer.sanitize(rendered);
  return restoreMathPlaceholders(sanitized, mathTokens);
}

