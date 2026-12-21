import { tool } from 'ai';
import { z } from 'zod';
import {
  createEmptyWebSearchStatus,
  getWebSearchProviderMeta,
  isWebSearchMode,
  isWebSearchProviderId,
  type WebSearchMode,
  type WebSearchProviderId,
  type WebSearchResultItem,
  type WebSearchSaveConfigInput,
  type WebSearchStatus,
  type WebSearchTestResult
} from '../src/shared/web-search-providers';
import type {
  OpenRouterLogger,
  SecretStorageAdapter,
  SettingsStoreAdapter
} from './openrouter-manager';

export const WEB_SEARCH_SETTINGS_KEY = 'web_search_settings_v1';
export const DEFAULT_WEB_SEARCH_MAX_RESULTS = 5;
export const MAX_WEB_SEARCH_RESULTS = 8;
export const MAX_WEB_SEARCH_SNIPPET_CHARS = 400;
export const DEFAULT_MAX_SEARCH_USES = 3;
export const WEB_SEARCH_TIMEOUT_MS = 12000;

export interface SearchProviderOptions {
  maxResults?: number;
  signal?: AbortSignal;
}

export interface SearchProvider {
  readonly id: WebSearchProviderId;
  readonly label: string;
  search(query: string, options?: SearchProviderOptions): Promise<WebSearchResultItem[]>;
}

export type WebSearchExecutionStrategy =
  | { strategy: 'disabled' }
  | { strategy: 'native' }
  | {
    strategy: 'tool';
    provider: SearchProvider;
    providerId: WebSearchProviderId;
    providerLabel: string;
  };

export interface WebSearchToolResolution {
  strategy: 'native' | 'tool' | 'disabled';
  providerId?: WebSearchProviderId;
  providerLabel?: string;
  tools?: Record<string, unknown>;
}

interface StoredSearchProviderRecord {
  apiKeyEncrypted?: string;
  baseUrl?: string;
  updatedAt: string;
}

interface StoredWebSearchSettings {
  activeMode: WebSearchMode;
  providers: Partial<Record<WebSearchProviderId, StoredSearchProviderRecord>>;
}

export interface WebSearchProviderManagerDeps {
  settingsStore: SettingsStoreAdapter;
  secretStorage: SecretStorageAdapter;
  fetchFn?: typeof fetch;
  logger?: OpenRouterLogger;
  now?: () => Date;
  maxSearchUses?: number;
}

/**
 * Clamp requested result count to a safe integer between 1 and MAX_WEB_SEARCH_RESULTS.
 * @param value Requested result count.
 * @returns Clamped integer result count.
 */
export function clampMaxResults(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return DEFAULT_WEB_SEARCH_MAX_RESULTS;
  }
  return Math.min(MAX_WEB_SEARCH_RESULTS, Math.max(1, Math.floor(num)));
}

/**
 * Collapse whitespace and cap snippet length to protect smaller model context windows.
 * @param raw Raw snippet text.
 * @param maxChars Maximum character limit.
 * @returns Normalized snippet string.
 */
export function truncateSnippet(raw: unknown, maxChars = MAX_WEB_SEARCH_SNIPPET_CHARS): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) {
    return collapsed;
  }
  return `${collapsed.slice(0, Math.max(0, maxChars - 3)).trim()}...`;
}

/**
 * Validate and normalize an HTTP/HTTPS URL for a search result.
 * @param rawUrl Candidate URL string.
 * @returns Normalized http/https URL or null when invalid.
 */
export function normalizeResultUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validate and normalize a SearXNG instance base URL, permitting localhost and LAN hosts.
 * @param rawUrl Raw SearXNG URL entered by the user.
 * @returns Normalized base URL without trailing slash.
 */
export function normalizeSearxngBaseUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('SearXNG instance URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('SearXNG URL must be a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('SearXNG URL must use http:// or https://.');
  }
  const cleanedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanedPath}`;
}

/**
 * Decode common HTML entities and numeric character references.
 * @param input HTML-encoded string.
 * @returns Decoded plain text.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input) {
    return '';
  }
  const named: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' '
  };
  return input
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/gi, (match) => named[match.toLowerCase()] ?? match)
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

/**
 * Strip HTML tags and decode entities into clean text.
 * @param html Fragment of HTML.
 * @returns Plain text content.
 */
function stripHtml(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/**
 * Unwrap DuckDuckGo redirect links (`//duckduckgo.com/l/?uddg=...`) to the destination URL.
 * @param rawHref Anchor href attribute from DuckDuckGo HTML results.
 * @returns Normalized http/https destination URL or null.
 */
export function extractDuckDuckGoTargetUrl(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref).trim();
  if (!decoded) {
    return null;
  }
  const withProtocol = decoded.startsWith('//') ? `https:${decoded}` : decoded;
  try {
    const parsed = new URL(withProtocol, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) {
      return normalizeResultUrl(uddg);
    }
    if (parsed.hostname.endsWith('duckduckgo.com') && parsed.pathname.startsWith('/l/')) {
      return null;
    }
    return normalizeResultUrl(parsed.toString());
  } catch {
    return null;
  }
}

/**
 * Parse DuckDuckGo HTML search response into normalized search result items.
 * @param html Raw HTML returned by `https://html.duckduckgo.com/html/`.
 * @param maxResults Maximum number of items to return.
 * @returns Normalized search result list.
 */
export function parseDuckDuckGoHtml(html: string, maxResults = DEFAULT_WEB_SEARCH_MAX_RESULTS): WebSearchResultItem[] {
  if (typeof html !== 'string' || !html) {
    return [];
  }
  const limit = clampMaxResults(maxResults);
  const results: WebSearchResultItem[] = [];
  const seenUrls = new Set<string>();
  const anchorRegex = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;

  const anchors: Array<{ href: string; title: string; endIndex: number; startIndex: number }> = [];
  let match = anchorRegex.exec(html);
  while (match !== null) {
    anchors.push({
      href: match[1] ?? '',
      title: stripHtml(match[2] ?? ''),
      startIndex: match.index,
      endIndex: anchorRegex.lastIndex
    });
    match = anchorRegex.exec(html);
  }

  for (let i = 0; i < anchors.length && results.length < limit; i += 1) {
    const current = anchors[i];
    const nextStart = i + 1 < anchors.length ? anchors[i + 1].startIndex : html.length;
    const block = html.slice(current.endIndex, nextStart);
    const url = extractDuckDuckGoTargetUrl(current.href);
    if (!url || seenUrls.has(url)) {
      continue;
    }
    const snippetMatch = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i.exec(block);
    const snippet = snippetMatch ? truncateSnippet(stripHtml(snippetMatch[1] ?? '')) : '';
    const title = current.title || url;
    seenUrls.add(url);
    results.push({
      title,
      url,
      snippet
    });
  }

  return results;
}

/**
 * Create a combined AbortSignal with a timeout ceiling.
 * @param outerSignal Optional caller abort signal.
 * @param timeoutMs Timeout duration in milliseconds.
 * @returns Combined signal and cleanup function.
 */
function createTimedSignal(
  outerSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new Error('Search request timed out.')), timeoutMs);
  const onOuterAbort = (): void => {
    controller.abort(outerSignal?.reason);
  };
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timeoutId);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    }
  };
}

/**
 * Normalize an array of raw provider result objects into bounded WebSearchResultItem entries.
 * @param rawItems Raw result entries from a search API.
 * @param maxResults Maximum result count.
 * @param mapper Field mapper for provider-specific keys.
 * @returns Normalized result items.
 */
function normalizeApiResults(
  rawItems: unknown,
  maxResults: number,
  mapper: (entry: Record<string, unknown>) => {
    title?: unknown;
    url?: unknown;
    snippet?: unknown;
    publishedDate?: unknown;
  }
): WebSearchResultItem[] {
  if (!Array.isArray(rawItems)) {
    return [];
  }
  const limit = clampMaxResults(maxResults);
  const normalized: WebSearchResultItem[] = [];
  const seenUrls = new Set<string>();

  for (const rawEntry of rawItems) {
    if (normalized.length >= limit) {
      break;
    }
    if (!rawEntry || typeof rawEntry !== 'object') {
      continue;
    }
    const mapped = mapper(rawEntry as Record<string, unknown>);
    const url = normalizeResultUrl(mapped.url);
    if (!url || seenUrls.has(url)) {
      continue;
    }
    seenUrls.add(url);
    const title = typeof mapped.title === 'string' && mapped.title.trim() ? mapped.title.trim() : url;
    const snippet = truncateSnippet(mapped.snippet);
    const publishedDate = typeof mapped.publishedDate === 'string' && mapped.publishedDate.trim()
      ? mapped.publishedDate.trim()
      : undefined;

    normalized.push({
      title,
      url,
      snippet,
      ...(publishedDate ? { publishedDate } : {})
    });
  }

  return normalized;
}

/**
 * Create the zero-config DuckDuckGo HTML search adapter.
 * @param fetchFn Fetch implementation.
 * @returns SearchProvider backed by DuckDuckGo HTML search.
 */
export function createDuckDuckGoSearchProvider(fetchFn: typeof fetch = fetch): SearchProvider {
  return {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    async search(query: string, options: SearchProviderOptions = {}): Promise<WebSearchResultItem[]> {
      const trimmed = query.trim();
      if (!trimmed) {
        throw new Error('Search query cannot be empty.');
      }
      const maxResults = clampMaxResults(options.maxResults);
      const { signal, cleanup } = createTimedSignal(options.signal, WEB_SEARCH_TIMEOUT_MS);
      try {
        const body = new URLSearchParams({ q: trimmed, kl: 'wt-wt' }).toString();
        const response = await fetchFn('https://html.duckduckgo.com/html/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
          },
          body,
          signal
        });

        if (response.status === 202 || response.status === 429) {
          throw new Error(
            'DuckDuckGo temporarily rate-limited this request. Retry shortly or configure Tavily, Brave, Exa, or SearXNG in Settings -> Web Search.'
          );
        }
        if (!response.ok) {
          throw new Error(`DuckDuckGo search failed with HTTP ${response.status}.`);
        }

        const html = await response.text();
        const lowerHtml = html.toLowerCase();
        if (
          lowerHtml.includes('anomaly-modal') ||
          lowerHtml.includes('challenge-form') ||
          lowerHtml.includes('bots use duckduckgo')
        ) {
          throw new Error(
            'DuckDuckGo presented an anti-bot challenge. Retry later or configure Tavily, Brave, Exa, or SearXNG in Settings -> Web Search.'
          );
        }

        return parseDuckDuckGoHtml(html, maxResults);
      } finally {
        cleanup();
      }
    }
  };
}

/**
 * Create the Tavily Search API adapter.
 * @param apiKey Tavily API key.
 * @param fetchFn Fetch implementation.
 * @returns SearchProvider backed by Tavily.
 */
export function createTavilySearchProvider(apiKey: string, fetchFn: typeof fetch = fetch): SearchProvider {
  return {
    id: 'tavily',
    label: 'Tavily',
    async search(query: string, options: SearchProviderOptions = {}): Promise<WebSearchResultItem[]> {
      const trimmed = query.trim();
      if (!trimmed) {
        throw new Error('Search query cannot be empty.');
      }
      const maxResults = clampMaxResults(options.maxResults);
      const { signal, cleanup } = createTimedSignal(options.signal, WEB_SEARCH_TIMEOUT_MS);
      try {
        const response = await fetchFn('https://api.tavily.com/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify({
            api_key: apiKey,
            query: trimmed,
            max_results: maxResults,
            search_depth: 'basic'
          }),
          signal
        });

        if (!response.ok) {
          throw new Error(`Tavily search failed with HTTP ${response.status}.`);
        }

        const payload = (await response.json()) as { results?: unknown };
        return normalizeApiResults(payload?.results, maxResults, (entry) => ({
          title: entry.title,
          url: entry.url,
          snippet: entry.content ?? entry.snippet,
          publishedDate: entry.published_date
        }));
      } finally {
        cleanup();
      }
    }
  };
}

/**
 * Create the Brave Search API adapter.
 * @param apiKey Brave Search subscription token.
 * @param fetchFn Fetch implementation.
 * @returns SearchProvider backed by Brave Search.
 */
export function createBraveSearchProvider(apiKey: string, fetchFn: typeof fetch = fetch): SearchProvider {
  return {
    id: 'brave',
    label: 'Brave Search',
    async search(query: string, options: SearchProviderOptions = {}): Promise<WebSearchResultItem[]> {
      const trimmed = query.trim();
      if (!trimmed) {
        throw new Error('Search query cannot be empty.');
      }
      const maxResults = clampMaxResults(options.maxResults);
      const { signal, cleanup } = createTimedSignal(options.signal, WEB_SEARCH_TIMEOUT_MS);
      try {
        const url = new URL('https://api.search.brave.com/res/v1/web/search');
        url.searchParams.set('q', trimmed);
        url.searchParams.set('count', String(maxResults));

        const response = await fetchFn(url.toString(), {
          method: 'GET',
          headers: {
            'Accept': 'application/json',
            'X-Subscription-Token': apiKey
          },
          signal
        });

        if (!response.ok) {
          throw new Error(`Brave Search failed with HTTP ${response.status}.`);
        }

        const payload = (await response.json()) as { web?: { results?: unknown } };
        return normalizeApiResults(payload?.web?.results, maxResults, (entry) => ({
          title: entry.title,
          url: entry.url,
          snippet: entry.description ?? entry.snippet,
          publishedDate: entry.page_age ?? entry.age
        }));
      } finally {
        cleanup();
      }
    }
  };
}

/**
 * Create the Exa Search API adapter.
 * @param apiKey Exa API key.
 * @param fetchFn Fetch implementation.
 * @returns SearchProvider backed by Exa.
 */
export function createExaSearchProvider(apiKey: string, fetchFn: typeof fetch = fetch): SearchProvider {
  return {
    id: 'exa',
    label: 'Exa',
    async search(query: string, options: SearchProviderOptions = {}): Promise<WebSearchResultItem[]> {
      const trimmed = query.trim();
      if (!trimmed) {
        throw new Error('Search query cannot be empty.');
      }
      const maxResults = clampMaxResults(options.maxResults);
      const { signal, cleanup } = createTimedSignal(options.signal, WEB_SEARCH_TIMEOUT_MS);
      try {
        const response = await fetchFn('https://api.exa.ai/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'x-api-key': apiKey
          },
          body: JSON.stringify({
            query: trimmed,
            numResults: maxResults,
            contents: {
              text: { maxCharacters: MAX_WEB_SEARCH_SNIPPET_CHARS }
            }
          }),
          signal
        });

        if (!response.ok) {
          throw new Error(`Exa search failed with HTTP ${response.status}.`);
        }

        const payload = (await response.json()) as { results?: unknown };
        return normalizeApiResults(payload?.results, maxResults, (entry) => {
          const highlights = Array.isArray(entry.highlights) ? entry.highlights[0] : undefined;
          return {
            title: entry.title,
            url: entry.url,
            snippet: entry.text ?? highlights ?? entry.snippet,
            publishedDate: entry.publishedDate
          };
        });
      } finally {
        cleanup();
      }
    }
  };
}

/**
 * Create the SearXNG JSON search adapter.
 * @param baseUrl Base URL of the SearXNG instance.
 * @param fetchFn Fetch implementation.
 * @returns SearchProvider backed by SearXNG.
 */
export function createSearxngSearchProvider(baseUrl: string, fetchFn: typeof fetch = fetch): SearchProvider {
  const normalizedBaseUrl = normalizeSearxngBaseUrl(baseUrl);
  return {
    id: 'searxng',
    label: 'SearXNG',
    async search(query: string, options: SearchProviderOptions = {}): Promise<WebSearchResultItem[]> {
      const trimmed = query.trim();
      if (!trimmed) {
        throw new Error('Search query cannot be empty.');
      }
      const maxResults = clampMaxResults(options.maxResults);
      const { signal, cleanup } = createTimedSignal(options.signal, WEB_SEARCH_TIMEOUT_MS);
      try {
        const url = new URL(`${normalizedBaseUrl}/search`);
        url.searchParams.set('q', trimmed);
        url.searchParams.set('format', 'json');

        const response = await fetchFn(url.toString(), {
          method: 'GET',
          headers: {
            'Accept': 'application/json'
          },
          signal
        });

        if (response.status === 403) {
          throw new Error('SearXNG rejected JSON output (HTTP 403). Enable format=json in SearXNG settings.yml.');
        }
        if (!response.ok) {
          throw new Error(`SearXNG search failed with HTTP ${response.status}.`);
        }

        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        if (contentType && !contentType.includes('json')) {
          throw new Error('SearXNG did not return JSON. Ensure format=json is enabled in SearXNG settings.yml.');
        }

        const payload = (await response.json()) as { results?: unknown };
        return normalizeApiResults(payload?.results, maxResults, (entry) => ({
          title: entry.title,
          url: entry.url,
          snippet: entry.content ?? entry.snippet,
          publishedDate: entry.publishedDate
        }));
      } finally {
        cleanup();
      }
    }
  };
}

/**
 * Deep main-process manager for pluggable web search providers, encrypted local credentials,
 * strategy resolution, test queries, and AI SDK `web_search` tool generation.
 */
export class WebSearchProviderManager {
  private readonly settingsStore: SettingsStoreAdapter;
  private readonly secretStorage: SecretStorageAdapter;
  private readonly fetchFn: typeof fetch;
  private readonly logger: OpenRouterLogger;
  private readonly now: () => Date;
  private readonly maxSearchUses: number;

  /**
   * Construct a WebSearchProviderManager with injected storage, safeStorage, and fetch adapters.
   * @param deps Manager dependencies.
   */
  constructor(deps: WebSearchProviderManagerDeps) {
    this.settingsStore = deps.settingsStore;
    this.secretStorage = deps.secretStorage;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.logger = deps.logger ?? console;
    this.now = deps.now ?? (() => new Date());
    this.maxSearchUses = deps.maxSearchUses ?? DEFAULT_MAX_SEARCH_USES;
  }

  /**
   * Read persisted web search settings from local SQLite storage.
   * @returns Parsed StoredWebSearchSettings object.
   */
  private readStoredSettings(): StoredWebSearchSettings {
    const raw = this.settingsStore.getSetting(WEB_SEARCH_SETTINGS_KEY);
    if (!raw || typeof raw !== 'string') {
      return { activeMode: 'default', providers: {} };
    }
    try {
      const parsed = JSON.parse(raw) as { activeMode?: unknown; providers?: Record<string, unknown> } | null;
      if (!parsed || typeof parsed !== 'object') {
        return { activeMode: 'default', providers: {} };
      }
      const activeMode: WebSearchMode = isWebSearchMode(parsed.activeMode) ? parsed.activeMode : 'default';
      const providers: StoredWebSearchSettings['providers'] = {};
      const rawProviders = parsed.providers && typeof parsed.providers === 'object' ? parsed.providers : {};
      for (const id of ['duckduckgo', 'tavily', 'brave', 'exa', 'searxng'] as const) {
        const entry = rawProviders[id] as Record<string, unknown> | undefined;
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        providers[id] = {
          ...(typeof entry.apiKeyEncrypted === 'string' && entry.apiKeyEncrypted.length > 0
            ? { apiKeyEncrypted: entry.apiKeyEncrypted }
            : {}),
          ...(typeof entry.baseUrl === 'string' && entry.baseUrl.length > 0
            ? { baseUrl: entry.baseUrl }
            : {}),
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : this.now().toISOString()
        };
      }
      return { activeMode, providers };
    } catch (error) {
      this.logger.warn('[WebSearch] Failed to parse stored settings:', error);
      return { activeMode: 'default', providers: {} };
    }
  }

  /**
   * Persist web search settings into local SQLite storage.
   * @param settings Settings structure to serialize.
   */
  private writeStoredSettings(settings: StoredWebSearchSettings): void {
    this.settingsStore.setSetting(WEB_SEARCH_SETTINGS_KEY, JSON.stringify(settings));
  }

  /**
   * Encrypt a plaintext API key using Electron safeStorage.
   * @param apiKey Plaintext API key.
   * @returns Base64-encoded ciphertext.
   */
  private encryptApiKey(apiKey: string): string {
    if (!this.secretStorage.isEncryptionAvailable()) {
      throw new Error('Secure OS credential storage is unavailable on this device.');
    }
    return this.secretStorage.encryptString(apiKey).toString('base64');
  }

  /**
   * Decrypt a stored base64-encoded API key using Electron safeStorage.
   * @param encrypted Base64-encoded ciphertext.
   * @returns Decrypted plaintext API key or null.
   */
  private decryptApiKey(encrypted: string | null | undefined): string | null {
    if (!encrypted || !this.secretStorage.isEncryptionAvailable()) {
      return null;
    }
    try {
      const decrypted = this.secretStorage.decryptString(Buffer.from(encrypted, 'base64'));
      return decrypted && decrypted.trim().length > 0 ? decrypted.trim() : null;
    } catch (error) {
      this.logger.warn('[WebSearch] Failed to decrypt stored API key:', error);
      return null;
    }
  }

  /**
   * Return sanitized web search configuration safe for renderer consumption.
   * @returns Sanitized WebSearchStatus snapshot.
   */
  getStatus(): WebSearchStatus {
    const stored = this.readStoredSettings();
    const status = createEmptyWebSearchStatus();
    status.activeMode = stored.activeMode;

    for (const id of ['tavily', 'brave', 'exa'] as const) {
      const record = stored.providers[id];
      status.providers[id] = {
        hasKey: Boolean(record?.apiKeyEncrypted),
        updatedAt: record?.updatedAt ?? null
      };
    }

    const searxngRecord = stored.providers.searxng;
    status.providers.searxng = {
      baseUrl: searxngRecord?.baseUrl ?? null,
      updatedAt: searxngRecord?.updatedAt ?? null
    };

    return status;
  }

  /**
   * Update the active web search mode without deleting saved credentials or URLs.
   * @param mode Target WebSearchMode.
   * @returns Updated WebSearchStatus snapshot.
   */
  setActiveMode(mode: unknown): WebSearchStatus {
    if (!isWebSearchMode(mode)) {
      throw new Error(`Unsupported web search mode: "${String(mode)}".`);
    }
    const stored = this.readStoredSettings();
    stored.activeMode = mode;
    this.writeStoredSettings(stored);
    return this.getStatus();
  }

  /**
   * Save credentials or base URL for a specific search provider.
   * @param providerId Target WebSearchProviderId.
   * @param config Credentials or URL input.
   * @returns Updated WebSearchStatus snapshot.
   */
  saveProviderConfig(providerId: unknown, config: WebSearchSaveConfigInput): WebSearchStatus {
    if (!isWebSearchProviderId(providerId)) {
      throw new Error(`Unsupported web search provider: "${String(providerId)}".`);
    }
    const meta = getWebSearchProviderMeta(providerId);
    const stored = this.readStoredSettings();
    const updatedAt = this.now().toISOString();

    if (meta?.authKind === 'api-key') {
      const trimmedKey = typeof config?.apiKey === 'string' ? config.apiKey.trim() : '';
      if (!trimmedKey) {
        throw new Error(`${meta.label} API key is required.`);
      }
      stored.providers[providerId] = {
        apiKeyEncrypted: this.encryptApiKey(trimmedKey),
        updatedAt
      };
    } else if (meta?.authKind === 'url') {
      const normalizedUrl = normalizeSearxngBaseUrl(config?.baseUrl);
      stored.providers[providerId] = {
        baseUrl: normalizedUrl,
        updatedAt
      };
    }

    this.writeStoredSettings(stored);
    return this.getStatus();
  }

  /**
   * Remove saved credentials or base URL for a specific search provider.
   * @param providerId Target WebSearchProviderId.
   * @returns Updated WebSearchStatus snapshot.
   */
  clearProviderConfig(providerId: unknown): WebSearchStatus {
    if (!isWebSearchProviderId(providerId)) {
      throw new Error(`Unsupported web search provider: "${String(providerId)}".`);
    }
    const stored = this.readStoredSettings();
    delete stored.providers[providerId];
    if (stored.activeMode === providerId) {
      stored.activeMode = 'default';
    }
    this.writeStoredSettings(stored);
    return this.getStatus();
  }

  /**
   * Instantiate a concrete SearchProvider from stored or override configuration.
   * @param providerId Target WebSearchProviderId.
   * @param overrideConfig Optional unsaved credentials or URL for testing.
   * @returns SearchProvider instance or null when required config is missing.
   */
  private buildProvider(
    providerId: WebSearchProviderId,
    overrideConfig?: WebSearchSaveConfigInput
  ): SearchProvider | null {
    if (providerId === 'duckduckgo') {
      return createDuckDuckGoSearchProvider(this.fetchFn);
    }

    const stored = this.readStoredSettings();
    const record = stored.providers[providerId];

    if (providerId === 'searxng') {
      const rawUrl = typeof overrideConfig?.baseUrl === 'string' && overrideConfig.baseUrl.trim()
        ? overrideConfig.baseUrl
        : record?.baseUrl;
      if (!rawUrl) {
        return null;
      }
      return createSearxngSearchProvider(rawUrl, this.fetchFn);
    }

    const rawKey = typeof overrideConfig?.apiKey === 'string' && overrideConfig.apiKey.trim()
      ? overrideConfig.apiKey.trim()
      : this.decryptApiKey(record?.apiKeyEncrypted);
    if (!rawKey) {
      return null;
    }

    if (providerId === 'tavily') {
      return createTavilySearchProvider(rawKey, this.fetchFn);
    }
    if (providerId === 'brave') {
      return createBraveSearchProvider(rawKey, this.fetchFn);
    }
    return createExaSearchProvider(rawKey, this.fetchFn);
  }

  /**
   * Resolve how web search should execute for a request given whether the active model supplies native search.
   * @param hasNativeWebSearch True when the active LLM adapter supports native web search.
   * @returns Execution strategy (`native`, `tool`, or `disabled`).
   */
  resolveExecutionStrategy(hasNativeWebSearch: boolean): WebSearchExecutionStrategy {
    const stored = this.readStoredSettings();
    if (stored.activeMode === 'disabled') {
      return { strategy: 'disabled' };
    }

    if (stored.activeMode !== 'default') {
      const configured = this.buildProvider(stored.activeMode);
      if (configured) {
        return {
          strategy: 'tool',
          provider: configured,
          providerId: configured.id,
          providerLabel: configured.label
        };
      }
    }

    if (hasNativeWebSearch) {
      return { strategy: 'native' };
    }

    const fallback = createDuckDuckGoSearchProvider(this.fetchFn);
    return {
      strategy: 'tool',
      provider: fallback,
      providerId: fallback.id,
      providerLabel: fallback.label
    };
  }

  /**
   * Build the Vercel AI SDK `web_search` tool for a resolved SearchProvider.
   * @param provider Concrete SearchProvider instance.
   * @returns Tool map containing `web_search`.
   */
  createWebSearchTool(provider: SearchProvider): Record<string, unknown> {
    let searchUses = 0;
    const maxUses = this.maxSearchUses;

    return {
      web_search: tool({
        description: `Search the live web using ${provider.label} for current information, facts, news, or URLs. Returns up to ${MAX_WEB_SEARCH_RESULTS} results with title, url, snippet, and optional publishedDate. Use fetch_web_page on promising URLs when you need full page content.`,
        inputSchema: z.object({
          query: z.string().min(1).max(300).describe('Concise web search query'),
          maxResults: z
            .number()
            .int()
            .min(1)
            .max(MAX_WEB_SEARCH_RESULTS)
            .optional()
            .describe(`Maximum number of results to return (1 to ${MAX_WEB_SEARCH_RESULTS}, default ${DEFAULT_WEB_SEARCH_MAX_RESULTS})`)
        }),
        execute: async ({ query, maxResults }) => {
          if (searchUses >= maxUses) {
            return {
              ok: false,
              provider: provider.label,
              query,
              results: [],
              error: `Maximum web search limit (${maxUses} searches per turn) reached. Answer using the information already gathered.`
            };
          }
          searchUses += 1;
          try {
            const results = await provider.search(query, {
              maxResults: clampMaxResults(maxResults)
            });
            return {
              ok: true,
              provider: provider.label,
              query,
              results
            };
          } catch (error) {
            return {
              ok: false,
              provider: provider.label,
              query,
              results: [],
              error: error instanceof Error ? error.message : String(error)
            };
          }
        }
      })
    };
  }

  /**
   * Resolve search strategy and build request-scoped `web_search` tools for AiExecutionEngine.
   * @param context Active LLM provider capability context.
   * @returns Resolved search strategy and optional tool map.
   */
  resolveToolsForRequest(context: { hasNativeWebSearch: boolean }): WebSearchToolResolution {
    const resolved = this.resolveExecutionStrategy(context.hasNativeWebSearch);
    if (resolved.strategy !== 'tool') {
      return { strategy: resolved.strategy };
    }
    return {
      strategy: 'tool',
      providerId: resolved.providerId,
      providerLabel: resolved.providerLabel,
      tools: this.createWebSearchTool(resolved.provider)
    };
  }

  /**
   * Run a live test search against a provider using saved or unsaved credentials/URL.
   * @param providerId Target WebSearchProviderId.
   * @param overrideConfig Optional unsaved credentials or URL.
   * @param query Test query string.
   * @returns Structured test result with latency and sample results.
   */
  async testSearch(
    providerId: unknown,
    overrideConfig?: WebSearchSaveConfigInput,
    query = 'ActionSight desktop assistant'
  ): Promise<WebSearchTestResult> {
    if (!isWebSearchProviderId(providerId)) {
      return {
        ok: false,
        providerId: 'duckduckgo',
        providerLabel: String(providerId),
        resultCount: 0,
        results: [],
        latencyMs: 0,
        error: `Unsupported web search provider: "${String(providerId)}".`
      };
    }

    const meta = getWebSearchProviderMeta(providerId);
    const label = meta?.label ?? providerId;
    const startMs = Date.now();

    try {
      const provider = this.buildProvider(providerId, overrideConfig);
      if (!provider) {
        const missingMsg = meta?.authKind === 'url'
          ? `Enter a ${label} base URL first.`
          : `Enter a ${label} API key first.`;
        return {
          ok: false,
          providerId,
          providerLabel: label,
          resultCount: 0,
          results: [],
          latencyMs: Date.now() - startMs,
          error: missingMsg
        };
      }

      const results = await provider.search(query, { maxResults: DEFAULT_WEB_SEARCH_MAX_RESULTS });
      return {
        ok: true,
        providerId,
        providerLabel: label,
        resultCount: results.length,
        results,
        latencyMs: Date.now() - startMs
      };
    } catch (error) {
      return {
        ok: false,
        providerId,
        providerLabel: label,
        resultCount: 0,
        results: [],
        latencyMs: Date.now() - startMs,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }
}

/**
 * Factory helper to create a WebSearchProviderManager instance.
 * @param deps Manager dependencies.
 * @returns Configured WebSearchProviderManager.
 */
export function createWebSearchProviderManager(deps: WebSearchProviderManagerDeps): WebSearchProviderManager {
  return new WebSearchProviderManager(deps);
}
