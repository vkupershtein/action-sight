const fs = require('fs');
const path = require('path');
const log = require('electron-log');
const { randomUUID } = require('crypto');
const domino = require('@mixmark-io/domino');
const TurndownService = require('turndown');
const turndownPluginGfm = require('turndown-plugin-gfm');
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

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

/**
 * Determine whether a given URL points to a non-HTML media file based on its extension.
 * @param {string} value
 * @returns {{isMedia: boolean, mimeType: string|null, isPdf: boolean, isImage: boolean}}
 */
function isNonHtmlMediaUrl(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    const pathname = parsed.pathname.toLowerCase();

    if (pathname.endsWith('.pdf')) {
      return { isMedia: true, mimeType: 'application/pdf', isPdf: true, isImage: false };
    }
    if (pathname.endsWith('.png')) {
      return { isMedia: true, mimeType: 'image/png', isPdf: false, isImage: true };
    }
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) {
      return { isMedia: true, mimeType: 'image/jpeg', isPdf: false, isImage: true };
    }
    if (pathname.endsWith('.webp')) {
      return { isMedia: true, mimeType: 'image/webp', isPdf: false, isImage: true };
    }
    if (pathname.endsWith('.gif')) {
      return { isMedia: true, mimeType: 'image/gif', isPdf: false, isImage: true };
    }
    if (pathname.endsWith('.bmp')) {
      return { isMedia: true, mimeType: 'image/bmp', isPdf: false, isImage: true };
    }
    if (pathname.endsWith('.svg')) {
      return { isMedia: true, mimeType: 'image/svg+xml', isPdf: false, isImage: true };
    }
    return { isMedia: false, mimeType: null, isPdf: false, isImage: false };
  } catch {
    return { isMedia: false, mimeType: null, isPdf: false, isImage: false };
  }
}

/**
 * Determine whether a Content-Type header string represents a non-HTML media resource.
 * @param {string} contentTypeHeader
 * @returns {{isMedia: boolean, mimeType: string|null, isPdf: boolean, isImage: boolean}}
 */
function isNonHtmlContentType(contentTypeHeader) {
  const mimeType = String(contentTypeHeader || '').split(';')[0].trim().toLowerCase();
  if (mimeType === 'application/pdf') {
    return { isMedia: true, mimeType: 'application/pdf', isPdf: true, isImage: false };
  }
  if (mimeType.startsWith('image/')) {
    return { isMedia: true, mimeType, isPdf: false, isImage: true };
  }
  return { isMedia: false, mimeType: null, isPdf: false, isImage: false };
}

/**
 * Attempt downloading a media resource safely via Node fetch.
 * @param {string} targetUrl
 * @param {object} [options]
 * @returns {Promise<{ok: boolean, buffer?: Buffer, mimeType?: string, isPdf?: boolean, isImage?: boolean, finalUrl?: string, error?: string}>}
 */
async function fetchMediaResource(targetUrl, options = {}) {
  const allowed = isUrlAllowedForWebFetch(targetUrl);
  if (!allowed.ok || !allowed.url) {
    return { ok: false, error: allowed.error || 'Invalid URL.' };
  }

  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'Fetch implementation is unavailable.' };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PAGE_LOAD_TIMEOUT_MS);

  try {
    const response = await fetchImpl(allowed.url.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
      },
      redirect: 'follow',
      signal: controller.signal
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} ${response.statusText}` };
    }

    const finalUrl = response.url || allowed.url.toString();
    const contentType = response.headers.get('content-type') || '';
    const headerCheck = isNonHtmlContentType(contentType);
    const urlCheck = isNonHtmlMediaUrl(finalUrl);

    const isPdf = headerCheck.isPdf || urlCheck.isPdf;
    const isImage = headerCheck.isImage || urlCheck.isImage;
    const mimeType = headerCheck.mimeType || urlCheck.mimeType || (isPdf ? 'application/pdf' : 'image/png');

    if (!isPdf && !isImage) {
      return { ok: false, error: 'Resource is not a PDF or image media file.' };
    }

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_MEDIA_BYTES) {
      return { ok: false, error: `Media file exceeds maximum size limit of ${MAX_MEDIA_BYTES / (1024 * 1024)}MB.` };
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length > MAX_MEDIA_BYTES) {
      return { ok: false, error: `Media file exceeds maximum size limit of ${MAX_MEDIA_BYTES / (1024 * 1024)}MB.` };
    }

    return {
      ok: true,
      buffer,
      mimeType,
      isPdf,
      isImage,
      finalUrl
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Extract provider wildcard from a model string (e.g., 'google/gemini-2.5-pro' -> 'google/*').
 * @param {string} modelName
 * @returns {string|null}
 */
function getProviderWildcard(modelName) {
  if (typeof modelName !== 'string' || !modelName.includes('/')) return null;
  const parts = modelName.trim().split('/');
  const provider = parts[0].trim().toLowerCase();
  if (!provider || provider === 'openrouter') return null;
  return `${provider}/*`;
}

/**
 * Extract text and content from a media file using OpenRouter multimodal vision capabilities.
 * @param {object} params
 * @param {string} params.url
 * @param {string} params.finalUrl
 * @param {Buffer} params.buffer
 * @param {string} params.mimeType
 * @param {boolean} params.isPdf
 * @param {boolean} params.isImage
 * @param {Function} [params.getOpenRouterKey]
 * @param {string} [params.model]
 * @param {object} [params.aiProviderClient]
 * @returns {Promise<object>}
 */
async function extractMediaContentWithAi({
  url,
  finalUrl,
  buffer,
  mimeType,
  isPdf,
  _isImage,
  getOpenRouterKey,
  getChatGptAccessToken,
  model,
  aiProviderClient
}) {
  const isChatGpt = typeof model === 'string' && model.startsWith('chatgpt:');
  const client = aiProviderClient || require('./ai-provider-client');
  let apiKey = null;
  let chatGptAccessToken = null;

  if (isChatGpt) {
    chatGptAccessToken = typeof getChatGptAccessToken === 'function' ? await getChatGptAccessToken() : null;
    if (!chatGptAccessToken) {
      return {
        status: 'failed',
        blockedReason: 'navigation_error',
        url,
        finalUrl,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: 'ChatGPT access token is required to extract PDF or image content.'
      };
    }
  } else {
    apiKey = typeof getOpenRouterKey === 'function' ? await getOpenRouterKey() : null;
    if (!apiKey) {
      return {
        status: 'failed',
        blockedReason: 'navigation_error',
        url,
        finalUrl,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: 'OpenRouter API key is required to extract PDF or image content.'
      };
    }
  }

  const base64Data = buffer.toString('base64');
  const dataUrl = `data:${mimeType};base64,${base64Data}`;

  let parsedFileName = 'file';
  try {
    const pathname = new URL(finalUrl).pathname;
    const base = path.basename(pathname);
    if (base && base.trim().length > 0) {
      parsedFileName = base.trim();
    }
  } catch {
    parsedFileName = isPdf ? 'document.pdf' : 'image.png';
  }

  let attachment = null;
  if (isPdf) {
    attachment = {
      type: 'file',
      data: dataUrl,
      mimeType,
      mediaType: mimeType,
      filename: parsedFileName
    };
  } else {
    attachment = {
      type: 'image',
      image: dataUrl
    };
  }

  const extractionPrompt = isPdf
    ? 'You are a document text extractor. Carefully read the attached PDF document and extract all readable text, headings, structure, tables, and key information into clean Markdown format.'
    : 'You are an image text and detail extractor. Carefully inspect the attached image and extract all readable text, visual details, diagrams, tables, and key information into clean Markdown format.';

  try {
    const rawModel = typeof model === 'string' ? model.trim() : '';
    const providerWildcard = getProviderWildcard(rawModel);
    const allowedModels = providerWildcard ? [providerWildcard] : null;

    const response = await client.generateChatCompletion({
      apiKey,
      chatGptAccessToken,
      model: isChatGpt ? model : 'openrouter/auto',
      costQualityTradeoff: 10,
      allowedModels,
      promptText: extractionPrompt,
      attachments: [attachment],
      enableWebSearch: false,
      injectDateSystemMessage: false
    });

    const markdown = typeof response?.text === 'string' ? response.text.trim() : '';

    return {
      status: 'success',
      blockedReason: null,
      url,
      finalUrl,
      title: parsedFileName,
      description: `Extracted content from ${isPdf ? 'PDF document' : 'image'} via OpenRouter vision`,
      markdown: markdown || `[No readable text extracted from ${parsedFileName}]`,
      truncated: false,
      contentScore: 100,
      error: null
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      status: 'failed',
      blockedReason: 'navigation_error',
      url,
      finalUrl,
      title: parsedFileName,
      description: '',
      markdown: '',
      truncated: false,
      contentScore: 0,
      error: `Failed to extract media content via OpenRouter: ${errMsg}`
    };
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
 * Extract the best readable content block from one rendered HTML document.
 * @param {string} html
 * @returns {string}
 */
function selectReadableHtml(html) {
  if (!html || typeof html !== 'string') {
    return '';
  }
  const doc = domino.createDocument(html);
  const selectors = [
    'article',
    'main',
    '[role="main"]',
    '.entry-content',
    '.post-content',
    '.article-body',
    '.article-content',
    '.main-content'
  ];
  for (const selector of selectors) {
    const element = doc.querySelector(selector);
    if (element) {
      const text = element.textContent || '';
      if (text.trim().length >= 120) {
        return element.innerHTML;
      }
    }
  }
  const body = doc.querySelector('body');
  if (body) {
    return body.innerHTML;
  }
  return html;
}

/**
 * Convert readable HTML into Markdown.
 * @param {string} html
 * @param {string} baseUrl
 * @returns {string}
 */
function htmlToMarkdown(html, baseUrl) {
  const turndownService = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-'
  });
  turndownService.use(turndownPluginGfm.gfm);
  turndownService.addRule('strip-boilerplate', {
    filter: [
      'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe',
      'nav', 'header', 'footer', 'aside', 'button', 'select', 'option',
      'textarea', 'input', 'meta', 'link'
    ],
    replacement: function () {
      return '';
    }
  });
  turndownService.addRule('resolve-links', {
    filter: 'a',
    replacement: function (content, node) {
      const href = node.getAttribute('href');
      if (!href) {
        return content;
      }
      const resolvedHref = resolveHref(href, baseUrl);
      if (!resolvedHref) {
        return content;
      }
      return `[${content}](${resolvedHref})`;
    }
  });
  turndownService.addRule('resolve-images', {
    filter: 'img',
    replacement: function (content, node) {
      const src = node.getAttribute('src');
      if (!src) {
        return '';
      }
      const alt = node.getAttribute('alt') || 'image';
      const resolvedSrc = resolveHref(src, baseUrl);
      if (!resolvedSrc) {
        return alt;
      }
      return `![${alt}](${resolvedSrc})`;
    }
  });
  let markdown = turndownService.turndown(html || '');
  markdown = markdown
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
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
  if (process.env.IS_DEBUG_LOG === 'true') {
    log.info(`[Web Fetch Debug] HTML conversion metrics:\n  Initial HTML: ${html ? html.length : 0} chars\n  Cleaned HTML: ${readableHtml ? readableHtml.length : 0} chars\n  Converted Markdown: ${markdown ? markdown.length : 0} chars`);
  }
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
 * Save the captured HTML and resulting markdown to the log directory for debugging.
 * Only runs if process.env.IS_DEBUG_LOG === 'true'.
 * 
 * @param {string} html - The raw snapshot HTML.
 * @param {string} markdown - The extracted Markdown.
 * @param {string} prefix - A label for the capture (e.g. 'hidden' or 'interactive').
 */
function saveDebugWebCapture(html, markdown, prefix) {
  if (process.env.IS_DEBUG_LOG !== 'true') {
    return;
  }
  try {
    const logFilePath = log.transports.file.getFile().path;
    const logDir = path.dirname(logFilePath);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const id = randomUUID().slice(0, 8);
    const htmlFilename = `web-capture-${timestamp}-${id}-${prefix}-initial.html`;
    const mdFilename = `web-capture-${timestamp}-${id}-${prefix}-extracted.md`;
    const htmlPath = path.join(logDir, htmlFilename);
    const mdPath = path.join(logDir, mdFilename);
    fs.writeFileSync(htmlPath, html || '', 'utf-8');
    fs.writeFileSync(mdPath, markdown || '', 'utf-8');
    log.info(`[Web Fetch Debug] Saved debug page captures near logs:\n  HTML: ${htmlPath}\n  Markdown: ${mdPath}`);
  } catch (error) {
    log.error('[Web Fetch Debug] Failed to save debug capture files:', error?.message || error);
  }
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
   * Extract readable Markdown content from one public webpage or media file URL.
   * @param {string} rawUrl
   * @param {object} [options]
   * @returns {Promise<object>}
   */
  async function extractPage(rawUrl, options = {}) {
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

    const getOpenRouterKey = options.getOpenRouterKey || deps.getOpenRouterKey;
    const getChatGptAccessToken = options.getChatGptAccessToken || deps.getChatGptAccessToken;
    const model = options.model || deps.model;
    const aiProviderClient = options.aiProviderClient || deps.aiProviderClient;

    const mediaRes = await fetchMediaResource(allowed.url.toString(), { fetch: options.fetch || deps.fetch });
    if (mediaRes.ok && mediaRes.buffer && (mediaRes.isPdf || mediaRes.isImage)) {
      return await extractMediaContentWithAi({
        url: allowed.url.toString(),
        finalUrl: mediaRes.finalUrl || allowed.url.toString(),
        buffer: mediaRes.buffer,
        mimeType: mediaRes.mimeType,
        isPdf: mediaRes.isPdf,
        isImage: mediaRes.isImage,
        getOpenRouterKey,
        getChatGptAccessToken,
        model,
        aiProviderClient
      });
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

            saveDebugWebCapture(snapshot?.html || '', readable.markdown, 'hidden');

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
  isNonHtmlMediaUrl,
  isNonHtmlContentType,
  fetchMediaResource,
  extractMediaContentWithAi,
  getProviderWildcard,
  htmlToMarkdown,
  selectReadableHtml,
  truncateMarkdown,
  buildPageSnapshotScript,
  classifyPage,
  saveDebugWebCapture
};
