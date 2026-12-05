import {
  buildOpenAiCompatibleModelsUrl,
  normalizeOpenAiCompatibleBaseUrl,
  stripOpenAiCompatiblePrefix
} from '../src/shared/openai-compatible';

export const OPENAI_COMPATIBLE_SETTINGS_KEYS = {
  BASE_URL: 'openai_compatible_base_url',
  API_KEY: 'openai_compatible_api_key',
  MODEL: 'openai_compatible_model'
} as const;

export interface OpenAiCompatibleSettingsStore {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
}

export interface OpenAiCompatibleSecretStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export interface OpenAiCompatibleHttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type OpenAiCompatibleFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; signal?: AbortSignal }
) => Promise<OpenAiCompatibleHttpResponse>;

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  hasApiKey: boolean;
  model: string;
  encryptionAvailable: boolean;
}

export interface OpenAiCompatibleEndpoint {
  baseUrl: string;
  apiKey: string;
}

export interface OpenAiCompatibleConfigPatch {
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
}

export interface OpenAiCompatibleConfigResult {
  success: boolean;
  config?: OpenAiCompatibleConfig;
  error?: string;
}

export interface OpenAiCompatibleModelsResult {
  success: boolean;
  models?: string[];
  error?: string;
}

export interface OpenAiCompatibleLogger {
  warn(message: string, ...rest: unknown[]): void;
}

export interface OpenAiCompatibleManagerDeps {
  settingsStore: OpenAiCompatibleSettingsStore;
  secretStorage: OpenAiCompatibleSecretStorage;
  fetchFn: OpenAiCompatibleFetch;
  logger?: OpenAiCompatibleLogger;
  events?: {
    onConfigChanged?: (config: OpenAiCompatibleConfig) => void;
  };
  timeoutMs?: number;
}

/**
 * Extract a model identifier from one discovery payload entry.
 * @param entry - Entry from a `data` or `models` array.
 * @returns Model identifier, or empty string when the entry is unusable.
 */
function readModelEntryId(entry: unknown): string {
  if (typeof entry === 'string') {
    return entry.trim();
  }
  if (!entry || typeof entry !== 'object') {
    return '';
  }

  const record = entry as Record<string, unknown>;
  const candidate = record.id ?? record.name ?? record.model;
  return typeof candidate === 'string' ? candidate.trim() : '';
}

/**
 * Extract and sort model identifiers from an OpenAI-compatible `/models` payload.
 * @param payload - Parsed JSON payload from the endpoint.
 * @returns Sorted, deduplicated model identifiers.
 */
export function extractModelIdsFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }

  const record = payload as Record<string, unknown>;
  const rawList = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];

  const ids = rawList
    .map((entry) => readModelEntryId(entry))
    .filter((id) => id.length > 0);

  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
}

/**
 * Parse a JSON response body without throwing on malformed payloads.
 * @param text - Raw response text.
 * @returns Parsed value, or null when the body is not JSON.
 */
function parseJsonBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Deep main-process module owning generic OpenAI-compatible endpoint settings,
 * encrypted API key storage, and model discovery for local or hosted servers.
 */
export class OpenAiCompatibleManager {
  private readonly settingsStore: OpenAiCompatibleSettingsStore;
  private readonly secretStorage: OpenAiCompatibleSecretStorage;
  private readonly fetchFn: OpenAiCompatibleFetch;
  private readonly logger: OpenAiCompatibleLogger | null;
  private readonly events: OpenAiCompatibleManagerDeps['events'];
  private readonly timeoutMs: number;

  /**
   * Construct the manager behind injected settings, secret storage, and HTTP adapters.
   * @param deps - Injected dependencies.
   */
  constructor(deps: OpenAiCompatibleManagerDeps) {
    this.settingsStore = deps.settingsStore;
    this.secretStorage = deps.secretStorage;
    this.fetchFn = deps.fetchFn;
    this.logger = deps.logger ?? null;
    this.events = deps.events;
    this.timeoutMs = deps.timeoutMs ?? 15000;
  }

  /**
   * Return whether OS-level credential encryption is available.
   * @returns True when secret storage can encrypt strings.
   */
  isEncryptionAvailable(): boolean {
    return this.secretStorage.isEncryptionAvailable();
  }

  /**
   * Read the persisted endpoint configuration without exposing the API key.
   * @returns Configured base URL, model, and API key presence.
   */
  getConfig(): OpenAiCompatibleConfig {
    const baseUrl = normalizeOpenAiCompatibleBaseUrl(this.settingsStore.getSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.BASE_URL));
    const model = stripOpenAiCompatiblePrefix(this.settingsStore.getSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.MODEL));
    const storedKey = this.settingsStore.getSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.API_KEY);

    return {
      baseUrl,
      hasApiKey: Boolean(storedKey),
      model,
      encryptionAvailable: this.isEncryptionAvailable()
    };
  }

  /**
   * Decrypt and return the stored endpoint API key, if any.
   * @returns Decrypted API key or null.
   */
  getApiKey(): string | null {
    const encrypted = this.settingsStore.getSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.API_KEY);
    if (!encrypted) {
      return null;
    }
    if (!this.isEncryptionAvailable()) {
      return null;
    }

    try {
      return this.secretStorage.decryptString(Buffer.from(encrypted, 'base64'));
    } catch (error) {
      this.logger?.warn('[OpenAiCompatible] Failed to decrypt stored API key.', error);
      return null;
    }
  }

  /**
   * Resolve the endpoint used for inference requests.
   * @returns Base URL plus optional API key, or null when no base URL is configured.
   */
  getEndpoint(): OpenAiCompatibleEndpoint | null {
    const { baseUrl } = this.getConfig();
    if (!baseUrl) {
      return null;
    }
    return { baseUrl, apiKey: this.getApiKey() ?? '' };
  }

  /**
   * Persist endpoint configuration, keeping stored values for omitted fields.
   * @param patch - Optional base URL, API key, and model updates.
   * @returns Result payload with the normalized configuration.
   */
  setConfig(patch: OpenAiCompatibleConfigPatch = {}): OpenAiCompatibleConfigResult {
    if (patch.baseUrl !== undefined) {
      const rawBaseUrl = typeof patch.baseUrl === 'string' ? patch.baseUrl.trim() : '';
      const normalized = normalizeOpenAiCompatibleBaseUrl(rawBaseUrl);
      if (rawBaseUrl && !normalized) {
        return { success: false, error: 'Enter a valid http:// or https:// base URL.' };
      }
      this.settingsStore.setSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.BASE_URL, normalized);
    }

    if (patch.model !== undefined) {
      this.settingsStore.setSetting(
        OPENAI_COMPATIBLE_SETTINGS_KEYS.MODEL,
        stripOpenAiCompatiblePrefix(patch.model)
      );
    }

    if (patch.apiKey !== undefined) {
      const keyResult = this.saveApiKey(patch.apiKey);
      if (!keyResult.success) {
        return { success: false, error: keyResult.error };
      }
    }

    const config = this.getConfig();
    this.events?.onConfigChanged?.(config);
    return { success: true, config };
  }

  /**
   * Encrypt and store the endpoint API key, or clear it when empty.
   * @param rawKey - Plaintext API key, or empty/null to clear.
   * @returns Result payload indicating success.
   */
  saveApiKey(rawKey: unknown): { success: boolean; error?: string } {
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key) {
      this.settingsStore.setSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.API_KEY, '');
      return { success: true };
    }

    if (!this.isEncryptionAvailable()) {
      return { success: false, error: 'Encryption is not available on this system.' };
    }

    const encrypted = this.secretStorage.encryptString(key);
    this.settingsStore.setSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.API_KEY, encrypted.toString('base64'));
    return { success: true };
  }

  /**
   * Remove the stored endpoint API key.
   * @returns Result payload with the updated configuration.
   */
  clearApiKey(): OpenAiCompatibleConfigResult {
    this.settingsStore.setSetting(OPENAI_COMPATIBLE_SETTINGS_KEYS.API_KEY, '');
    const config = this.getConfig();
    this.events?.onConfigChanged?.(config);
    return { success: true, config };
  }

  /**
   * Discover the model identifiers exposed by the configured endpoint.
   * @returns Sorted model identifiers or a descriptive error.
   */
  async listModels(): Promise<OpenAiCompatibleModelsResult> {
    const endpoint = this.getEndpoint();
    if (!endpoint) {
      return { success: false, error: 'Set a base URL before loading models.' };
    }

    const url = buildOpenAiCompatibleModelsUrl(endpoint.baseUrl);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (endpoint.apiKey) {
      headers.Authorization = `Bearer ${endpoint.apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(url, { method: 'GET', headers, signal: controller.signal });
      const body = await response.text();

      if (!response.ok) {
        const detail = body.trim().slice(0, 200);
        return {
          success: false,
          error: `Endpoint returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`
        };
      }

      const models = extractModelIdsFromPayload(parseJsonBody(body));
      if (models.length === 0) {
        return { success: false, error: 'The endpoint did not report any models. Enter the model name manually.' };
      }

      return { success: true, models };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const friendly = controller.signal.aborted
        ? `The endpoint did not respond within ${Math.round(this.timeoutMs / 1000)} seconds.`
        : `Could not reach the endpoint: ${message}`;
      this.logger?.warn('[OpenAiCompatible] Model discovery failed.', message);
      return { success: false, error: friendly };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Create a generic OpenAI-compatible endpoint manager.
 * @param deps - Injected dependencies.
 * @returns Configured manager instance.
 */
export function createOpenAiCompatibleManager(deps: OpenAiCompatibleManagerDeps): OpenAiCompatibleManager {
  return new OpenAiCompatibleManager(deps);
}
