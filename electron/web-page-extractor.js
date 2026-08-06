const log = require('electron-log');
const { randomUUID } = require('crypto');
const { markWebContentsForInternalNavigation } = require('./external-link-handler');

const PAGE_LOAD_TIMEOUT_MS = 15000;
const PAGE_SETTLE_DELAY_MS = 1200;
const MAX_MARKDOWN_CHARS = 40000;
const TRUNCATION_MARKER = '\n\n[Content truncated after 40000 characters]';

/**
 * Determine whether one hostname is a blocked literal loopback or private IPv4 address.
 * @param {string} hostname
 * @returns {boolean}
 */
function isBlockedIpv4Literal(hostname) {
  const match = String(hostname || '').trim().match(/^(\d{1,3})(?:\.(\d{1,3})){3}$/);
  if (!match) return false;

  const parts = String(hostname).split('.').map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }

  const [first, second] = parts;
  if (first === 0 || first === 10 || first === 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  return false;
}

/**
 * Determine whether one hostname is a blocked literal loopback or private IPv6 address.
 * @param {string} hostname
 * @returns {boolean}
 */
function isBlockedIpv6Literal(hostname) {
  const normalized = String(hostname || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!normalized.includes(':')) return false;
  if (normalized === '::1') return true;
  if (normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('fe80:')) return true;
  return false;
}

/**
 * Determine whether one URL is allowed for public web fetch.
 * @param {string} value
 * @returns {{ok: boolean, url: URL|null, error: string|null}}
 */
function isUrlAllowedForWebFetch(value) {
  try {
    const url = new URL(String(value || '').trim());
    const protocol = url.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') {
      return { ok: false, url: null, error: 'Only http and https URLs are supported.' };
    }

    const hostname = url.hostname.trim().toLowerCase();
    if (!hostname) {
      return { ok: false, url: null, error: 'URL hostname is required.' };
    }

    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
      return { ok: false, url: null, error: 'Localhost URLs are not allowed.' };
    }

    if (isBlockedIpv4Literal(hostname) || isBlockedIpv6Literal(hostname)) {
      return { ok: false, url: null, error: 'Private or loopback IP URLs are not allowed.' };
    }

    return { ok: true, url, error: null };
  } catch {
    return { ok: false, url: null, error: 'Invalid URL.' };
  }
}

/**
 * Decode a small safe subset of HTML entities.
 * @param {string} value
 * @returns {string}
 */
function decodeHtmlEntities(value) {
  const entities = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'"
  };

  return String(value || '')
    .replace(/&(nbsp|amp|lt|gt|quot);|&#39;/g, (match) => entities[match] || match)
    .replace(/&#(\d+);/g, (_match, code) => {
      const numeric = Number(code);
      return Number.isInteger(numeric) ? String.fromCharCode(numeric) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => {
      const numeric = Number.parseInt(code, 16);
      return Number.isInteger(numeric) ? String.fromCharCode(numeric) : '';
    });
}

/**
 * Collapse whitespace while preserving intentional line breaks.
 * @param {string} value
 * @returns {string}
 */
function normalizeWhitespace(value) {
  return String(value || '')
    .replace(/\r/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

/**
 * Strip HTML tags from one string and return readable text.
 * @param {string} value
 * @returns {string}
 */
function stripTagsToText(value) {
  return normalizeWhitespace(
    decodeHtmlEntities(
      String(value || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|section|article|main|li|blockquote|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
  );
}

/**
 * Escape Markdown-sensitive characters in plain text.
 * @param {string} value
 * @returns {string}
 */
function escapeMarkdownText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/[[\]`*_{}()#+!|>-]/g, '\\$&');
}

/**
 * Resolve one possibly-relative URL against a page URL.
 * @param {string} href
 * @param {string} baseUrl
 * @returns {string}
 */
function resolveHref(href, baseUrl) {
  try {
    return new URL(String(href || '').trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

/**
 * Remove clearly non-content blocks from one HTML fragment.
 * @param {string} html
 * @returns {string}
 */
function removeBoilerplateHtml(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '')
    .replace(/<template\b[\s\S]*?<\/template>/gi, '')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, '')
    .replace(/<canvas\b[\s\S]*?<\/canvas>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<(nav|header|footer|aside|form|dialog|button|select|option|textarea)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(input|meta|link)\b[^>]*>/gi, '');
}

/**
 * Extract the inner body HTML from one full document string.
 * @param {string} html
 * @returns {string}
 */
function extractBodyHtml(html) {
  const match = String(html || '').match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (match) return match[1];
  return String(html || '');
}

/**
 * Extract the best readable content block from one rendered HTML document.
 * @param {string} html
 * @returns {string}
 */
function selectReadableHtml(html) {
  const bodyHtml = removeBoilerplateHtml(extractBodyHtml(html));
  const prioritizedPatterns = [
    /<article\b[^>]*>([\s\S]*?)<\/article>/i,
    /<main\b[^>]*>([\s\S]*?)<\/main>/i,
    /<([a-z0-9]+)\b[^>]*\brole=["']main["'][^>]*>([\s\S]*?)<\/\1>/i,
    /<([a-z0-9]+)\b[^>]*\bclass=["'][^"']*(entry-content|post-content|article-body|article-content|main-content)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i
  ];

  for (const pattern of prioritizedPatterns) {
    const match = bodyHtml.match(pattern);
    if (!match) continue;
    const candidate = match[match.length - 1];
    if (stripTagsToText(candidate).length >= 120) {
      return candidate;
    }
  }

  return bodyHtml;
}

/**
 * Convert one HTML list block into Markdown.
 * @param {string} html
 * @param {string} tagName
 * @param {string} baseUrl
 * @returns {string}
 */
function convertListBlocks(html, tagName, baseUrl) {
  const pattern = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  return String(html || '').replace(pattern, (_match, listHtml) => {
    const itemPattern = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    const items = [];
    let itemMatch;
    let index = 1;

    while ((itemMatch = itemPattern.exec(listHtml)) !== null) {
      const itemText = htmlToMarkdown(itemMatch[1], baseUrl).trim();
      if (!itemText) continue;
      const prefix = tagName.toLowerCase() === 'ol' ? `${index}. ` : '- ';
      items.push(`${prefix}${itemText.replace(/\n+/g, ' ').trim()}`);
      index += 1;
    }

    return items.length ? `\n\n${items.join('\n')}\n\n` : '\n\n';
  });
}

/**
 * Convert simple HTML tables into Markdown-like lines.
 * @param {string} html
 * @param {string} baseUrl
 * @returns {string}
 */
function convertTables(html, baseUrl) {
  return String(html || '').replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_match, tableHtml) => {
    const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    const rows = [];
    let rowMatch;

    while ((rowMatch = rowPattern.exec(tableHtml)) !== null) {
      const cellPattern = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
      const cells = [];
      let cellMatch;

      while ((cellMatch = cellPattern.exec(rowMatch[1])) !== null) {
        const cellText = htmlToMarkdown(cellMatch[2], baseUrl).replace(/\n+/g, ' ').trim();
        cells.push(cellText);
      }

      if (cells.length) {
        rows.push(`| ${cells.join(' | ')} |`);
      }
    }

    return rows.length ? `\n\n${rows.join('\n')}\n\n` : '\n\n';
  });
}

/**
 * Convert readable HTML into Markdown.
 * @param {string} html
 * @param {string} baseUrl
 * @returns {string}
 */
function htmlToMarkdown(html, baseUrl) {
  let markdown = removeBoilerplateHtml(html);

  markdown = convertTables(markdown, baseUrl);
  markdown = convertListBlocks(markdown, 'ol', baseUrl);
  markdown = convertListBlocks(markdown, 'ul', baseUrl);

  markdown = markdown.replace(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_match, code) => {
    return `\n\n\`\`\`\n${decodeHtmlEntities(code).trim()}\n\`\`\`\n\n`;
  });

  markdown = markdown.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_match, code) => {
    return `\n\n\`\`\`\n${stripTagsToText(code)}\n\`\`\`\n\n`;
  });

  markdown = markdown.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_match, content) => {
    const lines = htmlToMarkdown(content, baseUrl)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `> ${line}`);
    return lines.length ? `\n\n${lines.join('\n')}\n\n` : '\n\n';
  });

  markdown = markdown.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_match, level, content) => {
    const text = stripTagsToText(content);
    return text ? `\n\n${'#'.repeat(Number(level))} ${escapeMarkdownText(text)}\n\n` : '\n\n';
  });

  markdown = markdown.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (_match, content) => {
    const text = htmlToMarkdown(content, baseUrl).trim();
    return text ? `\n\n${text}\n\n` : '\n\n';
  });

  markdown = markdown.replace(/<(article|main|section|div)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_match, _tag, content) => {
    const text = htmlToMarkdown(content, baseUrl).trim();
    return text ? `\n\n${text}\n\n` : '\n\n';
  });

  markdown = markdown.replace(/<br\s*\/?>/gi, '  \n');
  markdown = markdown.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  markdown = markdown.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_match, href, content) => {
    const text = stripTagsToText(content);
    const resolvedHref = resolveHref(href, baseUrl);
    if (!resolvedHref) {
      return escapeMarkdownText(text || href);
    }
    const label = escapeMarkdownText(text || resolvedHref);
    return `[${label}](${resolvedHref})`;
  });

  markdown = markdown.replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*src=["']([^"']+)["'][^>]*>/gi, (_match, alt, src) => {
    const resolvedSrc = resolveHref(src, baseUrl);
    const label = escapeMarkdownText(stripTagsToText(alt) || 'image');
    return resolvedSrc ? `![${label}](${resolvedSrc})` : label;
  });

  markdown = markdown.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_match, _tag, content) => {
    const text = stripTagsToText(content);
    return text ? `**${escapeMarkdownText(text)}**` : '';
  });

  markdown = markdown.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_match, _tag, content) => {
    const text = stripTagsToText(content);
    return text ? `*${escapeMarkdownText(text)}*` : '';
  });

  markdown = markdown.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_match, content) => {
    const text = stripTagsToText(content);
    return text ? `\`${escapeMarkdownText(text)}\`` : '';
  });

  markdown = decodeHtmlEntities(markdown);
  markdown = markdown.replace(/<[^>]+>/g, ' ');
  markdown = markdown.replace(/[ \t]+\n/g, '\n');
  markdown = markdown.replace(/\n{3,}/g, '\n\n');
  markdown = markdown.replace(/[ \t]{2,}/g, ' ');
  markdown = markdown.trim();

  return markdown;
}

/**
 * Truncate Markdown content to the configured cap.
 * @param {string} markdown
 * @param {number} maxChars
 * @returns {{markdown: string, truncated: boolean}}
 */
function truncateMarkdown(markdown, maxChars = MAX_MARKDOWN_CHARS) {
  const text = String(markdown || '').trim();
  if (text.length <= maxChars) {
    return { markdown: text, truncated: false };
  }

  const headLength = Math.max(0, maxChars - TRUNCATION_MARKER.length);
  const truncatedText = `${text.slice(0, headLength).trimEnd()}${TRUNCATION_MARKER}`;
  return { markdown: truncatedText, truncated: true };
}

/**
 * Build the final readable document payload from one rendered page snapshot.
 * @param {{html?: string, url?: string, title?: string, description?: string}} snapshot
 * @param {{maxMarkdownChars?: number}} options
 * @returns {{title: string, description: string, markdown: string, truncated: boolean}}
 */
function extractReadableDocument(snapshot, options = {}) {
  const html = typeof snapshot?.html === 'string' ? snapshot.html : '';
  const url = typeof snapshot?.url === 'string' ? snapshot.url : '';
  const title = normalizeWhitespace(snapshot?.title || '');
  const description = normalizeWhitespace(snapshot?.description || '');
  const readableHtml = selectReadableHtml(html);
  const markdown = htmlToMarkdown(readableHtml, url);
  const fallbackMarkdown = markdown || stripTagsToText(readableHtml);
  const truncated = truncateMarkdown(fallbackMarkdown, options.maxMarkdownChars ?? MAX_MARKDOWN_CHARS);

  return {
    title,
    description,
    markdown: truncated.markdown,
    truncated: truncated.truncated
  };
}

/**
 * Build the page-snapshot JavaScript executed inside the hidden renderer.
 * @param {{injectToolbar?: boolean}} [options]
 * @returns {string}
 */
function buildPageSnapshotScript(options = {}) {
  const injectToolbar = !!options.injectToolbar;
  return `(() => {
    if (${injectToolbar} && !document.getElementById('prompt-catcher-capture-toolbar-host')) {
      const host = document.createElement('div');
      host.id = 'prompt-catcher-capture-toolbar-host';
      host.style.position = 'fixed';
      host.style.top = '15px';
      host.style.left = '50%';
      host.style.transform = 'translateX(-50%)';
      host.style.width = 'auto';
      host.style.height = '48px';
      host.style.zIndex = '2147483647';
      host.style.pointerEvents = 'none';

      const shadowRoot = host.attachShadow({ mode: 'open' });

      const toolbar = document.createElement('div');
      toolbar.id = 'prompt-catcher-capture-toolbar';
      toolbar.style.pointerEvents = 'auto';
      toolbar.style.width = 'auto';
      toolbar.style.maxWidth = '90vw';
      toolbar.style.height = '48px';
      toolbar.style.background = 'rgba(18, 18, 23, 0.85)';
      toolbar.style.backdropFilter = 'blur(12px)';
      toolbar.style.webkitBackdropFilter = 'blur(12px)';
      toolbar.style.border = '1px solid rgba(255, 255, 255, 0.15)';
      toolbar.style.boxShadow = '0 8px 32px rgba(0, 0, 0, 0.4)';
      toolbar.style.borderRadius = '24px';
      toolbar.style.display = 'flex';
      toolbar.style.alignItems = 'center';
      toolbar.style.padding = '0 6px 0 16px';
      toolbar.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
      toolbar.style.color = '#ffffff';
      toolbar.style.boxSizing = 'border-box';
      toolbar.style.gap = '12px';
      toolbar.style.userSelect = 'none';

      const text = document.createElement('span');
      text.className = 'text';
      text.textContent = 'Sign in/interact if needed, then click capture';
      text.style.fontSize = '13px';
      text.style.fontWeight = '500';
      text.style.whiteSpace = 'nowrap';
      text.style.color = 'rgba(255, 255, 255, 0.9)';

      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = 'Capture Page';
      btn.style.background = 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)';
      btn.style.color = '#ffffff';
      btn.style.border = 'none';
      btn.style.padding = '0 16px';
      btn.style.height = '36px';
      btn.style.borderRadius = '18px';
      btn.style.fontSize = '13px';
      btn.style.fontWeight = '600';
      btn.style.cursor = 'pointer';
      btn.style.display = 'flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
      btn.style.transition = 'transform 0.15s ease, filter 0.15s ease';
      btn.style.boxShadow = '0 4px 12px rgba(99, 102, 241, 0.3)';

      btn.onmouseenter = () => {
        btn.style.transform = 'translateY(-1px) scale(1.02)';
        btn.style.filter = 'brightness(1.1)';
      };
      btn.onmouseleave = () => {
        btn.style.transform = 'none';
        btn.style.filter = 'none';
      };
      btn.onmousedown = () => {
        btn.style.transform = 'translateY(1px) scale(0.98)';
      };
      btn.onmouseup = () => {
        btn.style.transform = 'translateY(-1px) scale(1.02)';
      };

      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.__promptCatcherForceCapture = true;
      };

      toolbar.appendChild(text);
      toolbar.appendChild(btn);
      shadowRoot.appendChild(toolbar);
      document.body.appendChild(host);
    }

    const metaDescription = document.querySelector('meta[name="description"], meta[property="og:description"]');
    return {
      html: document.documentElement ? document.documentElement.outerHTML : '',
      url: window.location.href,
      title: document.title || '',
      description: metaDescription ? (metaDescription.getAttribute('content') || '') : '',
      forceCapture: !!window.__promptCatcherForceCapture
    };
  })();`;
}

/**
 * Delay for the provided number of milliseconds.
 * @param {number} durationMs
 * @returns {Promise<void>}
 */
function sleep(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

/**
 * Classify readable document content.
 * @param {{title: string, description: string, markdown: string}} readable
 * @param {string} rawUrl
 * @param {string} finalUrl
 * @param {{isInteractive?: boolean}} [options]
 * @returns {{status: string, blockedReason: string|null, contentScore: number}}
 */
function classifyPage(readable, rawUrl, finalUrl, options = {}) {
  const title = readable.title || '';
  const description = readable.description || '';
  const markdown = readable.markdown || '';
  const isInteractive = !!options.isInteractive;

  let textMarkers = [
    'captcha',
    'verify you are human',
    'access denied',
    'unusual traffic',
    'sign in',
    'log in',
    'login',
    'signin',
    'sign-in',
    'log-in',
    'sign into',
    'log into',
    'sign-on',
    'log-on',
    'sign on',
    'log on',
    'two-factor',
    '2fa',
    'mfa',
    'one-time password',
    'otp',
    'enter code',
    'password',
    'create account',
    'accept cookies',
    'consent',
    'cookie policy',
    'privacy settings'
  ];

  let urlMarkers = [
    'login',
    'signin',
    'signup',
    'authorize',
    'auth',
    'oauth',
    'sso',
    'checkpoint',
    'captcha',
    'challenge'
  ];

  if (isInteractive) {
    textMarkers = textMarkers.filter((m) =>
      m !== 'password' &&
      m !== 'accept cookies' &&
      m !== 'consent' &&
      m !== 'cookie policy' &&
      m !== 'privacy settings'
    );
    urlMarkers = urlMarkers.filter((m) =>
      m !== 'auth' &&
      m !== 'oauth' &&
      m !== 'sso'
    );
  }

  const textToTest = `${title} ${description} ${markdown}`.toLowerCase();
  const urlToTest = `${rawUrl || ''} ${finalUrl || ''}`.toLowerCase();

  let matchedMarker = null;
  for (const marker of textMarkers) {
    if (textToTest.includes(marker)) {
      matchedMarker = marker;
      break;
    }
  }

  let matchedUrlMarker = null;
  if (!matchedMarker) {
    for (const marker of urlMarkers) {
      if (urlToTest.includes(marker)) {
        matchedUrlMarker = marker;
        break;
      }
    }
  }

  const loadingMarkers = [
    'loading...',
    'loading gmail',
    'loading inbox',
    'wird geladen',
    'please wait',
    'working...'
  ];

  let matchedLoadingMarker = null;
  if (!matchedMarker && !matchedUrlMarker) {
    for (const marker of loadingMarkers) {
      if (textToTest.includes(marker)) {
        matchedLoadingMarker = marker;
        break;
      }
    }
  }

  let contentScore = Math.min(100, Math.floor(markdown.length / 10));
  if (matchedMarker || matchedUrlMarker) {
    contentScore = Math.max(0, contentScore - 50);
  }

  if (matchedMarker) {
    let blockedReason = 'captcha';
    if (
      matchedMarker === 'sign in' ||
      matchedMarker === 'log in' ||
      matchedMarker === 'login' ||
      matchedMarker === 'signin' ||
      matchedMarker === 'sign-in' ||
      matchedMarker === 'log-in' ||
      matchedMarker === 'sign into' ||
      matchedMarker === 'log into' ||
      matchedMarker === 'sign-on' ||
      matchedMarker === 'log-on' ||
      matchedMarker === 'sign on' ||
      matchedMarker === 'log on' ||
      matchedMarker === 'two-factor' ||
      matchedMarker === '2fa' ||
      matchedMarker === 'mfa' ||
      matchedMarker === 'one-time password' ||
      matchedMarker === 'otp' ||
      matchedMarker === 'enter code' ||
      matchedMarker === 'password' ||
      matchedMarker === 'create account'
    ) {
      blockedReason = 'login';
    } else if (
      matchedMarker === 'accept cookies' ||
      matchedMarker === 'consent' ||
      matchedMarker === 'cookie policy' ||
      matchedMarker === 'privacy settings'
    ) {
      blockedReason = 'consent';
    }
    if (!isInteractive) {
      log.warn(`[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: ${blockedReason}) for URL: ${finalUrl || rawUrl}. Trigger word: "${matchedMarker}"`);
    }
    return {
      status: 'interactive_required',
      blockedReason,
      contentScore
    };
  }

  if (matchedUrlMarker) {
    let blockedReason = 'login';
    if (matchedUrlMarker === 'captcha' || matchedUrlMarker === 'challenge') {
      blockedReason = 'captcha';
    }
    if (!isInteractive) {
      log.warn(`[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: ${blockedReason}) for URL: ${finalUrl || rawUrl}. Trigger URL keyword: "${matchedUrlMarker}"`);
    }
    return {
      status: 'interactive_required',
      blockedReason,
      contentScore
    };
  }

  if (matchedLoadingMarker) {
    if (!isInteractive) {
      log.warn(`[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: low_content) for URL: ${finalUrl || rawUrl}. Trigger loading keyword: "${matchedLoadingMarker}"`);
    }
    return {
      status: 'interactive_required',
      blockedReason: 'low_content',
      contentScore
    };
  }

  const minLength = 400;
  if (markdown.length < minLength) {
    if (!isInteractive) {
      log.warn(`[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: low_content) for URL: ${finalUrl || rawUrl}. Content length (${markdown.length}) below threshold (${minLength})`);
    }
    return {
      status: 'interactive_required',
      blockedReason: 'low_content',
      contentScore
    };
  }

  return {
    status: 'success',
    blockedReason: null,
    contentScore
  };
}

/**
 * Create one web-page extractor backed by a hidden Electron BrowserWindow.
 * @param {{BrowserWindow?: any, timeoutMs?: number, settleDelayMs?: number, maxMarkdownChars?: number}} deps
 * @returns {{extractPage: (url: string) => Promise<object>}}
 */
function createWebPageExtractor(deps = {}) {
  const BrowserWindowClass = deps.BrowserWindow || require('electron').BrowserWindow;
  const timeoutMs = Number(deps.timeoutMs) > 0 ? Number(deps.timeoutMs) : PAGE_LOAD_TIMEOUT_MS;
  const settleDelayMs = Number(deps.settleDelayMs) >= 0 ? Number(deps.settleDelayMs) : PAGE_SETTLE_DELAY_MS;
  const maxMarkdownChars = Number(deps.maxMarkdownChars) > 0 ? Number(deps.maxMarkdownChars) : MAX_MARKDOWN_CHARS;

  /**
   * Extract readable Markdown content from one public webpage.
   * @param {string} rawUrl
   * @returns {Promise<object>}
   */
  async function extractPage(rawUrl) {
    const allowed = isUrlAllowedForWebFetch(rawUrl);
    if (!allowed.ok || !allowed.url) {
      return {
        status: 'failed',
        blockedReason: 'navigation_error',
        url: rawUrl,
        finalUrl: null,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: allowed.error || 'Invalid URL.'
      };
    }

    let windowRef = null;
    let timeoutId = null;
    const partition = `web-fetch-${randomUUID()}`;

    try {
      const operation = new Promise((resolve, reject) => {
        windowRef = new BrowserWindowClass({
          show: false,
          width: 1200,
          height: 900,
          frame: false,
          skipTaskbar: true,
          focusable: false,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            partition
          }
        });

        const session = windowRef.webContents.session;
        if (session) {
          session.setPermissionCheckHandler((webContents, permission) => {
            if (permission === 'web-authn' || permission === 'bluetooth') {
              return false;
            }
            return true;
          });
          session.setDevicePermissionHandler(() => {
            return false;
          });
        }

        markWebContentsForInternalNavigation(windowRef.webContents);

        if (typeof windowRef.webContents.getUserAgent === 'function') {
          const defaultUA = windowRef.webContents.getUserAgent();
          const maskedUA = defaultUA
            .replace(/Electron\/\S+\s?/g, '')
            .replace(/Chrome\/\d+(\.\d+)+/g, 'Chrome/128.0.0.0');
          if (typeof windowRef.webContents.setUserAgent === 'function') {
            windowRef.webContents.setUserAgent(maskedUA);
          }
        }

        if (windowRef.webContents?.setWindowOpenHandler) {
          windowRef.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        }

        let safetyBlocked = false;
        const checkSafety = (event, url) => {
          if (url === 'about:blank') {
            return;
          }
          const allowedUrl = isUrlAllowedForWebFetch(url);
          if (!allowedUrl.ok) {
            event.preventDefault();
            safetyBlocked = true;
            reject(new Error(allowedUrl.error || 'Blocked by security policy'));
          }
        };

        windowRef.webContents.on('will-navigate', checkSafety);
        windowRef.webContents.on('will-redirect', checkSafety);

        windowRef.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL) => {
          if (safetyBlocked) return;
          if (errorCode === -3) return;
          reject(new Error(`Failed to load page: ${errorDescription} (${errorCode})`));
        });

        const performExtraction = async () => {
          try {
            if (settleDelayMs > 0) {
              await sleep(settleDelayMs);
            }

            const snapshot = await windowRef.webContents.executeJavaScript(buildPageSnapshotScript(), true);
            const finalUrl = typeof snapshot?.url === 'string' ? snapshot.url : allowed.url.toString();

            const finalAllowed = isUrlAllowedForWebFetch(finalUrl);
            if (!finalAllowed.ok) {
              reject(new Error(`Final URL blocked: ${finalAllowed.error}`));
              return;
            }

            const readable = extractReadableDocument({
              html: snapshot?.html || '',
              url: finalUrl,
              title: snapshot?.title || '',
              description: snapshot?.description || ''
            }, { maxMarkdownChars });

            const classification = classifyPage(readable, allowed.url.toString(), finalUrl);

            resolve({
              status: classification.status,
              blockedReason: classification.blockedReason,
              url: allowed.url.toString(),
              finalUrl,
              title: readable.title,
              description: readable.description,
              markdown: readable.markdown,
              truncated: readable.truncated,
              contentScore: classification.contentScore,
              error: null
            });
          } catch (err) {
            reject(err);
          }
        };

        windowRef.loadURL(allowed.url.toString()).then(performExtraction).catch((err) => {
          if (err && (err.code === 'ERR_ABORTED' || err.errno === -3)) {
            void performExtraction();
            return;
          }
          reject(err);
        });
      });

      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`Page load timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      });

      return await Promise.race([operation, timeout]);
    } catch (error) {
      const isTimeout = error.message && error.message.includes('timed out');
      return {
        status: 'failed',
        blockedReason: isTimeout ? 'timeout' : 'navigation_error',
        url: allowed.url.toString(),
        finalUrl: null,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: error.message || 'Failed to fetch page.'
      };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      if (windowRef && !windowRef.isDestroyed()) {
        windowRef.destroy();
      }
    }
  }

  return {
    extractPage
  };
}

module.exports = {
  PAGE_LOAD_TIMEOUT_MS,
  PAGE_SETTLE_DELAY_MS,
  MAX_MARKDOWN_CHARS,
  TRUNCATION_MARKER,
  createWebPageExtractor,
  extractReadableDocument,
  isUrlAllowedForWebFetch,
  htmlToMarkdown,
  selectReadableHtml,
  truncateMarkdown,
  buildPageSnapshotScript,
  classifyPage
};
