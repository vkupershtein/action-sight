import {
  DIRECT_BYOK_PROVIDERS,
  filterChatModelsForProvider,
  getDirectByokProviderMeta,
  isDirectByokProviderId,
  type DirectByokModelEntry,
  type DirectByokProviderId,
  type RawDiscoveredModelInput
} from '../src/shared/direct-byok-providers';
import type {
  OpenRouterLogger,
  SecretStorageAdapter,
  SettingsStoreAdapter
} from './openrouter-manager';

export const DIRECT_BYOK_KEYS_SETTING_KEY = 'direct_byok_keys_v1';
export const DIRECT_BYOK_MODEL_CACHE_SETTING_KEY = 'direct_byok_model_cache_v1';
export const DEFAULT_DIRECT_BYOK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const DEFAULT_DISCOVERY_TIMEOUT_MS = 8000;

interface StoredDirectByokRecord {
  apiKeyEncrypted: string;
  updatedAt: string;
}

type StoredDirectByokMap = Partial<Record<DirectByokProviderId, StoredDirectByokRecord>>;

interface StoredDirectByokModelCacheEntry {
  models: DirectByokModelEntry[];
  updatedAt: number;
}

type StoredDirectByokModelCacheMap = Partial<Record<DirectByokProviderId, StoredDirectByokModelCacheEntry>>;

export interface DirectByokProviderStatus {
  hasKey: boolean;
  updatedAt: string | null;
}

export type DirectByokStatusMap = Record<DirectByokProviderId, DirectByokProviderStatus>;

export interface DirectByokTestResult {
  ok: boolean;
  modelCount: number;
  models: DirectByokModelEntry[];
  latencyMs: number;
  error?: string;
}

export interface DirectByokProviderModelsResult {
  providerId: DirectByokProviderId;
  providerLabel: string;
  models: DirectByokModelEntry[];
  discoveryError?: string;
}

export interface DirectByokManagerDeps {
  settingsStore: SettingsStoreAdapter;
  secretStorage: SecretStorageAdapter;
  fetchFn?: typeof fetch;
  logger?: OpenRouterLogger;
  now?: () => Date;
}

/**
 * Build the HTTP URL and headers required to query a provider's /models endpoint.
 * @param providerId Direct BYOK provider identifier.
 * @param apiKey Plaintext API key.
 * @returns Request URL and headers.
 */
function buildModelsEndpointRequest(
  providerId: DirectByokProviderId,
  apiKey: string
): { url: string; headers: Record<string, string> } {
  if (providerId === 'openai') {
    return {
      url: 'https://api.openai.com/v1/models',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`
      }
    };
  }
  if (providerId === 'anthropic') {
    return {
      url: 'https://api.anthropic.com/v1/models',
      headers: {
        Accept: 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      }
    };
  }
  return {
    url: 'https://generativelanguage.googleapis.com/v1beta/models',
    headers: {
      Accept: 'application/json',
      'x-goog-api-key': apiKey
    }
  };
}

/**
 * Extract raw model entries from provider-specific /models JSON payloads.
 * @param providerId Direct BYOK provider identifier.
 * @param payload Parsed JSON response body.
 * @returns Normalized raw model inputs for filtering.
 */
function parseProviderModelsPayload(
  providerId: DirectByokProviderId,
  payload: unknown
): RawDiscoveredModelInput[] {
  if (providerId === 'google') {
    const models = (payload as { models?: unknown } | null)?.models;
    if (!Array.isArray(models)) {
      return [];
    }
    return models
      .map((entry) => {
        const record = entry as {
          name?: unknown;
          displayName?: unknown;
          supportedGenerationMethods?: unknown;
        } | null;
        const id = typeof record?.name === 'string' ? record.name.trim() : '';
        if (!id) {
          return null;
        }
        const name = typeof record?.displayName === 'string' ? record.displayName.trim() : undefined;
        const supportedGenerationMethods = Array.isArray(record?.supportedGenerationMethods)
          ? record.supportedGenerationMethods.filter((item): item is string => typeof item === 'string')
          : undefined;
        return { id, name, supportedGenerationMethods } as RawDiscoveredModelInput;
      })
      .filter((item): item is RawDiscoveredModelInput => item !== null);
  }

  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    return [];
  }

  return data
    .map((entry) => {
      const record = entry as { id?: unknown; display_name?: unknown; name?: unknown } | null;
      const id = typeof record?.id === 'string' ? record.id.trim() : '';
      if (!id) {
        return null;
      }
      const nameCandidate = typeof record?.display_name === 'string'
        ? record.display_name.trim()
        : (typeof record?.name === 'string' ? record.name.trim() : undefined);
      return { id, name: nameCandidate } as RawDiscoveredModelInput;
    })
    .filter((item): item is RawDiscoveredModelInput => item !== null);
}

/**
 * Deep main-process manager for direct OpenAI, Anthropic, and Google Gemini BYOK API keys,
 * safeStorage encryption, connection validation, and /models discovery with curated fallback.
 */
export class DirectByokManager {
  private readonly settingsStore: SettingsStoreAdapter;
  private readonly secretStorage: SecretStorageAdapter;
  private readonly fetchFn: typeof fetch;
  private readonly logger: OpenRouterLogger;
  private readonly now: () => Date;

  /**
   * Construct a DirectByokManager with injected storage, encryption, and fetch adapters.
   * @param deps Manager dependencies.
   */
  constructor(deps: DirectByokManagerDeps) {
    this.settingsStore = deps.settingsStore;
    this.secretStorage = deps.secretStorage;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.logger = deps.logger ?? console;
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Read the stored encrypted key map from local SQLite settings.
   * @returns Stored key map keyed by DirectByokProviderId.
   */
  private readStoredMap(): StoredDirectByokMap {
    const raw = this.settingsStore.getSetting(DIRECT_BYOK_KEYS_SETTING_KEY);
    if (!raw || typeof raw !== 'string') {
      return {};
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') {
        return {};
      }
      const result: StoredDirectByokMap = {};
      for (const provider of DIRECT_BYOK_PROVIDERS) {
        const entry = parsed[provider.id] as { apiKeyEncrypted?: unknown; updatedAt?: unknown } | undefined;
        if (entry && typeof entry.apiKeyEncrypted === 'string' && entry.apiKeyEncrypted.length > 0) {
          result[provider.id] = {
            apiKeyEncrypted: entry.apiKeyEncrypted,
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : this.now().toISOString()
          };
        }
      }
      return result;
    } catch (error) {
      this.logger.warn('[DirectByok] Failed to parse stored keys:', error);
      return {};
    }
  }

  /**
   * Persist the encrypted key map into local SQLite settings.
   * @param map Stored key map to save.
   */
  private writeStoredMap(map: StoredDirectByokMap): void {
    this.settingsStore.setSetting(DIRECT_BYOK_KEYS_SETTING_KEY, JSON.stringify(map));
  }

  /**
   * Read the persisted per-provider model cache from local SQLite settings.
   * @returns Stored model cache map keyed by DirectByokProviderId.
   */
  private readModelCache(): StoredDirectByokModelCacheMap {
    const raw = this.settingsStore.getSetting(DIRECT_BYOK_MODEL_CACHE_SETTING_KEY);
    if (!raw || typeof raw !== 'string') {
      return {};
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') {
        return {};
      }
      const result: StoredDirectByokModelCacheMap = {};
      for (const provider of DIRECT_BYOK_PROVIDERS) {
        const entry = parsed[provider.id] as { models?: unknown; updatedAt?: unknown } | undefined;
        if (
          entry
          && Array.isArray(entry.models)
          && entry.models.length > 0
          && typeof entry.updatedAt === 'number'
          && Number.isFinite(entry.updatedAt)
          && entry.updatedAt > 0
        ) {
          result[provider.id] = {
            models: entry.models as DirectByokModelEntry[],
            updatedAt: entry.updatedAt
          };
        }
      }
      return result;
    } catch (error) {
      this.logger.warn('[DirectByok] Failed to parse model cache:', error);
      return {};
    }
  }

  /**
   * Persist the per-provider model cache into local SQLite settings.
   * @param cache Model cache map to save.
   */
  private writeModelCache(cache: StoredDirectByokModelCacheMap): void {
    this.settingsStore.setSetting(DIRECT_BYOK_MODEL_CACHE_SETTING_KEY, JSON.stringify(cache));
  }

  /**
   * Remove cached discovered models for a specific provider.
   * @param providerId Direct BYOK provider identifier.
   */
  private clearProviderModelCache(providerId: DirectByokProviderId): void {
    const cache = this.readModelCache();
    if (cache[providerId]) {
      delete cache[providerId];
      this.writeModelCache(cache);
    }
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
   * @returns Decrypted plaintext key or null when unavailable.
   */
  private decryptApiKey(encrypted: string | null | undefined): string | null {
    if (!encrypted || !this.secretStorage.isEncryptionAvailable()) {
      return null;
    }
    try {
      const decrypted = this.secretStorage.decryptString(Buffer.from(encrypted, 'base64'));
      return decrypted && decrypted.trim().length > 0 ? decrypted.trim() : null;
    } catch (error) {
      this.logger.warn('[DirectByok] Failed to decrypt stored API key:', error);
      return null;
    }
  }

  /**
   * Validate a provider identifier or throw an explicit error.
   * @param providerId Candidate provider identifier.
   * @returns Validated DirectByokProviderId.
   */
  private assertProviderId(providerId: unknown): DirectByokProviderId {
    if (!isDirectByokProviderId(providerId)) {
      throw new Error(`Unsupported direct BYOK provider: "${String(providerId)}".`);
    }
    return providerId;
  }

  /**
   * Return sanitized per-provider connection status safe for renderer consumption.
   * @returns Status map for openai, anthropic, and google.
   */
  getStatus(): DirectByokStatusMap {
    const map = this.readStoredMap();
    return {
      openai: {
        hasKey: Boolean(map.openai?.apiKeyEncrypted),
        updatedAt: map.openai?.updatedAt ?? null
      },
      anthropic: {
        hasKey: Boolean(map.anthropic?.apiKeyEncrypted),
        updatedAt: map.anthropic?.updatedAt ?? null
      },
      google: {
        hasKey: Boolean(map.google?.apiKeyEncrypted),
        updatedAt: map.google?.updatedAt ?? null
      }
    };
  }

  /**
   * Determine whether a direct BYOK provider has a saved API key.
   * @param providerId Direct BYOK provider identifier.
   * @returns True if an encrypted key is stored.
   */
  hasKey(providerId: DirectByokProviderId): boolean {
    const validated = this.assertProviderId(providerId);
    const map = this.readStoredMap();
    return Boolean(map[validated]?.apiKeyEncrypted);
  }

  /**
   * Retrieve the decrypted API key for a direct BYOK provider (main-process only).
   * @param providerId Direct BYOK provider identifier.
   * @returns Decrypted plaintext API key or null.
   */
  getApiKey(providerId: DirectByokProviderId): string | null {
    const validated = this.assertProviderId(providerId);
    const map = this.readStoredMap();
    return this.decryptApiKey(map[validated]?.apiKeyEncrypted);
  }

  /**
   * Encrypt and save an API key for a direct BYOK provider.
   * @param providerId Direct BYOK provider identifier.
   * @param apiKey Plaintext API key.
   * @returns Updated sanitized status map.
   */
  saveApiKey(providerId: DirectByokProviderId, apiKey: string): DirectByokStatusMap {
    const validated = this.assertProviderId(providerId);
    const trimmed = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (!trimmed) {
      throw new Error('API key is required.');
    }
    const map = this.readStoredMap();
    map[validated] = {
      apiKeyEncrypted: this.encryptApiKey(trimmed),
      updatedAt: this.now().toISOString()
    };
    this.writeStoredMap(map);
    this.clearProviderModelCache(validated);
    return this.getStatus();
  }

  /**
   * Remove the stored API key for a direct BYOK provider.
   * @param providerId Direct BYOK provider identifier.
   * @returns Updated sanitized status map.
   */
  clearApiKey(providerId: DirectByokProviderId): DirectByokStatusMap {
    const validated = this.assertProviderId(providerId);
    const map = this.readStoredMap();
    if (map[validated]) {
      delete map[validated];
      this.writeStoredMap(map);
    }
    this.clearProviderModelCache(validated);
    return this.getStatus();
  }

  /**
   * Fetch and filter chat/reasoning models from a provider's /models endpoint.
   * @param providerId Direct BYOK provider identifier.
   * @param apiKey Plaintext API key.
   * @param timeoutMs Request timeout in milliseconds.
   * @returns Filtered discovered model entries.
   */
  private async fetchProviderModels(
    providerId: DirectByokProviderId,
    apiKey: string,
    timeoutMs: number = DEFAULT_DISCOVERY_TIMEOUT_MS
  ): Promise<DirectByokModelEntry[]> {
    const { url, headers } = buildModelsEndpointRequest(providerId, apiKey);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers,
        signal: controller.signal
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        const detail = bodyText.trim() ? `: ${bodyText.trim().slice(0, 180)}` : '';
        throw new Error(`Provider returned HTTP ${response.status}${detail}`);
      }

      const json = await response.json();
      const rawModels = parseProviderModelsPayload(providerId, json);
      return filterChatModelsForProvider(providerId, rawModels);
    } catch (error) {
      const err = error as { name?: string };
      if (err?.name === 'AbortError') {
        throw new Error(`Connection timed out after ${timeoutMs}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Test connectivity and key validity against a provider's /models endpoint.
   * @param providerId Direct BYOK provider identifier.
   * @param apiKeyOverride Optional unsaved API key from the UI form.
   * @returns Connectivity result with model count and latency.
   */
  async testConnection(
    providerId: DirectByokProviderId,
    apiKeyOverride?: string | null
  ): Promise<DirectByokTestResult> {
    const startedAt = Date.now();
    try {
      const validated = this.assertProviderId(providerId);
      const typedKey = typeof apiKeyOverride === 'string' && apiKeyOverride.trim().length > 0
        ? apiKeyOverride.trim()
        : null;
      const apiKey = typedKey ?? this.getApiKey(validated);
      if (!apiKey) {
        const meta = getDirectByokProviderMeta(validated);
        return {
          ok: false,
          modelCount: 0,
          models: [],
          latencyMs: Date.now() - startedAt,
          error: `${meta?.label || validated} API key is required.`
        };
      }

      const models = await this.fetchProviderModels(validated, apiKey);
      return {
        ok: true,
        modelCount: models.length,
        models,
        latencyMs: Date.now() - startedAt
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        modelCount: 0,
        models: [],
        latencyMs: Date.now() - startedAt,
        error: message
      };
    }
  }

  /**
   * Determine whether a provider's cached model list is missing or older than the TTL.
   * @param providerId Direct BYOK provider identifier.
   * @param ttlMs Staleness threshold in milliseconds.
   * @returns True when the provider cache should be refreshed.
   */
  isProviderCacheStale(
    providerId: DirectByokProviderId,
    ttlMs: number = DEFAULT_DIRECT_BYOK_CACHE_TTL_MS
  ): boolean {
    const validated = this.assertProviderId(providerId);
    const entry = this.readModelCache()[validated];
    if (!entry || entry.models.length === 0) {
      return true;
    }
    return this.now().getTime() - entry.updatedAt >= ttlMs;
  }

  /**
   * Discover models for a single connected provider, using fresh cache when valid and preserving cache on error.
   * @param providerId Direct BYOK provider identifier.
   * @param options Optional timeout, force-refresh, and TTL overrides.
   * @returns Provider model list and optional discovery error.
   */
  async discoverModels(
    providerId: DirectByokProviderId,
    options: { timeoutMs?: number; force?: boolean; ttlMs?: number } = {}
  ): Promise<DirectByokProviderModelsResult> {
    const validated = this.assertProviderId(providerId);
    const meta = getDirectByokProviderMeta(validated)!;
    const apiKey = this.getApiKey(validated);
    if (!apiKey) {
      return {
        providerId: validated,
        providerLabel: meta.label,
        models: []
      };
    }

    const cache = this.readModelCache();
    const cached = cache[validated];
    if (!options.force && cached && cached.models.length > 0 && !this.isProviderCacheStale(validated, options.ttlMs)) {
      return {
        providerId: validated,
        providerLabel: meta.label,
        models: cached.models
      };
    }

    try {
      const discovered = await this.fetchProviderModels(validated, apiKey, options.timeoutMs);
      if (discovered.length > 0) {
        const nextCache = this.readModelCache();
        nextCache[validated] = {
          models: discovered,
          updatedAt: this.now().getTime()
        };
        this.writeModelCache(nextCache);
        return {
          providerId: validated,
          providerLabel: meta.label,
          models: discovered
        };
      }
      return {
        providerId: validated,
        providerLabel: meta.label,
        models: cached && cached.models.length > 0 ? cached.models : [...meta.curatedModels]
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`[DirectByok] Failed to refresh ${validated} models:`, message);
      return {
        providerId: validated,
        providerLabel: meta.label,
        models: cached && cached.models.length > 0 ? cached.models : [...meta.curatedModels],
        discoveryError: message
      };
    }
  }

  /**
   * Discover models in parallel for all direct BYOK providers that currently have a saved key.
   * @param options Optional force-refresh and TTL overrides.
   * @returns Array of provider model results for connected providers.
   */
  async discoverAllModels(
    options: { force?: boolean; ttlMs?: number } = {}
  ): Promise<DirectByokProviderModelsResult[]> {
    const connectedProviders = DIRECT_BYOK_PROVIDERS.filter((meta) => this.hasKey(meta.id));
    if (connectedProviders.length === 0) {
      return [];
    }
    return Promise.all(connectedProviders.map((meta) => this.discoverModels(meta.id, options)));
  }

  /**
   * Refresh any connected Direct BYOK providers whose cached model list is stale.
   * @param options Optional force-refresh and TTL overrides.
   * @returns Whether any provider refreshed with non-empty models, all connected results, and refreshed IDs.
   */
  async refreshStaleModels(options: { force?: boolean; ttlMs?: number } = {}): Promise<{
    updated: boolean;
    results: DirectByokProviderModelsResult[];
    refreshedProviderIds: DirectByokProviderId[];
  }> {
    const connectedProviders = DIRECT_BYOK_PROVIDERS.filter((meta) => this.hasKey(meta.id));
    if (connectedProviders.length === 0) {
      return { updated: false, results: [], refreshedProviderIds: [] };
    }

    const refreshedProviderIds: DirectByokProviderId[] = [];
    const results = await Promise.all(
      connectedProviders.map(async (meta) => {
        const wasStale = Boolean(options.force) || this.isProviderCacheStale(meta.id, options.ttlMs);
        const result = await this.discoverModels(meta.id, options);
        if (wasStale && !result.discoveryError && result.models.length > 0) {
          refreshedProviderIds.push(meta.id);
        }
        return result;
      })
    );

    return {
      updated: refreshedProviderIds.length > 0,
      results,
      refreshedProviderIds
    };
  }
}

/**
 * Factory helper to create a DirectByokManager instance.
 * @param deps Manager dependencies.
 * @returns Configured DirectByokManager.
 */
export function createDirectByokManager(deps: DirectByokManagerDeps): DirectByokManager {
  return new DirectByokManager(deps);
}
