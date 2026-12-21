export type WebSearchProviderId = 'duckduckgo' | 'tavily' | 'brave' | 'exa' | 'searxng';

export type WebSearchMode = 'default' | WebSearchProviderId | 'disabled';

export type WebSearchAuthKind = 'none' | 'api-key' | 'url';

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

export interface WebSearchProviderMeta {
  id: WebSearchProviderId;
  label: string;
  shortDescription: string;
  authKind: WebSearchAuthKind;
  placeholder?: string;
  helpText?: string;
  docsUrl?: string;
}

export interface WebSearchProviderConfigStatus {
  hasKey?: boolean;
  baseUrl?: string | null;
  updatedAt: string | null;
}

export interface WebSearchStatus {
  activeMode: WebSearchMode;
  providers: Record<WebSearchProviderId, WebSearchProviderConfigStatus>;
}

export interface WebSearchSaveConfigInput {
  apiKey?: string;
  baseUrl?: string;
}

export interface WebSearchTestResult {
  ok: boolean;
  providerId: WebSearchProviderId;
  providerLabel: string;
  resultCount: number;
  results: WebSearchResultItem[];
  latencyMs: number;
  error?: string;
}

export const WEB_SEARCH_PROVIDERS: readonly WebSearchProviderMeta[] = [
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    shortDescription: 'Zero-config fallback using DuckDuckGo HTML search (no API key required).',
    authKind: 'none',
    helpText: 'Works out of the box with no API key. May occasionally hit rate limits under heavy use.'
  },
  {
    id: 'tavily',
    label: 'Tavily',
    shortDescription: 'AI-optimized web search API with clean snippets and dates.',
    authKind: 'api-key',
    placeholder: 'tvly-...',
    helpText: 'Get an API key from app.tavily.com. Stored locally using OS credential encryption.',
    docsUrl: 'https://tavily.com'
  },
  {
    id: 'brave',
    label: 'Brave Search',
    shortDescription: 'Independent web index via Brave Search API.',
    authKind: 'api-key',
    placeholder: 'BSA...',
    helpText: 'Get a subscription token from api-dashboard.search.brave.com. Stored locally.',
    docsUrl: 'https://brave.com/search/api/'
  },
  {
    id: 'exa',
    label: 'Exa',
    shortDescription: 'Neural and keyword search API with clean text excerpts.',
    authKind: 'api-key',
    placeholder: 'exa-...',
    helpText: 'Get an API key from dashboard.exa.ai. Stored locally using OS credential encryption.',
    docsUrl: 'https://exa.ai'
  },
  {
    id: 'searxng',
    label: 'SearXNG',
    shortDescription: 'Self-hosted privacy metasearch engine with no API key required.',
    authKind: 'url',
    placeholder: 'http://localhost:8080',
    helpText: 'Enter your instance base URL (e.g. http://localhost:8080). Ensure format=json is enabled in SearXNG settings.yml.',
    docsUrl: 'https://docs.searxng.org'
  }
] as const;

export const WEB_SEARCH_MODE_OPTIONS: ReadonlyArray<{ value: WebSearchMode; label: string }> = [
  { value: 'default', label: 'Default (Native + DuckDuckGo fallback)' },
  { value: 'tavily', label: 'Tavily' },
  { value: 'brave', label: 'Brave Search' },
  { value: 'exa', label: 'Exa' },
  { value: 'searxng', label: 'SearXNG (Self-hosted)' },
  { value: 'duckduckgo', label: 'DuckDuckGo (Always)' },
  { value: 'disabled', label: 'Disabled (Fetch URLs only)' }
] as const;

/**
 * Determine whether a string is a supported WebSearchProviderId.
 * @param value Candidate provider identifier.
 * @returns True if value is a valid WebSearchProviderId.
 */
export function isWebSearchProviderId(value: unknown): value is WebSearchProviderId {
  return (
    value === 'duckduckgo' ||
    value === 'tavily' ||
    value === 'brave' ||
    value === 'exa' ||
    value === 'searxng'
  );
}

/**
 * Determine whether a string is a supported WebSearchMode.
 * @param value Candidate mode value.
 * @returns True if value is a valid WebSearchMode.
 */
export function isWebSearchMode(value: unknown): value is WebSearchMode {
  return value === 'default' || value === 'disabled' || isWebSearchProviderId(value);
}

/**
 * Look up metadata for a web search provider by ID.
 * @param providerId Web search provider identifier.
 * @returns Provider metadata or null if unknown.
 */
export function getWebSearchProviderMeta(providerId: unknown): WebSearchProviderMeta | null {
  if (!isWebSearchProviderId(providerId)) {
    return null;
  }
  return WEB_SEARCH_PROVIDERS.find((provider) => provider.id === providerId) ?? null;
}

/**
 * Create an empty default WebSearchStatus snapshot.
 * @returns Default WebSearchStatus with all providers unconfigured.
 */
export function createEmptyWebSearchStatus(): WebSearchStatus {
  return {
    activeMode: 'default',
    providers: {
      duckduckgo: { updatedAt: null },
      tavily: { hasKey: false, updatedAt: null },
      brave: { hasKey: false, updatedAt: null },
      exa: { hasKey: false, updatedAt: null },
      searxng: { baseUrl: null, updatedAt: null }
    }
  };
}
