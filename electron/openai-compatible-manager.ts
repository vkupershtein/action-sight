import crypto from 'node:crypto';
import {
  ALIBABA_SEARCH_STRATEGIES,
  getOpenAiCompatiblePreset,
  resolveAlibabaBaseUrl,
  type AlibabaRegion,
  type AlibabaSearchStrategy,
  type OpenAiCompatiblePresetId
} from '../src/shared/openai-compatible-presets';
import type {
  OpenRouterLogger,
  SecretStorageAdapter,
  SettingsStoreAdapter
} from './openrouter-manager';

export const OPENAI_COMPATIBLE_PROFILES_SETTING_KEY = 'openai_compatible_profiles_v1';
export const OPENAI_COMPATIBLE_MODEL_CACHE_SETTING_KEY = 'openai_compatible_model_cache_v1';
export const DEFAULT_OPENAI_COMPAT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const DEFAULT_LOCAL_DISCOVERY_TIMEOUT_MS = 3000;
const DEFAULT_REMOTE_DISCOVERY_TIMEOUT_MS = 8000;

interface StoredOpenAiCompatibleModelCacheEntry {
  models: OpenAiCompatibleModelEntry[];
  updatedAt: number;
}

type StoredOpenAiCompatibleModelCacheMap = Record<string, StoredOpenAiCompatibleModelCacheEntry>;

export interface StoredOpenAiCompatibleProfile {
  id: string;
  name: string;
  presetId: OpenAiCompatiblePresetId;
  baseUrl: string;
  apiKeyEncrypted: string | null;
  manualModels: string[];
  alibabaRegion?: AlibabaRegion;
  alibabaSearchStrategy?: AlibabaSearchStrategy;
  createdAt: string;
  updatedAt: string;
}

export interface SanitizedOpenAiCompatibleProfile {
  id: string;
  name: string;
  presetId: OpenAiCompatiblePresetId;
  baseUrl: string;
  hasApiKey: boolean;
  manualModels: string[];
  alibabaRegion?: AlibabaRegion;
  alibabaSearchStrategy?: AlibabaSearchStrategy;
  createdAt: string;
  updatedAt: string;
}

export interface OpenAiCompatibleModelEntry {
  id: string;
  name: string;
  source: 'discovered' | 'manual';
}

export interface OpenAiCompatibleProfileModelsResult {
  profileId: string;
  profileName: string;
  presetId: OpenAiCompatiblePresetId;
  models: OpenAiCompatibleModelEntry[];
  discoveryError?: string;
}

export interface SaveOpenAiCompatibleProfileInput {
  id?: string | null;
  name?: string;
  presetId?: OpenAiCompatiblePresetId | string;
  baseUrl?: string;
  apiKey?: string | null;
  clearApiKey?: boolean;
  manualModels?: string[] | string;
  alibabaRegion?: AlibabaRegion;
  alibabaSearchStrategy?: AlibabaSearchStrategy;
}

export interface TestOpenAiCompatibleConnectionInput {
  profileId?: string | null;
  presetId?: OpenAiCompatiblePresetId | string;
  baseUrl?: string;
  apiKey?: string | null;
}

export interface TestOpenAiCompatibleConnectionResult {
  ok: boolean;
  modelCount: number;
  models: OpenAiCompatibleModelEntry[];
  latencyMs: number;
  error?: string;
}

export interface OpenAiCompatibleManagerDeps {
  settingsStore: SettingsStoreAdapter;
  secretStorage: SecretStorageAdapter;
  fetchFn?: typeof fetch;
  logger?: OpenRouterLogger;
  now?: () => Date;
}

const VALID_ALIBABA_REGIONS = new Set<AlibabaRegion>(['intl', 'cn', 'us']);

/**
 * Normalize an endpoint base URL and validate that it uses HTTP or HTTPS.
 * @param rawUrl User-supplied base URL.
 * @returns Normalized base URL without trailing slash.
 */
export function normalizeEndpointBaseUrl(rawUrl: unknown): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    throw new Error('Base URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL must be a valid http:// or https:// URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL must start with http:// or https://.');
  }

  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Determine whether a base URL targets a local loopback host for timeout tuning.
 * @param baseUrl Normalized endpoint base URL.
 * @returns True if the hostname is localhost or loopback.
 */
function isLocalEndpointUrl(baseUrl: string): boolean {
  try {
    const { hostname } = new URL(baseUrl);
    const lower = hostname.toLowerCase();
    return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
  } catch {
    return false;
  }
}

/**
 * Parse and deduplicate manual model IDs from an array or comma/newline-delimited string.
 * @param rawModels Raw manual model input.
 * @returns Deduplicated list of trimmed model IDs.
 */
export function normalizeManualModels(rawModels: unknown): string[] {
  const entries = Array.isArray(rawModels)
    ? rawModels
    : typeof rawModels === 'string'
      ? rawModels.split(/[\r\n,]+/)
      : [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of entries) {
    const trimmed = typeof entry === 'string' ? entry.trim() : '';
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * Strip encrypted API key material from a stored profile before returning it to callers.
 * @param profile Stored profile record.
 * @returns Sanitized profile without secrets.
 */
function sanitizeProfile(profile: StoredOpenAiCompatibleProfile): SanitizedOpenAiCompatibleProfile {
  return {
    id: profile.id,
    name: profile.name,
    presetId: profile.presetId,
    baseUrl: profile.baseUrl,
    hasApiKey: Boolean(profile.apiKeyEncrypted),
    manualModels: [...profile.manualModels],
    ...(profile.alibabaRegion ? { alibabaRegion: profile.alibabaRegion } : {}),
    ...(profile.alibabaSearchStrategy ? { alibabaSearchStrategy: profile.alibabaSearchStrategy } : {}),
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt
  };
}

/**
 * Parse OpenAI-compatible GET /models JSON payloads into normalized model entries.
 * @param payload Parsed JSON response body.
 * @returns Discovered model entries.
 */
function parseDiscoveredModelsPayload(payload: unknown): OpenAiCompatibleModelEntry[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    return [];
  }

  const seen = new Set<string>();
  const models: OpenAiCompatibleModelEntry[] = [];
  for (const entry of data) {
    const record = entry as { id?: unknown; name?: unknown } | null;
    const id = typeof record?.id === 'string' ? record.id.trim() : '';
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const label = typeof record?.name === 'string' && record.name.trim().length > 0
      ? record.name.trim()
      : id;
    models.push({ id, name: label, source: 'discovered' });
  }
  return models;
}

/**
 * Merge discovered models and manually entered models without duplicates.
 * @param discovered Models returned from GET /models.
 * @param manualModels User-configured manual model IDs.
 * @returns Combined model list.
 */
function mergeDiscoveredAndManualModels(
  discovered: OpenAiCompatibleModelEntry[],
  manualModels: string[]
): OpenAiCompatibleModelEntry[] {
  const seen = new Set(discovered.map((item) => item.id));
  const merged = [...discovered];
  for (const modelId of manualModels) {
    if (!seen.has(modelId)) {
      seen.add(modelId);
      merged.push({ id: modelId, name: modelId, source: 'manual' });
    }
  }
  return merged;
}

/**
 * Deep main-process manager for OpenAI-compatible & local LLM endpoint profiles,
 * safeStorage API key encryption, connection testing, and GET /v1/models discovery.
 */
export class OpenAiCompatibleManager {
  private readonly settingsStore: SettingsStoreAdapter;
  private readonly secretStorage: SecretStorageAdapter;
  private readonly fetchFn: typeof fetch;
  private readonly logger: OpenRouterLogger;
  private readonly now: () => Date;

  /**
   * Construct an OpenAiCompatibleManager with injected storage, encryption, and fetch adapters.
   * @param deps Manager dependencies.
   */
  constructor(deps: OpenAiCompatibleManagerDeps) {
    this.settingsStore = deps.settingsStore;
    this.secretStorage = deps.secretStorage;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.logger = deps.logger ?? console;
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Load all stored profiles from local SQLite settings.
   * @returns Array of stored profile records.
   */
  private readStoredProfiles(): StoredOpenAiCompatibleProfile[] {
    const raw = this.settingsStore.getSetting(OPENAI_COMPATIBLE_PROFILES_SETTING_KEY);
    if (!raw || typeof raw !== 'string') {
      return [];
    }

    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed.filter((entry): entry is StoredOpenAiCompatibleProfile => (
        Boolean(entry) && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.baseUrl === 'string'
      ));
    } catch (error) {
      this.logger.warn('[OpenAiCompatible] Failed to parse stored profiles:', error);
      return [];
    }
  }

  /**
   * Persist the full list of stored profiles into local SQLite settings.
   * @param profiles Profile records to save.
   */
  private writeStoredProfiles(profiles: StoredOpenAiCompatibleProfile[]): void {
    this.settingsStore.setSetting(OPENAI_COMPATIBLE_PROFILES_SETTING_KEY, JSON.stringify(profiles));
  }

  /**
   * Read the persisted per-profile discovered model cache from local SQLite settings.
   * @returns Stored model cache map keyed by profile ID.
   */
  private readModelCache(): StoredOpenAiCompatibleModelCacheMap {
    const raw = this.settingsStore.getSetting(OPENAI_COMPATIBLE_MODEL_CACHE_SETTING_KEY);
    if (!raw || typeof raw !== 'string') {
      return {};
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') {
        return {};
      }
      const result: StoredOpenAiCompatibleModelCacheMap = {};
      for (const [profileId, rawEntry] of Object.entries(parsed)) {
        const entry = rawEntry as { models?: unknown; updatedAt?: unknown } | null;
        if (
          entry
          && Array.isArray(entry.models)
          && entry.models.length > 0
          && typeof entry.updatedAt === 'number'
          && Number.isFinite(entry.updatedAt)
          && entry.updatedAt > 0
        ) {
          result[profileId] = {
            models: entry.models as OpenAiCompatibleModelEntry[],
            updatedAt: entry.updatedAt
          };
        }
      }
      return result;
    } catch (error) {
      this.logger.warn('[OpenAiCompatible] Failed to parse model cache:', error);
      return {};
    }
  }

  /**
   * Persist the per-profile discovered model cache into local SQLite settings.
   * @param cache Model cache map to save.
   */
  private writeModelCache(cache: StoredOpenAiCompatibleModelCacheMap): void {
    this.settingsStore.setSetting(OPENAI_COMPATIBLE_MODEL_CACHE_SETTING_KEY, JSON.stringify(cache));
  }

  /**
   * Remove cached discovered models for a specific profile ID.
   * @param profileId Profile identifier.
   */
  private clearProfileModelCache(profileId: string): void {
    const cache = this.readModelCache();
    if (cache[profileId]) {
      delete cache[profileId];
      this.writeModelCache(cache);
    }
  }

  /**
   * Encrypt an API key using safeStorage or throw if encryption is unavailable.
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
   * Decrypt a stored base64-encoded API key using safeStorage.
   * @param encrypted Base64-encoded ciphertext.
   * @returns Decrypted plaintext key or null when unavailable.
   */
  private decryptApiKey(encrypted: string | null): string | null {
    if (!encrypted) {
      return null;
    }
    if (!this.secretStorage.isEncryptionAvailable()) {
      return null;
    }
    try {
      const decrypted = this.secretStorage.decryptString(Buffer.from(encrypted, 'base64'));
      return decrypted && decrypted.trim().length > 0 ? decrypted.trim() : null;
    } catch (error) {
      this.logger.warn('[OpenAiCompatible] Failed to decrypt stored API key:', error);
      return null;
    }
  }

  /**
   * Return sanitized endpoint profiles safe for renderer consumption.
   * @returns Sanitized profile array.
   */
  listProfiles(): SanitizedOpenAiCompatibleProfile[] {
    return this.readStoredProfiles().map(sanitizeProfile);
  }

  /**
   * Return a single sanitized profile by ID, or null if not found.
   * @param profileId Profile identifier.
   * @returns Sanitized profile or null.
   */
  getProfile(profileId: string): SanitizedOpenAiCompatibleProfile | null {
    const found = this.readStoredProfiles().find((entry) => entry.id === profileId);
    return found ? sanitizeProfile(found) : null;
  }

  /**
   * Resolve a profile and its decrypted API key for main-process AI execution only.
   * @param profileId Profile identifier.
   * @returns Profile and decrypted API key, or null if profile does not exist.
   */
  getProfileSecret(profileId: string): { profile: SanitizedOpenAiCompatibleProfile; apiKey: string | null } | null {
    const found = this.readStoredProfiles().find((entry) => entry.id === profileId);
    if (!found) {
      return null;
    }
    return {
      profile: sanitizeProfile(found),
      apiKey: this.decryptApiKey(found.apiKeyEncrypted)
    };
  }

  /**
   * Create or update an OpenAI-compatible endpoint profile with encrypted key storage.
   * @param input Profile fields from Settings or Onboarding.
   * @returns Saved sanitized profile.
   */
  saveProfile(input: SaveOpenAiCompatibleProfileInput): SanitizedOpenAiCompatibleProfile {
    const profiles = this.readStoredProfiles();
    const existingIndex = input.id ? profiles.findIndex((entry) => entry.id === input.id) : -1;
    const existing = existingIndex >= 0 ? profiles[existingIndex] : null;

    const preset = getOpenAiCompatiblePreset(String(input.presetId ?? existing?.presetId ?? 'custom'));
    const alibabaRegion: AlibabaRegion | undefined = preset.id === 'alibaba'
      ? (VALID_ALIBABA_REGIONS.has(input.alibabaRegion as AlibabaRegion)
        ? (input.alibabaRegion as AlibabaRegion)
        : (existing?.alibabaRegion ?? 'intl'))
      : undefined;
    const alibabaSearchStrategy: AlibabaSearchStrategy | undefined = preset.id === 'alibaba'
      ? (ALIBABA_SEARCH_STRATEGIES.includes(input.alibabaSearchStrategy as AlibabaSearchStrategy)
        ? (input.alibabaSearchStrategy as AlibabaSearchStrategy)
        : (existing?.alibabaSearchStrategy ?? 'turbo'))
      : undefined;

    const fallbackBaseUrl = preset.id === 'alibaba'
      ? resolveAlibabaBaseUrl(alibabaRegion)
      : preset.defaultBaseUrl;
    const baseUrl = normalizeEndpointBaseUrl(input.baseUrl ?? existing?.baseUrl ?? fallbackBaseUrl);

    const rawName = typeof input.name === 'string' ? input.name.trim() : existing?.name ?? '';
    const name = rawName || preset.defaultName;

    let apiKeyEncrypted: string | null = existing?.apiKeyEncrypted ?? null;
    if (input.clearApiKey) {
      apiKeyEncrypted = null;
    } else if (typeof input.apiKey === 'string') {
      const trimmedKey = input.apiKey.trim();
      if (trimmedKey.length > 0) {
        apiKeyEncrypted = this.encryptApiKey(trimmedKey);
      }
    }

    if (preset.apiKeyRequired && !apiKeyEncrypted) {
      throw new Error(`${preset.label} requires an API key.`);
    }

    const manualModels = input.manualModels !== undefined
      ? normalizeManualModels(input.manualModels)
      : [...(existing?.manualModels ?? [])];

    const timestamp = this.now().toISOString();
    const nextProfile: StoredOpenAiCompatibleProfile = {
      id: existing?.id ?? crypto.randomUUID(),
      name,
      presetId: preset.id,
      baseUrl,
      apiKeyEncrypted,
      manualModels,
      ...(alibabaRegion ? { alibabaRegion } : {}),
      ...(alibabaSearchStrategy ? { alibabaSearchStrategy } : {}),
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };

    if (existingIndex >= 0) {
      profiles[existingIndex] = nextProfile;
    } else {
      profiles.push(nextProfile);
    }

    this.writeStoredProfiles(profiles);
    const endpointChanged = !existing
      || existing.baseUrl !== nextProfile.baseUrl
      || existing.presetId !== nextProfile.presetId
      || existing.apiKeyEncrypted !== nextProfile.apiKeyEncrypted;
    if (endpointChanged) {
      this.clearProfileModelCache(nextProfile.id);
    }
    return sanitizeProfile(nextProfile);
  }

  /**
   * Delete a saved endpoint profile by ID.
   * @param profileId Profile identifier.
   * @returns True if a profile was removed.
   */
  deleteProfile(profileId: string): boolean {
    const profiles = this.readStoredProfiles();
    const next = profiles.filter((entry) => entry.id !== profileId);
    if (next.length === profiles.length) {
      return false;
    }
    this.writeStoredProfiles(next);
    this.clearProfileModelCache(profileId);
    return true;
  }

  /**
   * Fetch GET /models from an endpoint with bounded timeout and optional Bearer auth.
   * @param baseUrl Normalized endpoint base URL.
   * @param apiKey Optional plaintext API key.
   * @param timeoutMs Optional request timeout in milliseconds.
   * @returns Discovered models array.
   */
  private async fetchModelsFromEndpoint(
    baseUrl: string,
    apiKey: string | null,
    timeoutMs?: number
  ): Promise<OpenAiCompatibleModelEntry[]> {
    const resolvedTimeout = timeoutMs ?? (
      isLocalEndpointUrl(baseUrl) ? DEFAULT_LOCAL_DISCOVERY_TIMEOUT_MS : DEFAULT_REMOTE_DISCOVERY_TIMEOUT_MS
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), resolvedTimeout);

    try {
      const headers: Record<string, string> = {
        Accept: 'application/json'
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const response = await this.fetchFn(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: controller.signal
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        const detail = bodyText.trim() ? `: ${bodyText.trim().slice(0, 180)}` : '';
        throw new Error(`Endpoint returned HTTP ${response.status}${detail}`);
      }

      const json = await response.json();
      return parseDiscoveredModelsPayload(json);
    } catch (error) {
      const err = error as { name?: string; message?: string };
      if (err?.name === 'AbortError') {
        throw new Error(`Connection timed out after ${resolvedTimeout}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Test connectivity to a saved profile or unsaved endpoint form draft via GET /models.
   * @param input Connection test parameters.
   * @returns Connectivity result including discovered models and latency.
   */
  async testConnection(input: TestOpenAiCompatibleConnectionInput): Promise<TestOpenAiCompatibleConnectionResult> {
    const startedAt = Date.now();
    try {
      const existing = input.profileId ? this.getProfileSecret(input.profileId) : null;
      const preset = getOpenAiCompatiblePreset(String(input.presetId ?? existing?.profile.presetId ?? 'custom'));
      const baseUrl = normalizeEndpointBaseUrl(input.baseUrl ?? existing?.profile.baseUrl ?? preset.defaultBaseUrl);
      const typedKey = typeof input.apiKey === 'string' && input.apiKey.trim().length > 0
        ? input.apiKey.trim()
        : null;
      const apiKey = typedKey ?? existing?.apiKey ?? null;

      if (preset.apiKeyRequired && !apiKey) {
        return {
          ok: false,
          modelCount: 0,
          models: [],
          latencyMs: Date.now() - startedAt,
          error: `${preset.label} requires an API key.`
        };
      }

      const models = await this.fetchModelsFromEndpoint(baseUrl, apiKey);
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
   * Determine whether a profile's cached discovered model list is missing or older than the TTL.
   * @param profileId Saved profile identifier.
   * @param ttlMs Staleness threshold in milliseconds.
   * @returns True when the profile cache should be refreshed.
   */
  isProfileCacheStale(
    profileId: string,
    ttlMs: number = DEFAULT_OPENAI_COMPAT_CACHE_TTL_MS
  ): boolean {
    const entry = this.readModelCache()[profileId];
    if (!entry || entry.models.length === 0) {
      return true;
    }
    return this.now().getTime() - entry.updatedAt >= ttlMs;
  }

  /**
   * Discover models for one saved profile, using fresh cache when valid and preserving cache on error.
   * @param profileId Saved profile identifier.
   * @param options Optional discovery timeout, force-refresh, and TTL overrides.
   * @returns Merged model list and optional discovery error.
   */
  async discoverModels(
    profileId: string,
    options: { timeoutMs?: number; force?: boolean; ttlMs?: number } = {}
  ): Promise<OpenAiCompatibleProfileModelsResult> {
    const secretEntry = this.getProfileSecret(profileId);
    if (!secretEntry) {
      throw new Error(`OpenAI-compatible profile "${profileId}" was not found.`);
    }

    const { profile, apiKey } = secretEntry;
    const cache = this.readModelCache();
    const cached = cache[profile.id];
    if (!options.force && cached && cached.models.length > 0 && !this.isProfileCacheStale(profile.id, options.ttlMs)) {
      return {
        profileId: profile.id,
        profileName: profile.name,
        presetId: profile.presetId,
        models: mergeDiscoveredAndManualModels(cached.models, profile.manualModels)
      };
    }

    try {
      const discovered = await this.fetchModelsFromEndpoint(profile.baseUrl, apiKey, options.timeoutMs);
      if (discovered.length > 0) {
        const nextCache = this.readModelCache();
        nextCache[profile.id] = {
          models: discovered,
          updatedAt: this.now().getTime()
        };
        this.writeModelCache(nextCache);
      }
      return {
        profileId: profile.id,
        profileName: profile.name,
        presetId: profile.presetId,
        models: mergeDiscoveredAndManualModels(discovered, profile.manualModels)
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`[OpenAiCompatible] Failed to refresh models for "${profile.name}":`, message);
      return {
        profileId: profile.id,
        profileName: profile.name,
        presetId: profile.presetId,
        models: mergeDiscoveredAndManualModels(cached?.models ?? [], profile.manualModels),
        discoveryError: message
      };
    }
  }

  /**
   * Discover models across all saved OpenAI-compatible profiles in parallel.
   * @param options Optional force-refresh and TTL overrides.
   * @returns Per-profile model discovery results.
   */
  async discoverAllModels(
    options: { force?: boolean; ttlMs?: number } = {}
  ): Promise<OpenAiCompatibleProfileModelsResult[]> {
    const profiles = this.readStoredProfiles();
    if (profiles.length === 0) {
      return [];
    }
    return Promise.all(profiles.map((profile) => this.discoverModels(profile.id, options)));
  }

  /**
   * Refresh any saved OpenAI-compatible profiles whose cached discovered models are stale.
   * @param options Optional force-refresh and TTL overrides.
   * @returns Whether any profile refreshed with non-empty models, all profile results, and refreshed IDs.
   */
  async refreshStaleModels(options: { force?: boolean; ttlMs?: number } = {}): Promise<{
    updated: boolean;
    results: OpenAiCompatibleProfileModelsResult[];
    refreshedProfileIds: string[];
  }> {
    const profiles = this.readStoredProfiles();
    if (profiles.length === 0) {
      return { updated: false, results: [], refreshedProfileIds: [] };
    }

    const refreshedProfileIds: string[] = [];
    const results = await Promise.all(
      profiles.map(async (profile) => {
        const wasStale = Boolean(options.force) || this.isProfileCacheStale(profile.id, options.ttlMs);
        const result = await this.discoverModels(profile.id, options);
        if (wasStale && !result.discoveryError && result.models.length > 0) {
          refreshedProfileIds.push(profile.id);
        }
        return result;
      })
    );

    return {
      updated: refreshedProfileIds.length > 0,
      results,
      refreshedProfileIds
    };
  }
}

/**
 * Factory helper to create an OpenAiCompatibleManager instance.
 * @param deps Manager dependencies.
 * @returns Configured OpenAiCompatibleManager.
 */
export function createOpenAiCompatibleManager(deps: OpenAiCompatibleManagerDeps): OpenAiCompatibleManager {
  return new OpenAiCompatibleManager(deps);
}
