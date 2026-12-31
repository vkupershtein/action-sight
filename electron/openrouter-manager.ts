import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AiExecutionRoutingDeps, RouteOptions } from './ai-execution';
import { PROVIDER_OVERRIDE_KEYS, PROVIDER_SELECTION_KEYS } from '../src/shared/openrouter-providers';
import { supportsNativeVideoModel } from '../src/shared/media';
import { resolveOpenRouterPricingKeys, type ModelPricingEntry } from '../src/shared/token-usage';

export const OPENROUTER_SETTINGS_KEYS = {
  OPENROUTER_API_KEY: 'openrouter_api_key',
  OPENROUTER_AUTH_METHOD: 'openrouter_auth_method',
  OPENROUTER_OAUTH_CONNECTED_AT: 'openrouter_oauth_connected_at',
  OPENROUTER_OAUTH_LAST_ERROR: 'openrouter_oauth_last_error',
  SELECTED_MODEL: 'selected_model',
  TEMPERATURE: 'openrouter_temperature',
  MAX_TOKENS: 'openrouter_max_tokens',
  PROVIDER_MODEL_OVERRIDES: 'provider_model_overrides',
  GLOBAL_SETTINGS_URL: 'global_settings_url',
  MODEL_CATALOG_CACHE: 'openrouter_model_catalog_cache_v1',
  MODEL_PRICING_CACHE: 'openrouter_model_pricing_cache_v1',
  GLOBAL_SETTINGS_UPDATED_AT: 'global_settings_updated_at'
} as const;

export const OPENROUTER_DEFAULTS = {
  SELECTED_MODEL: 'openrouter/free',
  PROVIDER_MODEL_OVERRIDES: {} as Record<string, string>,
  TEMPERATURE: 0.7,
  MAX_TOKENS: 5120
} as const;

export const SHARED_KEY_ENV = 'OPENROUTER_SHARED_API_KEY';
export const SHARED_KEY_RESOURCE_FILE = 'openrouter-shared-key.json';
export const GLOBAL_SETTINGS_FILE_NAME = 'global-settings.json';
export const GLOBAL_SETTINGS_CONFIG_FILE_NAME = 'global-settings-config.json';

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const OPENROUTER_OAUTH_URL = 'https://openrouter.ai/auth';
const OPENROUTER_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
const CALLBACK_HOST = 'localhost';
const CALLBACK_PORT = 3000;
const CALLBACK_PATH = '/openrouter/callback';
const DEFAULT_SCOPE = 'model.request';
const DEFAULT_OAUTH_TIMEOUT_MS = 180000;
const EXCHANGE_TIMEOUT_MS = 20000;
const NEWEST_POOL_SIZE = 10;
const CATALOG_LIMIT = 30;
const PRIMARY_INDEX = 4;
const FALLBACK_INDEX = 5;
const EXCLUDED_NAME_PATTERNS = ['pro', 'max', 'large', 'audio'] as const;

export interface SettingsStoreAdapter {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
}

export interface SecretStorageAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export interface OpenRouterLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface OpenRouterAuthStatus {
  hasKey: boolean;
  encryptionAvailable: boolean;
  authMethod: 'oauth' | 'manual' | null;
  authInProgress: boolean;
}

export interface OpenRouterKeyStatus {
  hasKey: boolean;
  encryptionAvailable: boolean;
}

export interface OpenRouterModelCatalogEntry {
  id: string;
  name: string;
  created: number | null;
  contextLength: number | null;
  inputModalities?: string[];
}

export interface OpenRouterModelCatalog {
  providers: Record<string, OpenRouterModelCatalogEntry[]>;
  free: OpenRouterModelCatalogEntry[];
}

export interface ProviderSelectionPick {
  textPrimary: string | null;
  textFallback: string | null;
  visionPrimary: string | null;
  visionFallback: string | null;
}

export interface OpenRouterDynamicRoutingState {
  source: 'not-started' | 'missing-key' | 'api' | 'error';
  freePrimary: string | null;
  freeFallback: string | null;
  modelCatalog: OpenRouterModelCatalog;
  availableModelIds: string[];
  providerSelections: Record<string, ProviderSelectionPick>;
  updatedAt: number;
  lastError: string;
}

export interface ProviderModelCatalogPayload {
  source: OpenRouterDynamicRoutingState['source'];
  updatedAt: number;
  modelCatalog: OpenRouterModelCatalog;
}

export interface OpenRouterLlmSettings {
  selectedModel: string;
  providerModelOverrides: Record<string, string>;
  temperature: number;
  maxTokens: number;
  hasKey: boolean;
  encryptionAvailable: boolean;
}

export interface PrunedProviderOverride {
  providerKey: string;
  previousModelId: string;
}

export interface OpenRouterManagerEvents {
  onAuthChanged?: (status: OpenRouterAuthStatus) => void;
  onOverridesChanged?: (overrides: Record<string, string>) => void;
  onStaleOverridesPruned?: (pruned: PrunedProviderOverride[]) => void;
  onCatalogChanged?: (payload: ProviderModelCatalogPayload) => void;
  onSelectedModelChanged?: (modelId: string) => void;
}

export interface OpenRouterManagerDeps {
  settingsStore: SettingsStoreAdapter;
  secretStorage: SecretStorageAdapter;
  userDataPath: string;
  isPackaged?: boolean;
  resourcesPath?: string;
  cwd?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  openExternal?: (url: string) => Promise<void>;
  createHttpServer?: typeof http.createServer;
  oauthTimeoutMs?: number;
  logger?: OpenRouterLogger;
  events?: OpenRouterManagerEvents;
  now?: () => number;
}

interface RawOpenRouterModel {
  id?: unknown;
  name?: unknown;
  canonical_slug?: unknown;
  created?: unknown;
  context_length?: unknown;
  pricing?: {
    prompt?: unknown;
    completion?: unknown;
    input_cache_read?: unknown;
    input_cache_write?: unknown;
  };
  architecture?: {
    input_modalities?: unknown;
  };
}

interface ModelPricingCacheState {
  updatedAt: number;
  prices: Record<string, ModelPricingEntry>;
}

interface OAuthFlowSession {
  promise: Promise<{ success: true; apiKey: string }>;
  cancel: () => void;
}

interface CodedError extends Error {
  code?: string;
}

/**
 * Normalize a raw provider identifier to lowercase trimmed text.
 * @param value - Raw provider identifier.
 * @returns Normalized provider key.
 */
export function normalizeProvider(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

/**
 * Normalize legacy or unsupported model identifiers to valid defaults.
 * @param modelId - Stored or requested model identifier.
 * @returns Normalized model identifier.
 */
export function normalizeSelectedModelId(modelId: string): string {
  if (modelId === 'openrouter/auto') {
    return OPENROUTER_DEFAULTS.SELECTED_MODEL;
  }
  if (typeof modelId === 'string' && modelId.startsWith('provider:') && !PROVIDER_SELECTION_KEYS.has(modelId)) {
    return OPENROUTER_DEFAULTS.SELECTED_MODEL;
  }
  return modelId;
}

function makeOAuthError(message: string, code: string): CodedError {
  const error: CodedError = new Error(message);
  error.code = code;
  return error;
}

function base64UrlEncode(buffer: Buffer): string {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64UrlEncode(crypto.randomBytes(64));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function parseNumberSetting(rawValue: string | null, fallback: number): number {
  if (rawValue === null || rawValue === undefined || rawValue === '') return fallback;
  const parsed = Number(rawValue);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parsePrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isExcludedByName(model: RawOpenRouterModel): boolean {
  const text = [model?.id, model?.name, model?.canonical_slug]
    .filter((value) => value != null)
    .map((value) => String(value).toLowerCase())
    .join(' ');
  if (!text) return false;
  return EXCLUDED_NAME_PATTERNS.some((pattern) => text.includes(pattern));
}

function isImageCapable(model: RawOpenRouterModel): boolean {
  const modalities = model?.architecture?.input_modalities;
  if (!Array.isArray(modalities)) return false;
  return modalities.some((value) => String(value || '').toLowerCase() === 'image');
}

function isFreeByCompletion(model: RawOpenRouterModel): boolean {
  return parsePrice(model?.pricing?.completion) === 0;
}

function groupByProvider(models: RawOpenRouterModel[]): Record<string, RawOpenRouterModel[]> {
  const grouped: Record<string, RawOpenRouterModel[]> = {};
  for (const model of models) {
    const id = String(model?.id || '').trim();
    if (!id) continue;
    const slashIndex = id.indexOf('/');
    if (slashIndex <= 0) continue;
    const provider = normalizeProvider(id.slice(0, slashIndex));
    if (!provider) continue;
    if (!grouped[provider]) {
      grouped[provider] = [];
    }
    grouped[provider].push(model);
  }
  return grouped;
}

function selectNewest(models: RawOpenRouterModel[], limit = NEWEST_POOL_SIZE): RawOpenRouterModel[] {
  const list = models.slice();
  list.sort((a, b) => {
    const createdA = Number(a?.created);
    const createdB = Number(b?.created);
    const validA = Number.isFinite(createdA);
    const validB = Number.isFinite(createdB);
    if (validA && validB) return createdB - createdA;
    if (validA && !validB) return -1;
    if (!validA && validB) return 1;
    return 0;
  });
  return list.slice(0, limit);
}

function sortByCompletionPrice(models: RawOpenRouterModel[]): RawOpenRouterModel[] {
  const eligible = models.filter((model) => parsePrice(model?.pricing?.completion) != null);
  eligible.sort((a, b) => {
    const priceA = parsePrice(a?.pricing?.completion) ?? 0;
    const priceB = parsePrice(b?.pricing?.completion) ?? 0;
    if (priceA !== priceB) return priceA - priceB;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
  return eligible;
}

function pickPrimaryAndFallback(sortedModels: RawOpenRouterModel[]): { primary: string | null; fallback: string | null } {
  if (sortedModels.length === 0) {
    return { primary: null, fallback: null };
  }
  const primaryIndex = sortedModels.length >= NEWEST_POOL_SIZE
    ? PRIMARY_INDEX
    : Math.floor((sortedModels.length - 1) / 2);
  const fallbackIndex = sortedModels.length > FALLBACK_INDEX ? FALLBACK_INDEX : sortedModels.length - 1;
  const primary = String(sortedModels[primaryIndex]?.id || '') || null;
  const fallback = String(sortedModels[fallbackIndex]?.id || '') || null;
  if (!primary) return { primary: null, fallback: null };
  if (!fallback || fallback === primary) return { primary, fallback: null };
  return { primary, fallback };
}

function rankFreeByContext(models: RawOpenRouterModel[]): RawOpenRouterModel[] {
  const list = models.slice();
  list.sort((a, b) => {
    const contextA = Number(a?.context_length);
    const contextB = Number(b?.context_length);
    const validContextA = Number.isFinite(contextA);
    const validContextB = Number.isFinite(contextB);
    if (validContextA && validContextB && contextA !== contextB) return contextB - contextA;
    if (validContextA && !validContextB) return -1;
    if (!validContextA && validContextB) return 1;

    const createdA = Number(a?.created);
    const createdB = Number(b?.created);
    const validCreatedA = Number.isFinite(createdA);
    const validCreatedB = Number.isFinite(createdB);
    if (validCreatedA && validCreatedB && createdA !== createdB) return createdB - createdA;
    if (validCreatedA && !validCreatedB) return -1;
    if (!validCreatedA && validCreatedB) return 1;

    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
  return list;
}

function pickFreePrimaryFallback(rankedModels: RawOpenRouterModel[]): { primary: string | null; fallback: string | null } {
  const primary = String(rankedModels[0]?.id || '') || null;
  const fallback = String(rankedModels[1]?.id || '') || null;
  if (!primary) return { primary: null, fallback: null };
  if (!fallback || fallback === primary) return { primary, fallback: null };
  return { primary, fallback };
}

function toCatalogEntry(model: RawOpenRouterModel): OpenRouterModelCatalogEntry {
  const id = String(model?.id || '').trim();
  const name = String(model?.name || '').trim() || id;
  const created = Number(model?.created);
  const contextLength = Number(model?.context_length);
  const rawModalities = model?.architecture?.input_modalities;
  const inputModalities = Array.isArray(rawModalities)
    ? rawModalities
      .map((entry) => String(entry || '').trim().toLowerCase())
      .filter((entry) => entry.length > 0)
    : undefined;
  return {
    id,
    name,
    created: Number.isFinite(created) ? created : null,
    contextLength: Number.isFinite(contextLength) ? contextLength : null,
    ...(inputModalities && inputModalities.length > 0 ? { inputModalities } : {})
  };
}

function buildProviderModelCatalog(models: RawOpenRouterModel[], limit = CATALOG_LIMIT): Record<string, OpenRouterModelCatalogEntry[]> {
  const grouped = groupByProvider(models);
  const catalog: Record<string, OpenRouterModelCatalogEntry[]> = {};
  for (const [provider, providerModels] of Object.entries(grouped)) {
    catalog[provider] = selectNewest(providerModels, limit)
      .map((model) => toCatalogEntry(model))
      .filter((entry) => entry.id.length > 0);
  }
  return catalog;
}

function buildFreeModelCatalog(models: RawOpenRouterModel[], limit = CATALOG_LIMIT): OpenRouterModelCatalogEntry[] {
  const freeCandidates = models.filter((model) => isFreeByCompletion(model));
  return selectNewest(freeCandidates, limit)
    .map((model) => toCatalogEntry(model))
    .filter((entry) => entry.id.length > 0);
}

function collectAvailableModelIds(models: RawOpenRouterModel[]): string[] {
  return models
    .map((model) => String(model?.id || '').trim())
    .filter((id) => id.length > 0);
}

/**
 * Extract per-token USD pricing entries from raw OpenRouter model catalog rows.
 * @param models Raw model entries returned by OpenRouter /api/v1/models.
 * @returns Map of OpenRouter model ID to pricing rates.
 */
function buildModelPricingMap(models: RawOpenRouterModel[]): Record<string, ModelPricingEntry> {
  const prices: Record<string, ModelPricingEntry> = {};
  for (const model of models) {
    const id = String(model?.id || '').trim();
    if (!id) continue;
    const prompt = parsePrice(model?.pricing?.prompt);
    const completion = parsePrice(model?.pricing?.completion);
    if (prompt === null || completion === null || prompt < 0 || completion < 0) {
      continue;
    }
    const entry: ModelPricingEntry = { prompt, completion };
    const cacheRead = parsePrice(model?.pricing?.input_cache_read);
    if (cacheRead !== null && cacheRead >= 0) {
      entry.cacheRead = cacheRead;
    }
    const cacheWrite = parsePrice(model?.pricing?.input_cache_write);
    if (cacheWrite !== null && cacheWrite >= 0) {
      entry.cacheWrite = cacheWrite;
    }
    prices[id] = entry;
  }
  return prices;
}

function buildProviderSelection(providerModels: RawOpenRouterModel[]): ProviderSelectionPick {
  const filtered = providerModels.filter((model) => !isExcludedByName(model));
  const newest = selectNewest(filtered, NEWEST_POOL_SIZE);
  const textPick = pickPrimaryAndFallback(sortByCompletionPrice(newest));
  const visionPick = pickPrimaryAndFallback(sortByCompletionPrice(newest.filter((model) => isImageCapable(model))));
  return {
    textPrimary: textPick.primary,
    textFallback: textPick.fallback,
    visionPrimary: visionPick.primary || textPick.primary,
    visionFallback: visionPick.primary ? visionPick.fallback : textPick.fallback
  };
}

function buildProviderSelections(models: RawOpenRouterModel[]): Record<string, ProviderSelectionPick> {
  const grouped = groupByProvider(models);
  const result: Record<string, ProviderSelectionPick> = {};
  for (const [provider, providerModels] of Object.entries(grouped)) {
    result[provider] = buildProviderSelection(providerModels);
  }
  return result;
}

function writeOAuthHtmlResponse(response: http.ServerResponse, statusCode: number, title: string, message: string): void {
  response.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>${title}</title></head>
  <body style="font-family:Segoe UI,Arial,sans-serif;padding:24px;background:#111;color:#f1f1f1;">
    <h2 style="margin:0 0 10px 0;">${title}</h2>
    <p style="margin:0;color:#d0d0d0;">${message}</p>
    <p style="margin-top:14px;color:#a0a0a0;">You can close this tab and return to ActionSight.</p>
  </body>
</html>`);
}

function extractOAuthErrorMessage(payload: unknown): string | null {
  if (!payload) return null;
  if (typeof payload === 'string') return payload.trim() || null;
  if (typeof payload !== 'object') return null;

  const record = payload as Record<string, unknown>;
  if (typeof record.error === 'string') return record.error;
  if (record.error && typeof record.error === 'object') {
    const nested = record.error as Record<string, unknown>;
    const detail = nested.message || nested.code || nested.type;
    if (detail) return String(detail);
  }
  if (typeof record.message === 'string') return record.message;
  return null;
}

function extractOAuthApiKey(payload: unknown): string | null {
  if (!payload) return null;
  if (typeof payload === 'string') return payload.startsWith('sk-or-') ? payload : null;
  if (typeof payload !== 'object') return null;

  const record = payload as Record<string, unknown>;
  const data = record.data && typeof record.data === 'object' ? (record.data as Record<string, unknown>) : null;
  const result = record.result && typeof record.result === 'object' ? (record.result as Record<string, unknown>) : null;
  const candidates = [
    record.key,
    record.api_key,
    record.apiKey,
    record.access_token,
    data?.key,
    data?.api_key,
    result?.key
  ];

  for (const value of candidates) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function normalizeProviderOverrides(source: unknown): Record<string, string> {
  if (!source || typeof source !== 'object') return {};
  const record = source as Record<string, unknown>;
  const normalized: Record<string, string> = {};
  for (const key of PROVIDER_OVERRIDE_KEYS) {
    const value = record[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;
    normalized[key] = trimmed;
  }
  return normalized;
}

/**
 * Deep backend module owning OpenRouter credentials, OAuth PKCE flow,
 * model selection, provider overrides, dynamic catalog routing, and global defaults.
 */
export class OpenRouterManager {
  private readonly settingsStore: SettingsStoreAdapter;
  private readonly secretStorage: SecretStorageAdapter;
  private readonly userDataPath: string;
  private readonly isPackaged: boolean;
  private readonly resourcesPath: string;
  private readonly cwd: string;
  private readonly env: Record<string, string | undefined>;
  private readonly fetchFn: typeof fetch;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly createHttpServer: typeof http.createServer;
  private readonly oauthTimeoutMs: number;
  private readonly logger: OpenRouterLogger;
  private readonly events: OpenRouterManagerEvents;
  private readonly now: () => number;

  private oauthSession: OAuthFlowSession | null = null;
  private pricingCache: ModelPricingCacheState = {
    updatedAt: 0,
    prices: {}
  };
  private dynamicRoutingState: OpenRouterDynamicRoutingState = {
    source: 'not-started',
    freePrimary: null,
    freeFallback: null,
    modelCatalog: {
      providers: {},
      free: []
    },
    availableModelIds: [],
    providerSelections: {},
    updatedAt: 0,
    lastError: ''
  };

  /**
   * Create an OpenRouterManager bound to explicit storage, crypto, HTTP, and browser adapters.
   * @param deps - Injected adapters and environment configuration.
   */
  constructor(deps: OpenRouterManagerDeps) {
    this.settingsStore = deps.settingsStore;
    this.secretStorage = deps.secretStorage;
    this.userDataPath = deps.userDataPath;
    this.isPackaged = Boolean(deps.isPackaged);
    this.resourcesPath = deps.resourcesPath ?? '';
    this.cwd = deps.cwd ?? process.cwd();
    this.env = deps.env ?? process.env;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.openExternal = deps.openExternal ?? (async () => {});
    this.createHttpServer = deps.createHttpServer ?? http.createServer;
    this.oauthTimeoutMs = deps.oauthTimeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS;
    this.logger = deps.logger ?? console;
    this.events = deps.events ?? {};
    this.now = deps.now ?? (() => Date.now());
    this.hydrateDynamicRoutingCache();
    this.hydratePricingCache();
  }

  /**
   * Return whether OS-level credential encryption is available.
   * @returns True when secretStorage can encrypt strings.
   */
  isEncryptionAvailable(): boolean {
    return this.secretStorage.isEncryptionAvailable();
  }

  /**
   * Return whether a user key is stored and encryption is available.
   * @returns Key status summary for IPC callers.
   */
  getKeyStatus(): OpenRouterKeyStatus {
    const auth = this.getAuthStatus();
    return {
      hasKey: auth.hasKey,
      encryptionAvailable: auth.encryptionAvailable
    };
  }

  /**
   * Return the current OpenRouter authentication state including in-progress OAuth.
   * @returns Sanitized auth status payload.
   */
  getAuthStatus(): OpenRouterAuthStatus {
    const encrypted = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_API_KEY);
    const hasKey = Boolean(encrypted);
    const encryptionAvailable = this.isEncryptionAvailable();
    const rawMethod = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_AUTH_METHOD);
    const authMethod = hasKey
      ? (rawMethod === 'oauth' || rawMethod === 'manual' ? rawMethod : 'manual')
      : null;

    return {
      hasKey,
      encryptionAvailable,
      authMethod,
      authInProgress: Boolean(this.oauthSession)
    };
  }

  /**
   * Persist or clear the encrypted user OpenRouter API key.
   * @param apiKey - Plaintext API key, or empty/null to clear.
   * @param options - Optional auth method ('manual' or 'oauth').
   * @returns Result object indicating success or error.
   */
  setApiKey(
    apiKey: string | null | undefined,
    options: { method?: 'manual' | 'oauth' } = {}
  ): { success: boolean; hasKey?: boolean; authMethod?: 'manual' | 'oauth'; error?: string } {
    if (!this.isEncryptionAvailable()) {
      return { success: false, error: 'Encryption is not available on this system.' };
    }

    if (!apiKey) {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_API_KEY, '');
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_AUTH_METHOD, '');
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_OAUTH_CONNECTED_AT, '');
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_OAUTH_LAST_ERROR, '');
      return { success: true, hasKey: false };
    }

    const authMethod: 'manual' | 'oauth' = options.method === 'oauth' ? 'oauth' : 'manual';
    const encrypted = this.secretStorage.encryptString(apiKey);
    this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_API_KEY, encrypted.toString('base64'));
    this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_AUTH_METHOD, authMethod);
    this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_OAUTH_LAST_ERROR, '');
    this.settingsStore.setSetting(
      OPENROUTER_SETTINGS_KEYS.OPENROUTER_OAUTH_CONNECTED_AT,
      authMethod === 'oauth' ? String(Date.now()) : ''
    );

    return { success: true, hasKey: true, authMethod };
  }

  /**
   * Update the encrypted user key via manual entry, broadcast auth state, and refresh routing.
   * @param apiKey - Plaintext API key, or empty/null to clear.
   * @returns Result object from persisting the key.
   */
  setManualApiKey(
    apiKey: string | null | undefined
  ): { success: boolean; hasKey?: boolean; authMethod?: 'manual' | 'oauth'; error?: string } {
    const result = this.setApiKey(apiKey, { method: 'manual' });
    if (result.success) {
      this.events.onAuthChanged?.(this.getAuthStatus());
      void this.refreshDynamicRouting();
    }
    return result;
  }

  /**
   * Decrypt and return the stored user OpenRouter API key, if present.
   * @returns Decrypted user API key or null.
   */
  getApiKey(): string | null {
    const encrypted = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.OPENROUTER_API_KEY);
    if (!encrypted || !this.isEncryptionAvailable()) {
      return null;
    }

    try {
      const buffer = Buffer.from(encrypted, 'base64');
      return this.secretStorage.decryptString(buffer);
    } catch {
      return null;
    }
  }

  /**
   * Resolve the embedded or environment shared OpenRouter API key.
   * @returns Shared API key or null.
   */
  getSharedApiKey(): string | null {
    const envRaw = this.env[SHARED_KEY_ENV];
    if (typeof envRaw === 'string' && envRaw.trim().length > 0) {
      return envRaw.trim();
    }

    for (const candidatePath of this.getResourceCandidatePaths(SHARED_KEY_RESOURCE_FILE)) {
      const parsed = this.readJsonFile<{ openrouterSharedApiKey?: unknown }>(candidatePath);
      const rawKey = parsed?.openrouterSharedApiKey;
      if (typeof rawKey === 'string' && rawKey.trim().length > 0) {
        return rawKey.trim();
      }
    }

    return null;
  }

  /**
   * Resolve the effective OpenRouter API key, preferring the user key over the shared key.
   * @returns Effective API key and its source.
   */
  resolveApiKeyWithSource(): { apiKey: string | null; source: 'user' | 'shared' | 'none' } {
    const userKey = this.getApiKey();
    if (userKey) {
      return { apiKey: userKey, source: 'user' };
    }

    const sharedKey = this.getSharedApiKey();
    if (sharedKey) {
      return { apiKey: sharedKey, source: 'shared' };
    }

    return { apiKey: null, source: 'none' };
  }

  /**
   * Start the interactive OpenRouter OAuth PKCE loopback flow and persist the resulting key.
   * @returns Success or error payload.
   */
  async startOAuth(): Promise<{ success: boolean; error?: string }> {
    if (this.oauthSession) {
      return { success: false, error: 'OpenRouter OAuth is already in progress.' };
    }

    try {
      this.setOAuthLastError('');
      const session = this.createOAuthFlowSession({
        timeoutMs: this.oauthTimeoutMs,
        scope: DEFAULT_SCOPE
      });
      this.oauthSession = session;
      this.events.onAuthChanged?.(this.getAuthStatus());

      const result = await session.promise;
      const saveResult = this.setApiKey(result.apiKey, { method: 'oauth' });
      if (!saveResult.success) {
        const errMessage = saveResult.error || 'Failed to store OAuth API key.';
        this.setOAuthLastError(errMessage);
        return { success: false, error: errMessage };
      }

      this.setOAuthLastError('');
      void this.refreshDynamicRouting();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'OpenRouter OAuth failed.';
      this.setOAuthLastError(message);
      return { success: false, error: message };
    } finally {
      this.oauthSession = null;
      this.events.onAuthChanged?.(this.getAuthStatus());
    }
  }

  /**
   * Cancel any active OpenRouter OAuth flow.
   * @returns Confirmation payload.
   */
  cancelOAuth(): { success: true } {
    this.oauthSession?.cancel();
    return { success: true };
  }

  /**
   * Read and normalize the selected model identifier.
   * @returns Normalized selected model ID.
   */
  getSelectedModel(): string {
    const storedModel = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.SELECTED_MODEL)
      || OPENROUTER_DEFAULTS.SELECTED_MODEL;
    const normalizedModel = normalizeSelectedModelId(storedModel);
    if (normalizedModel !== storedModel) {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.SELECTED_MODEL, normalizedModel);
    }
    return normalizedModel;
  }

  /**
   * Persist a new selected model identifier and notify listeners.
   * @param modelId - Requested model ID.
   * @returns Result object with normalized model ID.
   */
  setSelectedModel(modelId: unknown): { success: boolean; model?: string; error?: string } {
    if (!modelId || typeof modelId !== 'string') {
      return { success: false, error: 'Invalid model id' };
    }
    const normalizedModelId = normalizeSelectedModelId(modelId);
    this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.SELECTED_MODEL, normalizedModelId);
    this.events.onSelectedModelChanged?.(normalizedModelId);
    return { success: true, model: normalizedModelId };
  }

  /**
   * Read and normalize persisted per-provider model overrides.
   * @returns Map of provider key to OpenRouter model ID.
   */
  getProviderModelOverrides(): Record<string, string> {
    const raw = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES);
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
    }
    const normalized = normalizeProviderOverrides(parsed);
    const serializedNormalized = JSON.stringify(normalized);
    if (raw !== serializedNormalized) {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES, serializedNormalized);
    }
    return normalized;
  }

  /**
   * Persist a full map of provider model overrides.
   * @param overrides - Candidate override map.
   * @returns Normalized persisted overrides.
   */
  setProviderModelOverrides(overrides: Record<string, string>): Record<string, string> {
    const normalized = normalizeProviderOverrides(overrides);
    this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.PROVIDER_MODEL_OVERRIDES, JSON.stringify(normalized));
    return normalized;
  }

  /**
   * Set or clear one provider's model override and notify listeners on success.
   * @param providerKey - Provider key (e.g. 'openai' or 'free').
   * @param modelId - OpenRouter model ID, or null/empty to clear.
   * @returns Result payload with updated overrides.
   */
  setProviderModelOverride(
    providerKey: unknown,
    modelId: string | null | undefined
  ): { success: boolean; overrides?: Record<string, string>; error?: string } {
    const key = String(providerKey || '').trim().toLowerCase();
    if (!PROVIDER_OVERRIDE_KEYS.includes(key)) {
      return { success: false, error: 'Invalid provider key' };
    }

    const overrides = this.getProviderModelOverrides();
    if (modelId == null || modelId === '') {
      delete overrides[key];
      const persisted = this.setProviderModelOverrides(overrides);
      this.events.onOverridesChanged?.(persisted);
      return { success: true, overrides: persisted };
    }

    if (typeof modelId !== 'string' || modelId.trim().length === 0) {
      return { success: false, error: 'Invalid model id' };
    }

    overrides[key] = modelId.trim();
    const persisted = this.setProviderModelOverrides(overrides);
    this.events.onOverridesChanged?.(persisted);
    return { success: true, overrides: persisted };
  }

  /**
   * Return combined LLM settings for the settings modal and renderer.
   * @returns Selected model, overrides, sampling parameters, and key status.
   */
  getLlmSettings(): OpenRouterLlmSettings {
    const selectedModel = this.getSelectedModel();
    const temperature = parseNumberSetting(
      this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.TEMPERATURE),
      OPENROUTER_DEFAULTS.TEMPERATURE
    );
    const maxTokens = parseNumberSetting(
      this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.MAX_TOKENS),
      OPENROUTER_DEFAULTS.MAX_TOKENS
    );

    return {
      selectedModel,
      providerModelOverrides: this.getProviderModelOverrides(),
      temperature,
      maxTokens,
      ...this.getKeyStatus()
    };
  }

  /**
   * Update numeric LLM sampling parameters in settings storage.
   * @param params - Optional temperature and maxTokens values.
   * @returns Persisted parameter values.
   */
  setLlmParams(params: { temperature?: unknown; maxTokens?: unknown } = {}): {
    success: true;
    temperature: number;
    maxTokens: number;
  } {
    if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.TEMPERATURE, String(params.temperature));
    }
    if (typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens)) {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.MAX_TOKENS, String(params.maxTokens));
    }

    return {
      success: true,
      temperature: parseNumberSetting(
        this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.TEMPERATURE),
        OPENROUTER_DEFAULTS.TEMPERATURE
      ),
      maxTokens: parseNumberSetting(
        this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.MAX_TOKENS),
        OPENROUTER_DEFAULTS.MAX_TOKENS
      )
    };
  }

  /**
   * Determine whether the cached OpenRouter model catalog or pricing cache is missing or older than the TTL.
   * @param ttlMs - Staleness threshold in milliseconds.
   * @returns True when a catalog or pricing refresh is needed.
   */
  isCatalogStale(ttlMs: number): boolean {
    const hasApiKey = Boolean(this.resolveApiKeyWithSource().apiKey);
    const pricingStale = !Number.isFinite(this.pricingCache.updatedAt)
      || this.pricingCache.updatedAt <= 0
      || this.now() - this.pricingCache.updatedAt >= ttlMs;

    if (!hasApiKey) {
      return pricingStale;
    }
    if (this.dynamicRoutingState.source !== 'api') {
      return true;
    }
    if (this.dynamicRoutingState.availableModelIds.length === 0) {
      return true;
    }
    if (!Number.isFinite(this.dynamicRoutingState.updatedAt) || this.dynamicRoutingState.updatedAt <= 0) {
      return true;
    }
    return this.now() - this.dynamicRoutingState.updatedAt >= ttlMs || this.pricingCache.updatedAt <= 0;
  }

  /**
   * Look up cached per-token USD pricing for a provider and model identifier.
   * @param providerId Provider identifier.
   * @param modelId Model identifier as executed.
   * @param presetId Optional OpenAI-compatible preset identifier.
   * @returns Matching ModelPricingEntry or null when unavailable.
   */
  lookupModelPricing(providerId: string, modelId: string, presetId?: string): ModelPricingEntry | null {
    const candidates = resolveOpenRouterPricingKeys(providerId, modelId, presetId);
    for (const candidate of candidates) {
      const entry = this.pricingCache.prices[candidate];
      if (entry) {
        return entry;
      }
    }
    return null;
  }

  /**
   * Determine whether cached global-settings.json is missing or older than the TTL.
   * @param ttlMs - Staleness threshold in milliseconds.
   * @returns True when global settings should be re-downloaded.
   */
  isGlobalSettingsStale(ttlMs: number): boolean {
    const filePath = path.join(this.userDataPath, GLOBAL_SETTINGS_FILE_NAME);
    if (!fs.existsSync(filePath)) {
      return true;
    }
    const rawUpdatedAt = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.GLOBAL_SETTINGS_UPDATED_AT);
    const updatedAt = rawUpdatedAt ? Number(rawUpdatedAt) : NaN;
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) {
      return true;
    }
    return this.now() - updatedAt >= ttlMs;
  }

  /**
   * Refresh the OpenRouter model catalog, prune stale overrides, and notify listeners.
   * Preserves the last known catalog when a refresh fails (stale-while-revalidate).
   * @returns Updated dynamic routing state.
   */
  async refreshDynamicRouting(): Promise<OpenRouterDynamicRoutingState> {
    const { apiKey } = this.resolveApiKeyWithSource();
    const nextState = await this.prewarmProviderSelections(apiKey);
    const hasCachedApiCatalog = this.dynamicRoutingState.source === 'api'
      && this.dynamicRoutingState.availableModelIds.length > 0;

    if (nextState.source === 'api' && nextState.availableModelIds.length > 0) {
      this.dynamicRoutingState = nextState;
      this.persistDynamicRoutingCache(nextState);
      this.pruneStaleOverrides();
      this.events.onCatalogChanged?.(this.getProviderModelCatalog());
      this.logger.info('[OpenRouterManager] Dynamic routing prewarm source:', nextState.source);
      return nextState;
    }

    if (nextState.source === 'error' && hasCachedApiCatalog) {
      this.dynamicRoutingState = {
        ...this.dynamicRoutingState,
        lastError: nextState.lastError
      };
      this.logger.warn('[OpenRouterManager] Dynamic routing prewarm failed; keeping cached catalog:', nextState.lastError);
      return this.dynamicRoutingState;
    }

    this.dynamicRoutingState = nextState;
    this.events.onCatalogChanged?.(this.getProviderModelCatalog());

    if (nextState.source === 'error') {
      this.logger.warn('[OpenRouterManager] Dynamic routing prewarm failed:', nextState.lastError);
    } else {
      this.logger.info('[OpenRouterManager] Dynamic routing prewarm source:', nextState.source);
    }

    return nextState;
  }

  /**
   * Return the current dynamic model catalog snapshot for renderer menus.
   * @returns Catalog source, timestamp, and grouped model entries.
   */
  getProviderModelCatalog(): ProviderModelCatalogPayload {
    return {
      source: this.dynamicRoutingState.source,
      updatedAt: this.dynamicRoutingState.updatedAt,
      modelCatalog: this.dynamicRoutingState.modelCatalog
    };
  }

  /**
   * Collect all OpenRouter model IDs whose cached architecture metadata declares video input modality.
   * @returns {string[]}
   */
  getVideoCapableModelIds(): string[] {
    const result = new Set<string>();
    const catalog = this.dynamicRoutingState.modelCatalog;
    const allEntries: OpenRouterModelCatalogEntry[] = [
      ...Object.values(catalog.providers).flat(),
      ...catalog.free
    ];
    for (const entry of allEntries) {
      if (Array.isArray(entry.inputModalities) && entry.inputModalities.includes('video')) {
        result.add(entry.id);
      }
    }
    return Array.from(result);
  }

  /**
   * Check whether a given OpenRouter model ID supports native video input.
   * @param {string} modelId - OpenRouter model identifier.
   * @returns {boolean}
   */
  isVideoCapableModel(modelId: string): boolean {
    return supportsNativeVideoModel('openrouter', modelId, this.getVideoCapableModelIds());
  }

  /**
   * Return the packaged global settings URL from build/resources config, if present.
   * @returns Resolved URL string or empty string.
   */
  getPackagedGlobalSettingsUrl(): string {
    for (const candidatePath of this.getResourceCandidatePaths(GLOBAL_SETTINGS_CONFIG_FILE_NAME)) {
      const parsed = this.readJsonFile<{ globalSettingsUrl?: unknown }>(candidatePath);
      const url = parsed?.globalSettingsUrl;
      if (typeof url === 'string' && url.trim().length > 0) {
        return url.trim();
      }
    }
    return '';
  }

  /**
   * Download the global settings JSON file and cache it under userDataPath.
   * @returns True if downloaded and saved successfully.
   */
  async downloadGlobalSettings(): Promise<boolean> {
    let url = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.GLOBAL_SETTINGS_URL);
    if (!url || url.trim().length === 0) {
      url = this.getPackagedGlobalSettingsUrl();
    }

    if (!url || url.trim().length === 0) {
      this.logger.info('[GlobalSettings] No global settings URL configured. Skipping download.');
      return false;
    }

    this.logger.info(`[GlobalSettings] Downloading global settings from: ${url}`);
    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        signal: AbortSignal.timeout(3000),
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache'
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      if (!data || typeof data !== 'object') {
        throw new Error('Downloaded content is not a valid JSON object');
      }

      const filePath = path.join(this.userDataPath, GLOBAL_SETTINGS_FILE_NAME);
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.GLOBAL_SETTINGS_UPDATED_AT, String(this.now()));
      this.logger.info('[GlobalSettings] Global settings downloaded and updated successfully.');
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error('[GlobalSettings] Failed to download global settings:', message);
      return false;
    }
  }

  /**
   * Resolve the default OpenRouter model for a provider key from cached global settings.
   * @param providerKey - Provider key (e.g. 'google', 'openai', 'free').
   * @param options - Optional reasoning effort options or string.
   * @returns Resolved model ID or null.
   */
  getGlobalDefaultModel(
    providerKey: string,
    options: RouteOptions | string = {}
  ): string | null {
    const filePath = path.join(this.userDataPath, GLOBAL_SETTINGS_FILE_NAME);
    const data = this.readJsonFile<Record<string, unknown>>(filePath);
    if (!data) return null;

    const effortStr = typeof options === 'string'
      ? options
      : (options?.reasoningEffort || '');
    const isReasoningActive = typeof effortStr === 'string'
      && effortStr.trim().length > 0
      && effortStr.trim().toLowerCase() !== 'none';

    if (isReasoningActive && data.reasoning_models && typeof data.reasoning_models === 'object') {
      const reasoningModels = data.reasoning_models as Record<string, unknown>;
      const reasoningModelId = reasoningModels[providerKey];
      if (typeof reasoningModelId === 'string' && reasoningModelId.trim().length > 0) {
        return reasoningModelId.trim();
      }
    }

    const defaultModels = (data.default_models && typeof data.default_models === 'object'
      ? data.default_models
      : data) as Record<string, unknown>;
    const modelId = defaultModels[providerKey];
    if (typeof modelId === 'string' && modelId.trim().length > 0) {
      return modelId.trim();
    }

    return null;
  }

  /**
   * Resolve a task-specific OpenRouter model ID from cached global settings.
   * @param taskKey - Task key (e.g. 'title_generation', 'audio_transcription').
   * @returns Resolved model ID or null.
   */
  getGlobalTaskModel(taskKey: string): string | null {
    const filePath = path.join(this.userDataPath, GLOBAL_SETTINGS_FILE_NAME);
    const data = this.readJsonFile<{ task_models?: Record<string, unknown> }>(filePath);
    const taskModels = data?.task_models;
    if (!taskModels || typeof taskModels !== 'object') return null;

    const modelId = taskModels[taskKey];
    return typeof modelId === 'string' && modelId.trim().length > 0
      ? modelId.trim()
      : null;
  }

  /**
   * Resolve a provider-specific title-generation model ID for direct BYOK providers from cached global settings.
   * @param providerId - Direct BYOK provider identifier ('openai' | 'anthropic' | 'google').
   * @returns Provider-native model ID (without vendor prefix) or null.
   */
  getGlobalDirectTitleModel(providerId: 'openai' | 'anthropic' | 'google'): string | null {
    const filePath = path.join(this.userDataPath, GLOBAL_SETTINGS_FILE_NAME);
    const data = this.readJsonFile<{
      task_models?: { title_generation_by_provider?: Record<string, unknown> };
      default_models?: Record<string, unknown>;
    }>(filePath);
    if (!data || typeof data !== 'object') return null;

    const byProvider = data.task_models?.title_generation_by_provider;
    const rawFromTask = byProvider && typeof byProvider === 'object' ? byProvider[providerId] : null;
    const rawFromDefault = data.default_models && typeof data.default_models === 'object'
      ? data.default_models[providerId]
      : null;
    const candidate = typeof rawFromTask === 'string' && rawFromTask.trim().length > 0
      ? rawFromTask.trim()
      : (typeof rawFromDefault === 'string' && rawFromDefault.trim().length > 0 ? rawFromDefault.trim() : null);

    if (!candidate) {
      return null;
    }

    const prefix = `${providerId}/`;
    return candidate.startsWith(prefix) ? candidate.slice(prefix.length).trim() : candidate;
  }

  /**
   * Build the typed routing dependency adapter required by AiExecutionEngine.
   * @returns Routing dependency implementation.
   */
  getRoutingDeps(): AiExecutionRoutingDeps {
    return {
      normalizeLegacyModelId: (modelId) => normalizeSelectedModelId(modelId),
      normalizeProvider: (providerRaw) => normalizeProvider(providerRaw) || null,
      getProviderOverrides: () => this.getProviderModelOverrides(),
      getGlobalDefaultModel: (providerKey, options) => this.getGlobalDefaultModel(providerKey, options)
    };
  }

  private setOAuthLastError(message: string): void {
    this.settingsStore.setSetting(
      OPENROUTER_SETTINGS_KEYS.OPENROUTER_OAUTH_LAST_ERROR,
      message ? String(message) : ''
    );
  }

  private getResourceCandidatePaths(fileName: string): string[] {
    if (this.isPackaged) {
      return [path.join(this.resourcesPath, fileName)];
    }
    return [path.join(this.cwd, 'build', fileName)];
  }

  private readJsonFile<T>(filePath: string): T | null {
    try {
      if (!fs.existsSync(filePath)) return null;
      const content = fs.readFileSync(filePath, 'utf-8');
      const parsed: unknown = JSON.parse(content);
      return parsed && typeof parsed === 'object' ? (parsed as T) : null;
    } catch {
      return null;
    }
  }

  private hydrateDynamicRoutingCache(): void {
    const raw = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.MODEL_CATALOG_CACHE);
    if (!raw || typeof raw !== 'string') return;
    try {
      const parsed = JSON.parse(raw) as Partial<OpenRouterDynamicRoutingState> | null;
      if (!parsed || typeof parsed !== 'object') return;
      if (parsed.source !== 'api' || !Array.isArray(parsed.availableModelIds) || parsed.availableModelIds.length === 0) {
        return;
      }
      if (!parsed.modelCatalog || typeof parsed.modelCatalog !== 'object') return;
      if (typeof parsed.updatedAt !== 'number' || !Number.isFinite(parsed.updatedAt) || parsed.updatedAt <= 0) {
        return;
      }
      this.dynamicRoutingState = {
        source: 'api',
        freePrimary: typeof parsed.freePrimary === 'string' ? parsed.freePrimary : null,
        freeFallback: typeof parsed.freeFallback === 'string' ? parsed.freeFallback : null,
        modelCatalog: {
          providers: parsed.modelCatalog.providers && typeof parsed.modelCatalog.providers === 'object'
            ? parsed.modelCatalog.providers
            : {},
          free: Array.isArray(parsed.modelCatalog.free) ? parsed.modelCatalog.free : []
        },
        availableModelIds: parsed.availableModelIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
        providerSelections: parsed.providerSelections && typeof parsed.providerSelections === 'object'
          ? parsed.providerSelections
          : {},
        updatedAt: parsed.updatedAt,
        lastError: ''
      };
    } catch {
      this.logger.warn('[OpenRouterManager] Failed to parse persisted model catalog cache.');
    }
  }

  private persistDynamicRoutingCache(state: OpenRouterDynamicRoutingState): void {
    try {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.MODEL_CATALOG_CACHE, JSON.stringify(state));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[OpenRouterManager] Failed to persist model catalog cache:', message);
    }
  }

  private hydratePricingCache(): void {
    const raw = this.settingsStore.getSetting(OPENROUTER_SETTINGS_KEYS.MODEL_PRICING_CACHE);
    if (!raw || typeof raw !== 'string') return;
    try {
      const parsed = JSON.parse(raw) as Partial<ModelPricingCacheState> | null;
      if (!parsed || typeof parsed !== 'object') return;
      if (typeof parsed.updatedAt !== 'number' || !Number.isFinite(parsed.updatedAt) || parsed.updatedAt <= 0) {
        return;
      }
      if (!parsed.prices || typeof parsed.prices !== 'object' || Array.isArray(parsed.prices)) {
        return;
      }
      this.pricingCache = {
        updatedAt: parsed.updatedAt,
        prices: parsed.prices
      };
    } catch {
      this.logger.warn('[OpenRouterManager] Failed to parse persisted model pricing cache.');
    }
  }

  private persistPricingCache(cache: ModelPricingCacheState): void {
    try {
      this.settingsStore.setSetting(OPENROUTER_SETTINGS_KEYS.MODEL_PRICING_CACHE, JSON.stringify(cache));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[OpenRouterManager] Failed to persist model pricing cache:', message);
    }
  }

  private updatePricingCacheFromModels(models: RawOpenRouterModel[]): void {
    const prices = buildModelPricingMap(models);
    const nextCache: ModelPricingCacheState = {
      updatedAt: this.now(),
      prices: Object.keys(prices).length > 0 ? prices : this.pricingCache.prices
    };
    this.pricingCache = nextCache;
    this.persistPricingCache(nextCache);
  }

  private async refreshPublicPricingCache(): Promise<void> {
    try {
      const response = await this.fetchFn(MODELS_URL, {
        method: 'GET',
        signal: AbortSignal.timeout(3000),
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        return;
      }

      const payload = (await response.json()) as { data?: unknown };
      const models = Array.isArray(payload?.data) ? (payload.data as RawOpenRouterModel[]) : [];
      this.updatePricingCacheFromModels(models);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn('[OpenRouterManager] Public pricing cache refresh failed:', message);
    }
  }

  private pruneStaleOverrides(): void {
    if (this.dynamicRoutingState.source !== 'api') return;
    const availableModelIds = new Set(this.dynamicRoutingState.availableModelIds);
    if (availableModelIds.size === 0) return;

    const overrides = this.getProviderModelOverrides();
    const pruned: PrunedProviderOverride[] = [];
    const next: Record<string, string> = { ...overrides };

    for (const [key, modelId] of Object.entries(overrides)) {
      if (!modelId.trim() || availableModelIds.has(modelId)) continue;
      delete next[key];
      pruned.push({ providerKey: key, previousModelId: modelId });
    }

    if (pruned.length === 0) return;
    const persisted = this.setProviderModelOverrides(next);
    this.events.onOverridesChanged?.(persisted);
    this.events.onStaleOverridesPruned?.(pruned);
  }

  private async prewarmProviderSelections(apiKey: string | null): Promise<OpenRouterDynamicRoutingState> {
    if (!apiKey) {
      await this.refreshPublicPricingCache();
      return {
        source: 'missing-key',
        freePrimary: null,
        freeFallback: null,
        modelCatalog: { providers: {}, free: [] },
        availableModelIds: [],
        providerSelections: {},
        updatedAt: this.now(),
        lastError: ''
      };
    }

    try {
      const response = await this.fetchFn(MODELS_URL, {
        method: 'GET',
        signal: AbortSignal.timeout(3000),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(text || `Failed to fetch OpenRouter models (${response.status})`);
      }

      const payload = (await response.json()) as { data?: unknown };
      const models = Array.isArray(payload?.data) ? (payload.data as RawOpenRouterModel[]) : [];
      this.updatePricingCacheFromModels(models);
      const freeCandidates = models.filter((model) => isFreeByCompletion(model));
      const freePick = pickFreePrimaryFallback(rankFreeByContext(freeCandidates));

      return {
        source: 'api',
        freePrimary: freePick.primary,
        freeFallback: freePick.fallback,
        modelCatalog: {
          providers: buildProviderModelCatalog(models),
          free: buildFreeModelCatalog(models)
        },
        availableModelIds: collectAvailableModelIds(models),
        providerSelections: buildProviderSelections(models),
        updatedAt: this.now(),
        lastError: ''
      };
    } catch (error) {
      return {
        source: 'error',
        freePrimary: null,
        freeFallback: null,
        modelCatalog: { providers: {}, free: [] },
        availableModelIds: [],
        providerSelections: {},
        updatedAt: this.now(),
        lastError: error instanceof Error ? error.message : 'Failed to prewarm provider models.'
      };
    }
  }

  private async exchangeCodeForKey(code: string, codeVerifier: string): Promise<string> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), EXCHANGE_TIMEOUT_MS);

    try {
      const response = await this.fetchFn(OPENROUTER_EXCHANGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          code_verifier: codeVerifier,
          code_challenge_method: 'S256'
        }),
        signal: controller.signal
      });

      const raw = await response.text();
      let payload: unknown = null;
      if (raw) {
        try {
          payload = JSON.parse(raw);
        } catch {
          payload = raw.trim();
        }
      }

      if (!response.ok) {
        const reason = extractOAuthErrorMessage(payload) || `HTTP ${response.status}`;
        throw makeOAuthError(`OpenRouter OAuth exchange failed: ${reason}`, 'exchange_failed');
      }

      const apiKey = extractOAuthApiKey(payload);
      if (!apiKey) {
        throw makeOAuthError('OpenRouter OAuth exchange succeeded but no API key was returned.', 'missing_api_key');
      }

      return apiKey;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw makeOAuthError('OpenRouter OAuth exchange timed out.', 'exchange_timeout');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private createOAuthFlowSession(options: { timeoutMs: number; scope: string }): OAuthFlowSession {
    const { verifier, challenge } = createPkcePair();
    const expectedState = base64UrlEncode(crypto.randomBytes(24));

    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let server: http.Server | null = null;
    let callbackUrl: string | null = null;
    let settleResolve: ((value: { success: true; apiKey: string }) => void) | null = null;
    let settleReject: ((reason: Error) => void) | null = null;

    const finalize = (error: Error | null, apiKey?: string): void => {
      if (done) return;
      done = true;

      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (server) {
        server.close();
        server = null;
      }

      if (error) {
        settleReject?.(error);
      } else if (apiKey) {
        settleResolve?.({ success: true, apiKey });
      }
    };

    const promise = new Promise<{ success: true; apiKey: string }>((resolve, reject) => {
      settleResolve = resolve;
      settleReject = reject;

      server = this.createHttpServer((request, response) => {
        if (!callbackUrl) {
          writeOAuthHtmlResponse(response, 503, 'ActionSight', 'OAuth callback is not ready yet.');
          return;
        }

        const requestUrl = new URL(request.url || '/', callbackUrl);
        if (request.method !== 'GET' || requestUrl.pathname !== CALLBACK_PATH) {
          writeOAuthHtmlResponse(response, 404, 'Not Found', 'Unexpected callback URL.');
          return;
        }

        const returnedState = requestUrl.searchParams.get('state');
        const oauthError = requestUrl.searchParams.get('error');
        const oauthErrorDescription = requestUrl.searchParams.get('error_description');
        const authCode = requestUrl.searchParams.get('code');

        if (returnedState !== expectedState) {
          writeOAuthHtmlResponse(response, 400, 'Authentication failed', 'Invalid OAuth state.');
          finalize(makeOAuthError('OpenRouter OAuth state validation failed.', 'invalid_state'));
          return;
        }

        if (oauthError) {
          writeOAuthHtmlResponse(response, 400, 'Authentication cancelled', 'OpenRouter returned an authentication error.');
          finalize(makeOAuthError(`OpenRouter OAuth failed: ${oauthErrorDescription || oauthError}`, 'oauth_error'));
          return;
        }

        if (!authCode) {
          writeOAuthHtmlResponse(response, 400, 'Authentication failed', 'Missing OAuth code.');
          finalize(makeOAuthError('OpenRouter OAuth callback is missing code.', 'missing_code'));
          return;
        }

        writeOAuthHtmlResponse(response, 200, 'Authentication complete', 'Returning to ActionSight...');
        void this.exchangeCodeForKey(authCode, verifier)
          .then((apiKey) => finalize(null, apiKey))
          .catch((error: unknown) => finalize(error instanceof Error ? error : new Error(String(error))));
      });

      server.once('error', (error: CodedError) => {
        if (error.code === 'EADDRINUSE') {
          finalize(
            makeOAuthError(
              `OpenRouter OAuth callback requires port ${CALLBACK_PORT}, but it is already in use.`,
              'server_port_in_use'
            )
          );
          return;
        }
        finalize(makeOAuthError(`OpenRouter OAuth server error: ${error.message}`, 'server_error'));
      });

      server.listen(CALLBACK_PORT, CALLBACK_HOST, () => {
        const address = server?.address();
        if (!address || typeof address !== 'object') {
          finalize(makeOAuthError('OpenRouter OAuth callback server failed to start.', 'server_bind_failed'));
          return;
        }

        callbackUrl = `http://${CALLBACK_HOST}:${CALLBACK_PORT}${CALLBACK_PATH}`;
        const authUrl = new URL(OPENROUTER_OAUTH_URL);
        authUrl.searchParams.set('callback_url', callbackUrl);
        authUrl.searchParams.set('code_challenge', challenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('state', expectedState);
        if (options.scope) {
          authUrl.searchParams.set('scope', options.scope);
        }

        timer = setTimeout(() => {
          finalize(makeOAuthError('OpenRouter OAuth login timed out.', 'oauth_timeout'));
        }, options.timeoutMs);

        void this.openExternal(authUrl.toString()).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          finalize(makeOAuthError(`Failed to open browser for OpenRouter OAuth: ${message}`, 'open_browser_failed'));
        });
      });
    });

    return {
      promise,
      cancel: () => finalize(makeOAuthError('OpenRouter OAuth login canceled.', 'oauth_canceled'))
    };
  }
}

/**
 * Create an OpenRouterManager instance.
 * @param deps - Injected adapters and environment configuration.
 * @returns Configured OpenRouterManager.
 */
export function createOpenRouterManager(deps: OpenRouterManagerDeps): OpenRouterManager {
  return new OpenRouterManager(deps);
}
