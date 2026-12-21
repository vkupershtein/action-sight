// eslint-disable-next-line @typescript-eslint/no-require-imports
const domino = require('@mixmark-io/domino') as {
  createDocument: (html: string) => {
    querySelector: (selector: string) => { textContent: string | null; innerHTML: string } | null;
  };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const TurndownService = require('turndown') as new (options: {
  headingStyle: string;
  codeBlockStyle: string;
  bulletListMarker: string;
}) => {
  use: (plugin: unknown) => void;
  addRule: (
    name: string,
    rule: {
      filter: string | string[];
      replacement: (content: string, node: { getAttribute: (name: string) => string | null }) => string;
    }
  ) => void;
  turndown: (html: string) => string;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const turndownPluginGfm = require('turndown-plugin-gfm') as { gfm: unknown };

export const MAX_MARKDOWN_CHARS = 40000;
export const TRUNCATION_MARKER = '\n\n[Content truncated after 40000 characters]';

export interface UrlValidationResult {
  ok: boolean;
  url: URL | null;
  error: string | null;
}

export interface MediaTypeInfo {
  isMedia: boolean;
  mimeType: string | null;
  isPdf: boolean;
  isImage: boolean;
}

export interface PageSnapshot {
  html?: string;
  url?: string;
  title?: string;
  description?: string;
  forceCapture?: boolean;
}

export interface ReadableDocument {
  title: string;
  description: string;
  markdown: string;
  truncated: boolean;
}

export interface PageClassification {
  status: 'success' | 'interactive_required';
  blockedReason: 'captcha' | 'login' | 'consent' | 'low_content' | null;
  contentScore: number;
}

export interface TranscriptSegment {
  text: string;
  duration: number;
  offset: number;
  lang?: string;
}

function isBlockedIpv4Literal(hostname: string): boolean {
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

function isBlockedIpv6Literal(hostname: string): boolean {
  const normalized = String(hostname || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!normalized.includes(':')) return false;
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('fe80:')) return true;
  return false;
}

/**
 * Validate whether a URL is a public http/https URL safe for web fetch.
 * @param value - Candidate URL string.
 * @returns Validation result with parsed URL or block reason.
 */
export function isUrlAllowedForWebFetch(value: unknown): UrlValidationResult {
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
 * Determine whether a URL path ends with a supported PDF or image extension.
 * @param value - Candidate URL string.
 * @returns Media type classification.
 */
export function isNonHtmlMediaUrl(value: unknown): MediaTypeInfo {
  try {
    const parsed = new URL(String(value || '').trim());
    const pathname = parsed.pathname.toLowerCase();

    if (pathname.endsWith('.pdf')) return { isMedia: true, mimeType: 'application/pdf', isPdf: true, isImage: false };
    if (pathname.endsWith('.png')) return { isMedia: true, mimeType: 'image/png', isPdf: false, isImage: true };
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) {
      return { isMedia: true, mimeType: 'image/jpeg', isPdf: false, isImage: true };
    }
    if (pathname.endsWith('.webp')) return { isMedia: true, mimeType: 'image/webp', isPdf: false, isImage: true };
    if (pathname.endsWith('.gif')) return { isMedia: true, mimeType: 'image/gif', isPdf: false, isImage: true };
    if (pathname.endsWith('.bmp')) return { isMedia: true, mimeType: 'image/bmp', isPdf: false, isImage: true };
    if (pathname.endsWith('.svg')) return { isMedia: true, mimeType: 'image/svg+xml', isPdf: false, isImage: true };
    return { isMedia: false, mimeType: null, isPdf: false, isImage: false };
  } catch {
    return { isMedia: false, mimeType: null, isPdf: false, isImage: false };
  }
}

/**
 * Determine whether an HTTP Content-Type header represents a PDF or image resource.
 * @param contentTypeHeader - Raw Content-Type header string.
 * @returns Media type classification.
 */
export function isNonHtmlContentType(contentTypeHeader: unknown): MediaTypeInfo {
  const mimeType = String(contentTypeHeader || '').split(';')[0].trim().toLowerCase();
  if (mimeType === 'application/pdf') {
    return { isMedia: true, mimeType: 'application/pdf', isPdf: true, isImage: false };
  }
  if (mimeType.startsWith('image/')) {
    return { isMedia: true, mimeType, isPdf: false, isImage: true };
  }
  return { isMedia: false, mimeType: null, isPdf: false, isImage: false };
}

function decodeHtmlEntities(value: string): string {
  const entities: Record<string, string> = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'"
  };

  return String(value || '')
    .replace(/&(nbsp|amp|lt|gt|quot);|&#39;/g, (match) => entities[match] || match)
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const numeric = Number(code);
      return Number.isInteger(numeric) ? String.fromCharCode(numeric) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => {
      const numeric = Number.parseInt(code, 16);
      return Number.isInteger(numeric) ? String.fromCharCode(numeric) : '';
    });
}

function normalizeWhitespace(value: string): string {
  return String(value || '')
    .replace(/\r/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

function stripTagsToText(value: string): string {
  return normalizeWhitespace(
    decodeHtmlEntities(
      String(value || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|section|article|main|li|blockquote|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
  );
}

function resolveHref(href: string, baseUrl: string): string {
  try {
    return new URL(String(href || '').trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

/**
 * Select the primary readable HTML fragment from a rendered document.
 * @param html - Raw document HTML.
 * @returns Selected inner HTML string.
 */
export function selectReadableHtml(html: string): string {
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
    if (element && (element.textContent || '').trim().length >= 120) {
      return element.innerHTML;
    }
  }
  const body = doc.querySelector('body');
  return body ? body.innerHTML : html;
}

/**
 * Convert readable HTML into clean Markdown with resolved links and images.
 * @param html - HTML fragment.
 * @param baseUrl - Base page URL for relative link resolution.
 * @returns Markdown string.
 */
export function htmlToMarkdown(html: string, baseUrl: string): string {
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
    replacement: () => ''
  });
  turndownService.addRule('resolve-links', {
    filter: 'a',
    replacement: (content, node) => {
      const href = node.getAttribute('href');
      if (!href) return content;
      const resolvedHref = resolveHref(href, baseUrl);
      return resolvedHref ? `[${content}](${resolvedHref})` : content;
    }
  });
  turndownService.addRule('resolve-images', {
    filter: 'img',
    replacement: (_content, node) => {
      const src = node.getAttribute('src');
      if (!src) return '';
      const alt = node.getAttribute('alt') || 'image';
      const resolvedSrc = resolveHref(src, baseUrl);
      return resolvedSrc ? `![${alt}](${resolvedSrc})` : alt;
    }
  });

  return turndownService
    .turndown(html || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Truncate Markdown content to the configured maximum length.
 * @param markdown - Markdown text.
 * @param maxChars - Character cap.
 * @returns Truncated Markdown and truncation flag.
 */
export function truncateMarkdown(markdown: string, maxChars = MAX_MARKDOWN_CHARS): { markdown: string; truncated: boolean } {
  const text = String(markdown || '').trim();
  if (text.length <= maxChars) {
    return { markdown: text, truncated: false };
  }
  const headLength = Math.max(0, maxChars - TRUNCATION_MARKER.length);
  return {
    markdown: `${text.slice(0, headLength).trimEnd()}${TRUNCATION_MARKER}`,
    truncated: true
  };
}

/**
 * Extract a readable Markdown document from a rendered page snapshot.
 * @param snapshot - Page snapshot from Electron BrowserWindow.
 * @param options - Optional truncation cap and debug logger.
 * @returns Normalized readable document payload.
 */
export function extractReadableDocument(
  snapshot: PageSnapshot,
  options: { maxMarkdownChars?: number; onMetrics?: (msg: string) => void } = {}
): ReadableDocument {
  const html = typeof snapshot?.html === 'string' ? snapshot.html : '';
  const url = typeof snapshot?.url === 'string' ? snapshot.url : '';
  const title = normalizeWhitespace(snapshot?.title || '');
  const description = normalizeWhitespace(snapshot?.description || '');
  const readableHtml = selectReadableHtml(html);
  const markdown = htmlToMarkdown(readableHtml, url);
  options.onMetrics?.(
    `[Web Fetch Debug] HTML conversion metrics:\n  Initial HTML: ${html.length} chars\n  Cleaned HTML: ${readableHtml.length} chars\n  Converted Markdown: ${markdown.length} chars`
  );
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
 * Build the JavaScript snippet executed in the page context to capture DOM snapshot and optional toolbar.
 * @param options - Whether to inject the Shadow DOM manual capture toolbar.
 * @returns Self-contained JavaScript source string.
 */
export function buildPageSnapshotScript(options: { injectToolbar?: boolean } = {}): string {
  const injectToolbar = Boolean(options.injectToolbar);
  return `(() => {
    if (${injectToolbar} && !document.getElementById('action-sight-capture-toolbar-host')) {
      const host = document.createElement('div');
      host.id = 'action-sight-capture-toolbar-host';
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
      toolbar.id = 'action-sight-capture-toolbar';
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
        btn.disabled = true;
        btn.textContent = 'Capturing...';
        window.__actionSightForceCapture = true;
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
      forceCapture: !!window.__actionSightForceCapture
    };
  })();`;
}

const LOGIN_TEXT_MARKERS = new Set([
  'sign in', 'log in', 'login', 'signin', 'sign-in', 'log-in',
  'sign into', 'log into', 'sign-on', 'log-on', 'sign on', 'log on',
  'two-factor', '2fa', 'mfa', 'one-time password', 'otp', 'enter code',
  'password', 'create account'
]);

const CONSENT_TEXT_MARKERS = new Set([
  'accept cookies', 'consent', 'cookie policy', 'privacy settings'
]);

/**
 * Classify extracted page content to decide whether interactive browser escalation is required.
 * @param readable - Extracted title, description, and Markdown.
 * @param rawUrl - Initial requested URL.
 * @param finalUrl - Final navigated URL.
 * @param options - Whether classification runs inside the interactive pass.
 * @returns Page status, optional blockedReason, and content score.
 */
export function classifyPage(
  readable: { title: string; description: string; markdown: string },
  rawUrl: string,
  finalUrl: string,
  options: { isInteractive?: boolean; onWarn?: (message: string) => void } = {}
): PageClassification {
  const title = readable.title || '';
  const description = readable.description || '';
  const markdown = readable.markdown || '';
  const isInteractive = Boolean(options.isInteractive);

  let textMarkers = [
    'captcha', 'verify you are human', 'access denied', 'unusual traffic',
    'sign in', 'log in', 'login', 'signin', 'sign-in', 'log-in',
    'sign into', 'log into', 'sign-on', 'log-on', 'sign on', 'log on',
    'two-factor', '2fa', 'mfa', 'one-time password', 'otp', 'enter code',
    'password', 'create account', 'accept cookies', 'consent',
    'cookie policy', 'privacy settings'
  ];

  let urlMarkers = [
    'login', 'signin', 'signup', 'authorize', 'auth', 'oauth',
    'sso', 'checkpoint', 'captcha', 'challenge'
  ];

  if (isInteractive) {
    textMarkers = textMarkers.filter(
      (marker) => marker !== 'password' && !CONSENT_TEXT_MARKERS.has(marker)
    );
    urlMarkers = urlMarkers.filter((marker) => marker !== 'auth' && marker !== 'oauth' && marker !== 'sso');
  }

  const textToTest = `${title} ${description} ${markdown}`.toLowerCase();
  const urlToTest = `${rawUrl || ''} ${finalUrl || ''}`.toLowerCase();

  const matchedMarker = textMarkers.find((marker) => textToTest.includes(marker)) || null;
  const matchedUrlMarker = matchedMarker ? null : (urlMarkers.find((marker) => urlToTest.includes(marker)) || null);
  const loadingMarkers = ['loading...', 'loading gmail', 'loading inbox', 'wird geladen', 'please wait', 'working...'];
  const matchedLoadingMarker = (!matchedMarker && !matchedUrlMarker)
    ? (loadingMarkers.find((marker) => textToTest.includes(marker)) || null)
    : null;

  let contentScore = Math.min(100, Math.floor(markdown.length / 10));
  if (matchedMarker || matchedUrlMarker) {
    contentScore = Math.max(0, contentScore - 50);
  }

  if (matchedMarker) {
    const blockedReason: PageClassification['blockedReason'] = LOGIN_TEXT_MARKERS.has(matchedMarker)
      ? 'login'
      : CONSENT_TEXT_MARKERS.has(matchedMarker)
        ? 'consent'
        : 'captcha';
    if (!isInteractive) {
      options.onWarn?.(
        `[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: ${blockedReason}) for URL: ${finalUrl || rawUrl}. Trigger word: "${matchedMarker}"`
      );
    }
    return { status: 'interactive_required', blockedReason, contentScore };
  }

  if (matchedUrlMarker) {
    const blockedReason: PageClassification['blockedReason'] =
      matchedUrlMarker === 'captcha' || matchedUrlMarker === 'challenge' ? 'captcha' : 'login';
    if (!isInteractive) {
      options.onWarn?.(
        `[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: ${blockedReason}) for URL: ${finalUrl || rawUrl}. Trigger URL keyword: "${matchedUrlMarker}"`
      );
    }
    return { status: 'interactive_required', blockedReason, contentScore };
  }

  if (matchedLoadingMarker) {
    if (!isInteractive) {
      options.onWarn?.(
        `[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: low_content) for URL: ${finalUrl || rawUrl}. Trigger loading keyword: "${matchedLoadingMarker}"`
      );
    }
    return { status: 'interactive_required', blockedReason: 'low_content', contentScore };
  }

  const minLength = 400;
  if (markdown.length < minLength) {
    if (!isInteractive) {
      options.onWarn?.(
        `[Web Fetch Heuristics] Page classified as interactive_required (blockedReason: low_content) for URL: ${finalUrl || rawUrl}. Content length (${markdown.length}) below threshold (${minLength})`
      );
    }
    return { status: 'interactive_required', blockedReason: 'low_content', contentScore };
  }

  return { status: 'success', blockedReason: null, contentScore };
}

const RE_YOUTUBE = /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/i;
const YOUTUBE_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/85.0.4183.83 Safari/537.36,gzip(gfe)';
const RE_XML_TRANSCRIPT = /<text start="([^"]*)" dur="([^"]*)">([^<]*)<\/text>/g;
const INNERTUBE_API_URL = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const INNERTUBE_CLIENT_VERSION = '20.10.38';
const INNERTUBE_CONTEXT = {
  client: {
    clientName: 'ANDROID',
    clientVersion: INNERTUBE_CLIENT_VERSION
  }
};
const INNERTUBE_USER_AGENT = `com.google.android.youtube/${INNERTUBE_CLIENT_VERSION} (Linux; U; Android 14)`;

/**
 * Retrieve an 11-character YouTube video ID from a video URL or raw ID.
 * @param videoIdOrUrl - YouTube URL or 11-character ID.
 * @returns Normalized 11-character video ID.
 */
export function retrieveYouTubeVideoId(videoIdOrUrl: unknown): string {
  if (typeof videoIdOrUrl !== 'string') {
    throw new Error('Video ID or URL must be a string.');
  }
  const trimmed = videoIdOrUrl.trim();
  if (trimmed.length === 11 && !trimmed.includes('/') && !trimmed.includes('?')) {
    return trimmed;
  }
  const match = trimmed.match(RE_YOUTUBE);
  if (match?.[1]) {
    return match[1];
  }
  throw new Error('Could not retrieve YouTube video ID from input.');
}

/**
 * Decode XML and HTML character entities in transcript text.
 * @param text - Raw XML text.
 * @returns Decoded plain text.
 */
export function decodeTranscriptEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

/**
 * Parse YouTube srv3 or classic XML transcript payloads into normalized segments.
 * @param xml - Raw transcript XML.
 * @param lang - Language code.
 * @returns Array of transcript segments.
 */
export function parseYouTubeTranscriptXml(xml: string, lang: string): TranscriptSegment[] {
  const results: TranscriptSegment[] = [];
  const pRegex = /<p\s+t="(\d+)"\s+d="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
  let match: RegExpExecArray | null = pRegex.exec(xml);
  while (match !== null) {
    const startMs = parseInt(match[1], 10);
    const durMs = parseInt(match[2], 10);
    const inner = match[3];
    let text = '';
    const sRegex = /<s[^>]*>([^<]*)<\/s>/g;
    let sMatch: RegExpExecArray | null = sRegex.exec(inner);
    while (sMatch !== null) {
      text += sMatch[1];
      sMatch = sRegex.exec(inner);
    }
    if (!text) {
      text = inner.replace(/<[^>]+>/g, '');
    }
    text = decodeTranscriptEntities(text).trim();
    if (text) {
      results.push({
        text,
        duration: durMs / 1000,
        offset: startMs / 1000,
        lang
      });
    }
    match = pRegex.exec(xml);
  }
  if (results.length > 0) {
    return results;
  }

  return [...xml.matchAll(RE_XML_TRANSCRIPT)].map((res) => ({
    text: decodeTranscriptEntities(res[3]),
    duration: parseFloat(res[2]),
    offset: parseFloat(res[1]),
    lang
  }));
}

/**
 * Format transcript offset seconds into [MM:SS] or [HH:MM:SS].
 * @param seconds - Offset in seconds.
 * @returns Formatted timestamp string.
 */
export function formatTranscriptTimestamp(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Format YouTube transcript segments into timestamped Markdown.
 * @param videoId - 11-character video ID.
 * @param segments - Transcript segments.
 * @returns Markdown transcript.
 */
export function formatTranscriptAsMarkdown(videoId: string, segments: TranscriptSegment[]): string {
  const header = `## Transcript for YouTube Video (ID: ${videoId})\n\n`;
  const lines = segments.map((seg) => `[${formatTranscriptTimestamp(seg.offset)}] ${seg.text}`);
  return header + lines.join('\n');
}

function parseInlineJson(html: string, globalName: string): Record<string, unknown> | null {
  const startToken = `var ${globalName} = `;
  const startIndex = html.indexOf(startToken);
  if (startIndex === -1) return null;
  const jsonStart = startIndex + startToken.length;
  let depth = 0;
  for (let i = jsonStart; i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(jsonStart, i + 1)) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

interface CaptionTrack {
  languageCode: string;
  baseUrl: string;
}

async function fetchTranscriptFromTracks(
  captionTracks: CaptionTrack[],
  fetchFn: typeof fetch,
  config: { lang?: string }
): Promise<TranscriptSegment[]> {
  if (config.lang && !captionTracks.some((track) => track.languageCode === config.lang)) {
    throw new Error(`Transcript not available in ${config.lang}.`);
  }
  const track = config.lang
    ? captionTracks.find((entry) => entry.languageCode === config.lang)
    : captionTracks[0];
  if (!track?.baseUrl) {
    throw new Error('Invalid transcript URL: missing baseUrl');
  }
  try {
    const parsedUrl = new URL(track.baseUrl);
    if (!parsedUrl.hostname.endsWith('.youtube.com')) {
      throw new Error('Invalid transcript URL domain.');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid transcript URL: ${message}`);
  }

  const response = await fetchFn(track.baseUrl, {
    headers: {
      ...(config.lang ? { 'Accept-Language': config.lang } : {}),
      'User-Agent': YOUTUBE_USER_AGENT
    }
  });
  if (!response.ok) {
    throw new Error('Failed to retrieve caption XML.');
  }
  const xml = await response.text();
  return parseYouTubeTranscriptXml(xml, config.lang || track.languageCode);
}

/**
 * Fetch YouTube transcript segments via InnerTube API with watch-page HTML fallback.
 * @param videoIdOrUrl - YouTube URL or video ID.
 * @param options - Optional language and custom fetch transport.
 * @returns Transcript segments.
 */
export async function fetchYouTubeTranscript(
  videoIdOrUrl: string,
  options: { lang?: string; fetchFn?: typeof fetch } = {}
): Promise<TranscriptSegment[]> {
  const fetchFn = options.fetchFn ?? fetch;
  const videoId = retrieveYouTubeVideoId(videoIdOrUrl);

  try {
    const response = await fetchFn(INNERTUBE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': INNERTUBE_USER_AGENT
      },
      body: JSON.stringify({ context: INNERTUBE_CONTEXT, videoId })
    });
    if (response.ok) {
      const data = (await response.json()) as {
        captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
      };
      const captionTracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (Array.isArray(captionTracks) && captionTracks.length > 0) {
        return await fetchTranscriptFromTracks(captionTracks, fetchFn, options);
      }
    }
  } catch {
    // Fall back to watch page HTML when InnerTube is unavailable
  }

  const pageResponse = await fetchFn(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: {
      ...(options.lang ? { 'Accept-Language': options.lang } : {}),
      'User-Agent': YOUTUBE_USER_AGENT
    }
  });
  if (!pageResponse.ok) {
    throw new Error(`Failed to fetch YouTube page: HTTP ${pageResponse.status}`);
  }
  const html = await pageResponse.text();
  if (html.includes('class="g-recaptcha"')) {
    throw new Error('YouTube requires captcha to access this video.');
  }
  if (!html.includes('"playabilityStatus":')) {
    throw new Error('Video is no longer available.');
  }
  const playerResponse = parseInlineJson(html, 'ytInitialPlayerResponse') as {
    captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
  } | null;
  const captionTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!Array.isArray(captionTracks) || captionTracks.length === 0) {
    throw new Error('Transcripts are disabled or not available for this video.');
  }
  return fetchTranscriptFromTracks(captionTracks, fetchFn, options);
}
