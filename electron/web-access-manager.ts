import { tool } from 'ai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isOpenAiCompatibleModelId } from '../src/shared/openai-compatible-presets';
import type {
  SearchOrchestratorAdapter,
  WebFetchToolFactoryContext
} from './ai-execution';
import type { ProviderMessage, ProviderStreamResult } from './ai-provider-adapters';
import type { SettingsStoreAdapter } from './openrouter-manager';
import {
  buildPageSnapshotScript,
  classifyPage,
  extractReadableDocument,
  fetchYouTubeTranscript,
  formatTranscriptAsMarkdown,
  isNonHtmlContentType,
  isNonHtmlMediaUrl,
  isUrlAllowedForWebFetch,
  MAX_MARKDOWN_CHARS,
  retrieveYouTubeVideoId,
  type PageSnapshot
} from './web-html-extractor';

export const DEFAULT_MAX_FETCH_USES = 3;
export const DEFAULT_CACHE_SIZE = 50;
export const CACHE_DIR_NAME = 'web-fetch-cache';
export const PAGE_LOAD_TIMEOUT_MS = 15000;
export const PAGE_SETTLE_DELAY_MS = 1200;
export const WEB_SEARCH_EVAL_SETTING_KEY = 'openrouter_web_search_eval_strategy';

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const INTERACTIVE_TIMEOUT_MS = 5 * 60 * 1000;
const INTERACTIVE_POLL_MS = 2500;
const WEB_SEARCH_EVAL_DEFAULT = 'same_model';

export interface WebAccessLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface WebContentsSessionLike {
  setPermissionCheckHandler?: (handler: (webContents: unknown, permission: string) => boolean) => void;
  setDevicePermissionHandler?: (handler: () => boolean) => void;
}

export interface WebContentsLike {
  session?: WebContentsSessionLike;
  getUserAgent?: () => string;
  setUserAgent?: (ua: string) => void;
  getURL?: () => string;
  setWindowOpenHandler?: (handler: (details: { url: string }) => { action: 'allow' | 'deny'; overrideBrowserWindowOptions?: Record<string, unknown> }) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<PageSnapshot>;
}

export interface BrowserWindowLike {
  webContents: WebContentsLike;
  isDestroyed: () => boolean;
  destroy: () => void;
  show: () => void;
  focus: () => void;
  loadURL: (url: string) => Promise<void>;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface MediaVisionParams {
  apiKey?: string | null;
  chatGptAccessToken?: string | null;
  model: string;
  costQualityTradeoff?: number;
  allowedModels?: string[] | null;
  promptText: string;
  attachments: unknown[];
  enableWebSearch: boolean;
  injectDateSystemMessage: boolean;
}

export interface WebFetchResult {
  ok?: boolean;
  fromCache?: boolean;
  status: 'success' | 'interactive_required' | 'failed';
  blockedReason: string | null;
  url: string;
  finalUrl: string | null;
  title: string;
  description: string;
  markdown: string;
  truncated: boolean;
  contentScore: number;
  error: string | null;
}

export interface WebAccessManagerDeps {
  createBrowserWindow: (options: Record<string, unknown>) => BrowserWindowLike;
  getMainWindow?: () => BrowserWindowLike | null;
  markInternalNavigation?: (webContents: WebContentsLike) => void;
  settingsStore?: SettingsStoreAdapter | null;
  generateMediaCompletion?: (params: MediaVisionParams) => Promise<{ text?: string }>;
  getFallbackOpenRouterKey?: () => string | null;
  fetchFn?: typeof fetch;
  cacheDir?: string;
  maxCacheSize?: number;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  settleDelayMs?: number;
  interactiveTimeoutMs?: number;
  maxMarkdownChars?: number;
  maxFetchUses?: number;
  logger?: WebAccessLogger;
  debugLogDir?: string | null;
}

interface ActiveInteractiveCapture {
  url: string;
  resolve: (result: WebFetchResult) => void;
  reject: (error: WebFetchResult) => void;
  timeoutId: ReturnType<typeof setTimeout>;
  pollIntervalId: ReturnType<typeof setInterval>;
  attemptCapture: () => Promise<void>;
}

/**
 * Resolve maximum disk cache file count from environment variables or default.
 * @param env - Process environment dictionary.
 * @returns Maximum number of cached JSON entries.
 */
export function resolveMaxCacheSize(env: Record<string, string | undefined> = process.env): number {
  const envVal = env.WEB_FETCH_CACHE_SIZE || env.PROMPTCATCHER_WEB_FETCH_CACHE_SIZE;
  if (envVal !== undefined && envVal !== null && envVal !== '') {
    const parsed = parseInt(String(envVal).trim(), 10);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return DEFAULT_CACHE_SIZE;
}

/**
 * Build a structured failed web fetch result payload.
 * @param url - Requested URL.
 * @param message - Failure description.
 * @param blockedReason - Machine-readable failure reason.
 * @param finalUrl - Optional final navigated URL.
 * @returns Structured failed result.
 */
export function buildToolErrorResult(
  url: unknown,
  message: unknown,
  blockedReason = 'navigation_error',
  finalUrl: string | null = null
): WebFetchResult {
  return {
    ok: false,
    status: 'failed',
    blockedReason,
    url: String(url || ''),
    finalUrl,
    title: '',
    description: '',
    markdown: '',
    truncated: false,
    contentScore: 0,
    error: String(message || 'Failed to fetch page.')
  };
}

/**
 * Extract provider wildcard from a model identifier (e.g. 'google/gemini-2.5-pro' -> 'google/*').
 * @param modelName - Raw model ID.
 * @returns Provider wildcard or null.
 */
export function getProviderWildcard(modelName: unknown): string | null {
  if (typeof modelName !== 'string' || !modelName.includes('/')) return null;
  const provider = modelName.trim().split('/')[0].trim().toLowerCase();
  if (!provider || provider === 'openrouter') return null;
  return `${provider}/*`;
}

/**
 * Local disk LRU cache for extracted web-page and YouTube Markdown results.
 */
export class WebFetchCache {
  readonly cacheDir: string;
  readonly maxCacheSize: number;

  /**
   * Create a disk cache instance.
   * @param options - Optional directory path, size cap, and env override.
   */
  constructor(options: { cacheDir?: string; maxCacheSize?: number; env?: Record<string, string | undefined> } = {}) {
    this.cacheDir = options.cacheDir || path.join(process.cwd(), '.tmp_web_fetch_cache');
    this.maxCacheSize = typeof options.maxCacheSize === 'number'
      ? options.maxCacheSize
      : resolveMaxCacheSize(options.env);
  }

  /**
   * Compute a deterministic SHA-256 filename for a URL.
   * @param url - Target URL.
   * @returns JSON filename.
   */
  hashUrl(url: string): string {
    const hash = crypto.createHash('sha256').update(String(url || '').trim()).digest('hex');
    return `${hash}.json`;
  }

  /**
   * Return the full cache file path for a URL.
   * @param url - Target URL.
   * @returns Absolute file path.
   */
  getFilePath(url: string): string {
    return path.join(this.cacheDir, this.hashUrl(url));
  }

  /**
   * Read a cached result if present, updating file mtime for LRU ordering.
   * @param url - Target URL.
   * @returns Cached payload or null.
   */
  get(url: string): Record<string, unknown> | null {
    if (this.maxCacheSize <= 0 || !url) return null;
    const filePath = this.getFilePath(url);
    if (!fs.existsSync(filePath)) return null;

    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(content) as Record<string, unknown>;
      const now = new Date();
      try {
        fs.utimesSync(filePath, now, now);
      } catch {
        // Non-critical if mtime update fails
      }
      return data;
    } catch {
      return null;
    }
  }

  /**
   * Write a result payload to disk and evict oldest entries beyond maxCacheSize.
   * @param url - Target URL.
   * @param pageResult - Result payload to store.
   * @returns True if written successfully.
   */
  set(url: string, pageResult: Record<string, unknown>): boolean {
    if (this.maxCacheSize <= 0 || !url || !pageResult) return false;
    try {
      if (!fs.existsSync(this.cacheDir)) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      }
      const filePath = this.getFilePath(url);
      const payload = { ...pageResult, cachedAt: new Date().toISOString() };
      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
      this.evictOldest();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Remove all cached JSON entries from disk.
   */
  clear(): void {
    if (!fs.existsSync(this.cacheDir)) return;
    try {
      for (const file of fs.readdirSync(this.cacheDir).filter((name) => name.endsWith('.json'))) {
        try {
          fs.unlinkSync(path.join(this.cacheDir, file));
        } catch {
          // Ignore individual unlink failures
        }
      }
    } catch {
      // Ignore directory read failures
    }
  }

  private evictOldest(): void {
    if (this.maxCacheSize <= 0 || !fs.existsSync(this.cacheDir)) return;
    try {
      const entries = fs.readdirSync(this.cacheDir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
          const filePath = path.join(this.cacheDir, file);
          try {
            return { filePath, mtime: fs.statSync(filePath).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter((entry): entry is { filePath: string; mtime: number } => entry !== null);

      if (entries.length <= this.maxCacheSize) return;
      entries.sort((a, b) => a.mtime - b.mtime);
      const removeCount = entries.length - this.maxCacheSize;
      for (let i = 0; i < removeCount; i += 1) {
        try {
          fs.unlinkSync(entries[i].filePath);
        } catch {
          // Ignore individual unlink failures
        }
      }
    } catch {
      // Non-critical eviction failure
    }
  }
}

/**
 * Extract readable Markdown from a PDF or image buffer using multimodal AI vision.
 * @param params - Media bytes, MIME type, provider credentials, and AI client callback.
 * @returns Structured web fetch result.
 */
export async function extractMediaContentWithAi(params: {
  url: string;
  finalUrl: string;
  buffer: Buffer;
  mimeType: string;
  isPdf: boolean;
  getOpenRouterKey?: () => string | null | Promise<string | null>;
  getChatGptAccessToken?: () => string | null | Promise<string | null>;
  model?: string | null;
  generateMediaCompletion: (req: MediaVisionParams) => Promise<{ text?: string }>;
}): Promise<WebFetchResult> {
  const {
    url,
    finalUrl,
    buffer,
    mimeType,
    isPdf,
    getOpenRouterKey,
    getChatGptAccessToken,
    model,
    generateMediaCompletion
  } = params;

  const isChatGpt = typeof model === 'string' && model.startsWith('chatgpt:');
  const isOpenAiCompat = isOpenAiCompatibleModelId(model);
  let apiKey: string | null = null;
  let chatGptAccessToken: string | null = null;

  if (isChatGpt) {
    chatGptAccessToken = getChatGptAccessToken ? await getChatGptAccessToken() : null;
    if (!chatGptAccessToken) {
      return buildToolErrorResult(url, 'ChatGPT access token is required to extract PDF or image content.', 'navigation_error', finalUrl);
    }
  } else if (!isOpenAiCompat) {
    apiKey = getOpenRouterKey ? await getOpenRouterKey() : null;
    if (!apiKey) {
      return buildToolErrorResult(url, 'OpenRouter API key is required to extract PDF or image content.', 'navigation_error', finalUrl);
    }
  }

  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
  let parsedFileName = 'file';
  try {
    const base = path.basename(new URL(finalUrl).pathname);
    if (base && base.trim().length > 0) {
      parsedFileName = base.trim();
    }
  } catch {
    parsedFileName = isPdf ? 'document.pdf' : 'image.png';
  }

  const attachment = isPdf
    ? { type: 'file', data: dataUrl, mimeType, mediaType: mimeType, filename: parsedFileName }
    : { type: 'image', image: dataUrl };

  const extractionPrompt = isPdf
    ? 'You are a document text extractor. Carefully read the attached PDF document and extract all readable text, headings, structure, tables, and key information into clean Markdown format.'
    : 'You are an image text and detail extractor. Carefully inspect the attached image and extract all readable text, visual details, diagrams, tables, and key information into clean Markdown format.';

  try {
    const rawModel = typeof model === 'string' ? model.trim() : '';
    const providerWildcard = isOpenAiCompat ? null : getProviderWildcard(rawModel);
    const response = await generateMediaCompletion({
      apiKey,
      chatGptAccessToken,
      model: (isChatGpt || isOpenAiCompat) && rawModel ? rawModel : 'openrouter/auto',
      costQualityTradeoff: 10,
      allowedModels: providerWildcard ? [providerWildcard] : null,
      promptText: extractionPrompt,
      attachments: [attachment],
      enableWebSearch: false,
      injectDateSystemMessage: false
    });

    const markdown = typeof response?.text === 'string' ? response.text.trim() : '';
    const providerLabel = isOpenAiCompat ? 'active model vision' : (isChatGpt ? 'ChatGPT vision' : 'OpenRouter vision');
    return {
      status: 'success',
      blockedReason: null,
      url,
      finalUrl,
      title: parsedFileName,
      description: `Extracted content from ${isPdf ? 'PDF document' : 'image'} via ${providerLabel}`,
      markdown: markdown || `[No readable text extracted from ${parsedFileName}]`,
      truncated: false,
      contentScore: 100,
      error: null
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failurePrefix = isOpenAiCompat
      ? 'Failed to extract media content with the active model'
      : 'Failed to extract media content via OpenRouter';
    return {
      ...buildToolErrorResult(url, `${failurePrefix}: ${message}`, 'navigation_error', finalUrl),
      title: parsedFileName
    };
  }
}

function extractQueryFromToolResults(results: unknown): string {
  for (const item of Array.isArray(results) ? results : []) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { toolName?: unknown; output?: { query?: unknown } };
    if (record.toolName !== 'prepare_web_search_context') continue;
    const query = String(record.output?.query || '').trim();
    if (query) return query;
  }
  return '';
}

function sleep(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

/**
 * Deep backend module owning Web Access: SSRF URL safety, BrowserWindow hardening,
 * auto-escalating hidden/interactive extraction, media vision extraction, YouTube transcripts,
 * disk LRU caching, and OpenRouter two-pass search orchestration.
 */
export class WebAccessManager {
  private readonly createBrowserWindow: (options: Record<string, unknown>) => BrowserWindowLike;
  private readonly getMainWindow: () => BrowserWindowLike | null;
  private readonly markInternalNavigation: (webContents: WebContentsLike) => void;
  private readonly settingsStore: SettingsStoreAdapter | null;
  private readonly generateMediaCompletion: (params: MediaVisionParams) => Promise<{ text?: string }>;
  private readonly getFallbackOpenRouterKey: () => string | null;
  private readonly fetchFn: typeof fetch;
  private readonly cache: WebFetchCache;
  private readonly env: Record<string, string | undefined>;
  private readonly timeoutMs: number;
  private readonly settleDelayMs: number;
  private readonly interactiveTimeoutMs: number;
  private readonly maxMarkdownChars: number;
  private readonly maxFetchUses: number;
  private readonly logger: WebAccessLogger;
  private readonly debugLogDir: string | null;

  private interactiveWindow: BrowserWindowLike | null = null;
  private activeCapture: ActiveInteractiveCapture | null = null;

  /**
   * Create a WebAccessManager with injected Electron window, fetch, settings, and vision adapters.
   * @param deps - Injected adapters and configuration.
   */
  constructor(deps: WebAccessManagerDeps) {
    this.createBrowserWindow = deps.createBrowserWindow;
    this.getMainWindow = deps.getMainWindow ?? (() => null);
    this.markInternalNavigation = deps.markInternalNavigation ?? (() => {});
    this.settingsStore = deps.settingsStore ?? null;
    this.generateMediaCompletion = deps.generateMediaCompletion ?? (async () => ({ text: '' }));
    this.getFallbackOpenRouterKey = deps.getFallbackOpenRouterKey ?? (() => null);
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.env = deps.env ?? process.env;
    this.cache = new WebFetchCache({
      cacheDir: deps.cacheDir,
      maxCacheSize: deps.maxCacheSize,
      env: this.env
    });
    this.timeoutMs = deps.timeoutMs && deps.timeoutMs > 0 ? deps.timeoutMs : PAGE_LOAD_TIMEOUT_MS;
    this.settleDelayMs = deps.settleDelayMs !== undefined && deps.settleDelayMs >= 0 ? deps.settleDelayMs : PAGE_SETTLE_DELAY_MS;
    this.interactiveTimeoutMs = deps.interactiveTimeoutMs && deps.interactiveTimeoutMs > 0 ? deps.interactiveTimeoutMs : INTERACTIVE_TIMEOUT_MS;
    this.maxMarkdownChars = deps.maxMarkdownChars && deps.maxMarkdownChars > 0 ? deps.maxMarkdownChars : MAX_MARKDOWN_CHARS;
    this.maxFetchUses = deps.maxFetchUses && deps.maxFetchUses > 0 ? deps.maxFetchUses : DEFAULT_MAX_FETCH_USES;
    this.logger = deps.logger ?? console;
    this.debugLogDir = deps.debugLogDir ?? null;
  }

  /**
   * Return the SearchOrchestratorAdapter consumed by AiExecutionEngine.
   * @returns OpenRouter two-pass search planner adapter.
   */
  getSearchOrchestrator(): SearchOrchestratorAdapter {
    return {
      resolveEvaluationModel: ({ selectedModel }) => this.resolveEvaluationModel(selectedModel),
      buildToolCallConfig: () => this.buildSearchToolCallConfig(),
      shouldRunSearchRequest: (result) => this.shouldRunSearchRequest(result),
      extractGeneratedQueryFromResult: (result) => this.extractGeneratedQueryFromResult(result),
      buildSearchAugmentedMessages: (messages, generatedQuery) => this.buildSearchAugmentedMessages(messages, generatedQuery)
    };
  }

  /**
   * Create request-scoped AI SDK tools (`fetch_web_page` and `fetch_youtube_transcript`).
   * @param context - Request-scoped provider, credential, model, and escalation status callback.
   * @returns AI SDK tool map for AiExecutionEngine.
   */
  createToolsForRequest(context: WebFetchToolFactoryContext): Record<string, unknown> {
    const { providerId, credential, model, onEscalationStart } = context;
    let useCount = 0;

    return {
      fetch_web_page: tool({
        description: 'Open one specific http or https webpage or media file (HTML page, PDF document, or image file), render or inspect it, and return readable Markdown from the final resource. Use this when you need the contents of a specific URL. If the page needs sign-in, consent, captcha, or extra interaction, the host app can open an embedded browser so the user can authenticate or complete the required steps, then the tool will continue and capture the page after access is granted. This tool is limited to public web URLs and blocks localhost, private-network hosts, and non-web schemes.',
        inputSchema: z.object({
          url: z.string().url().describe('The http or https webpage or media URL to inspect. Pages or files on allowed public hosts may still require login, and the user can complete that flow in the embedded browser if needed.')
        }),
        execute: async ({ url }) => {
          if (useCount >= this.maxFetchUses) {
            return buildToolErrorResult(url, `Web fetch limit reached for this request (${this.maxFetchUses} pages).`, 'navigation_error');
          }

          const cachedData = this.cache.get(url);
          if (cachedData) {
            useCount += 1;
            return { ok: true, fromCache: true, ...cachedData };
          }

          useCount += 1;
          try {
            const result = await this.extractPage(url, {
              getOpenRouterKey: () => (
                providerId === 'openrouter'
                  ? credential
                  : (providerId === 'chatgpt' ? this.getFallbackOpenRouterKey() : null)
              ),
              getChatGptAccessToken: () => (providerId === 'chatgpt' ? credential : null),
              model
            });

            if (result.status === 'success') {
              const successResult = { ...result, ok: true };
              this.cache.set(url, successResult as unknown as Record<string, unknown>);
              return successResult;
            }

            if (result.status === 'interactive_required') {
              onEscalationStart?.(result.blockedReason ?? undefined);
              const interactiveResult = await this.captureInteractive(url, (blockedReason) => {
                onEscalationStart?.(blockedReason ?? undefined);
              });
              if (interactiveResult.status === 'success') {
                const successInteractive = { ...interactiveResult, ok: true };
                this.cache.set(url, successInteractive as unknown as Record<string, unknown>);
                return successInteractive;
              }
              return { ...interactiveResult, ok: false };
            }

            return { ...result, ok: false };
          } catch (error) {
            if (error && typeof error === 'object' && (error as WebFetchResult).status === 'failed') {
              return { ...(error as WebFetchResult), ok: false };
            }
            const msg = error instanceof Error ? error.message : String(error);
            return buildToolErrorResult(url, msg, 'navigation_error');
          }
        }
      }),
      fetch_youtube_transcript: tool({
        description: 'Fetch the transcript of a specific YouTube video (short or normal video) given its URL or 11-character video ID. Returns a structured JSON containing the formatted transcript with timestamps. Use this when the user references a YouTube video or asks for its transcript, summary, or details.',
        inputSchema: z.object({
          urlOrId: z.string().describe('The YouTube video URL or 11-character video ID to fetch the transcript for.')
        }),
        execute: async ({ urlOrId }) => {
          if (useCount >= this.maxFetchUses) {
            return {
              ok: false,
              status: 'failed',
              error: `Web fetch limit reached for this request (${this.maxFetchUses} pages).`
            };
          }

          try {
            const videoId = retrieveYouTubeVideoId(urlOrId);
            const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
            const cachedData = this.cache.get(canonicalUrl);
            if (cachedData) {
              useCount += 1;
              return { ok: true, fromCache: true, ...cachedData };
            }

            useCount += 1;
            const segments = await fetchYouTubeTranscript(videoId, { fetchFn: this.fetchFn });
            const markdown = formatTranscriptAsMarkdown(videoId, segments);
            const successResult = { ok: true, status: 'success', videoId, markdown };
            this.cache.set(canonicalUrl, successResult);
            return successResult;
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            return { ok: false, status: 'failed', error: msg };
          }
        }
      })
    };
  }

  /**
   * Extract a public webpage or media URL using media pre-check and a hidden BrowserWindow.
   * @param rawUrl - Target http/https URL.
   * @param options - Request-scoped credentials and model ID for media vision extraction.
   * @returns Structured extraction result.
   */
  async extractPage(
    rawUrl: string,
    options: {
      getOpenRouterKey?: () => string | null | Promise<string | null>;
      getChatGptAccessToken?: () => string | null | Promise<string | null>;
      model?: string | null;
    } = {}
  ): Promise<WebFetchResult> {
    const allowed = isUrlAllowedForWebFetch(rawUrl);
    if (!allowed.ok || !allowed.url) {
      return buildToolErrorResult(rawUrl, allowed.error || 'Invalid URL.');
    }

    const normalizedUrl = allowed.url.toString();
    const mediaRes = await this.fetchMediaResource(normalizedUrl);
    if (mediaRes.ok && mediaRes.buffer && (mediaRes.isPdf || mediaRes.isImage)) {
      return extractMediaContentWithAi({
        url: normalizedUrl,
        finalUrl: mediaRes.finalUrl || normalizedUrl,
        buffer: mediaRes.buffer,
        mimeType: mediaRes.mimeType || 'application/octet-stream',
        isPdf: Boolean(mediaRes.isPdf),
        getOpenRouterKey: options.getOpenRouterKey,
        getChatGptAccessToken: options.getChatGptAccessToken,
        model: options.model,
        generateMediaCompletion: this.generateMediaCompletion
      });
    }

    let windowRef: BrowserWindowLike | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const partition = `web-fetch-${crypto.randomUUID()}`;

    try {
      windowRef = this.createBrowserWindow({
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

      const activeWin = windowRef;
      const operation = new Promise<WebFetchResult>((resolve, reject) => {
        let safetyBlocked = false;
        this.hardenWebContents(activeWin.webContents, {
          allowPopups: false,
          onUnsafeNavigation: (errorMessage) => {
            safetyBlocked = true;
            reject(new Error(errorMessage));
          }
        });

        activeWin.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
          if (safetyBlocked || errorCode === -3) return;
          reject(new Error(`Failed to load page: ${String(errorDescription)} (${String(errorCode)})`));
        });

        const performExtraction = async (): Promise<void> => {
          try {
            if (this.settleDelayMs > 0) {
              await sleep(this.settleDelayMs);
            }

            const snapshot = await activeWin.webContents.executeJavaScript(buildPageSnapshotScript(), true);
            const finalUrl = typeof snapshot?.url === 'string' ? snapshot.url : normalizedUrl;
            const finalAllowed = isUrlAllowedForWebFetch(finalUrl);
            if (!finalAllowed.ok) {
              reject(new Error(`Final URL blocked: ${finalAllowed.error}`));
              return;
            }

            const readable = extractReadableDocument(
              {
                html: snapshot?.html || '',
                url: finalUrl,
                title: snapshot?.title || '',
                description: snapshot?.description || ''
              },
              {
                maxMarkdownChars: this.maxMarkdownChars,
                onMetrics: this.env.IS_DEBUG_LOG === 'true' ? (msg) => this.logger.info(msg) : undefined
              }
            );

            const classification = classifyPage(readable, normalizedUrl, finalUrl, {
              onWarn: (msg) => this.logger.warn(msg)
            });
            this.saveDebugCapture(snapshot?.html || '', readable.markdown, 'hidden');

            resolve({
              status: classification.status,
              blockedReason: classification.blockedReason,
              url: normalizedUrl,
              finalUrl,
              title: readable.title,
              description: readable.description,
              markdown: readable.markdown,
              truncated: readable.truncated,
              contentScore: classification.contentScore,
              error: null
            });
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        };

        activeWin.loadURL(normalizedUrl).then(performExtraction).catch((err: unknown) => {
          const coded = err as { code?: string; errno?: number };
          if (coded && (coded.code === 'ERR_ABORTED' || coded.errno === -3)) {
            void performExtraction();
            return;
          }
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });

      const timeout = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error(`Page load timed out after ${this.timeoutMs}ms.`));
        }, this.timeoutMs);
      });

      return await Promise.race([operation, timeout]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isTimeout = message.includes('timed out');
      return buildToolErrorResult(normalizedUrl, message || 'Failed to fetch page.', isTimeout ? 'timeout' : 'navigation_error');
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (windowRef && !windowRef.isDestroyed()) {
        windowRef.destroy();
      }
    }
  }

  /**
   * Escalate to a visible persistent BrowserWindow so the user can pass captcha/login/consent.
   * @param url - Target public http/https URL.
   * @param onStatusUpdate - Optional callback invoked with ongoing blockedReason updates.
   * @returns Extracted result once usable content or manual capture completes.
   */
  async captureInteractive(url: string, onStatusUpdate?: (blockedReason: string | null) => void): Promise<WebFetchResult> {
    const allowed = isUrlAllowedForWebFetch(url);
    if (!allowed.ok || !allowed.url) {
      return buildToolErrorResult(url, allowed.error || 'Invalid URL.');
    }
    const targetUrl = allowed.url.toString();

    if (this.activeCapture) {
      this.activeCapture.reject(buildToolErrorResult(this.activeCapture.url, 'Overridden by a new capture request.', 'cancelled'));
      this.clearActiveCapture();
    }

    return new Promise<WebFetchResult>((resolve, reject) => {
      const win = this.ensureInteractiveWindow();
      win.show();
      win.focus();

      const timeoutId = setTimeout(() => {
        if (this.activeCapture) {
          const active = this.activeCapture;
          this.clearActiveCapture();
          this.closeInteractiveWindow();
          active.reject(
            buildToolErrorResult(active.url, 'Interactive capture timed out after 5 minutes.', 'timeout')
          );
        }
      }, this.interactiveTimeoutMs);

      const attemptCapture = async (): Promise<void> => {
        if (!this.activeCapture || !this.interactiveWindow || this.interactiveWindow.isDestroyed()) return;
        try {
          const snapshot = await this.interactiveWindow.webContents.executeJavaScript(
            buildPageSnapshotScript({ injectToolbar: true }),
            true
          );
          if (!this.activeCapture) return;

          const finalUrl = snapshot?.url || this.interactiveWindow.webContents.getURL?.() || url;
          if (!finalUrl || finalUrl === 'about:blank') return;

          const finalAllowed = isUrlAllowedForWebFetch(finalUrl);
          if (!finalAllowed.ok) {
            this.clearActiveCapture();
            this.closeInteractiveWindow();
            reject(buildToolErrorResult(url, `Final URL blocked: ${finalAllowed.error}`, 'navigation_error', finalUrl));
            return;
          }

          const readable = extractReadableDocument(
            {
              html: snapshot?.html || '',
              url: finalUrl,
              title: snapshot?.title || '',
              description: snapshot?.description || ''
            },
            { maxMarkdownChars: this.maxMarkdownChars }
          );

          let classification = classifyPage(readable, url, finalUrl, { isInteractive: true });
          if (snapshot?.forceCapture) {
            classification = {
              status: 'success',
              blockedReason: null,
              contentScore: classification.contentScore
            };
          }

          if (classification.status === 'success') {
            this.saveDebugCapture(snapshot?.html || '', readable.markdown, 'interactive');
            this.clearActiveCapture();
            this.closeInteractiveWindow();

            const mainWindow = this.getMainWindow();
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.focus();
            }

            resolve({
              status: 'success',
              blockedReason: null,
              url,
              finalUrl,
              title: readable.title,
              description: readable.description,
              markdown: readable.markdown,
              truncated: readable.truncated,
              contentScore: classification.contentScore,
              error: null
            });
          } else {
            onStatusUpdate?.(classification.blockedReason);
          }
        } catch (err) {
          this.logger.error('[Interactive Capture] Extraction error during interaction:', err);
        }
      };

      this.activeCapture = {
        url,
        resolve,
        reject,
        timeoutId,
        pollIntervalId: setInterval(() => {
          void attemptCapture();
        }, INTERACTIVE_POLL_MS),
        attemptCapture
      };

      win.loadURL(targetUrl).catch((err: unknown) => {
        const coded = err as { code?: string; errno?: number };
        if (coded && (coded.code === 'ERR_ABORTED' || coded.errno === -3)) return;
        this.logger.error('[Interactive Capture] Initial loadURL error:', err);
      });
    });
  }

  /**
   * Return the active interactive BrowserWindow, creating and hardening one if needed.
   * @returns Persistent-partition interactive BrowserWindow.
   */
  private ensureInteractiveWindow(): BrowserWindowLike {
    if (this.interactiveWindow && !this.interactiveWindow.isDestroyed()) {
      return this.interactiveWindow;
    }

    const win = this.createBrowserWindow({
      show: false,
      width: 1024,
      height: 768,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'persist:web-fetch-interactive'
      }
    });
    this.interactiveWindow = win;

    this.hardenWebContents(win.webContents, {
      allowPopups: true,
      parentWindow: win,
      onUnsafeNavigation: (errorMessage, blockedUrl) => {
        if (this.activeCapture) {
          const active = this.activeCapture;
          this.clearActiveCapture();
          this.closeInteractiveWindow();
          active.reject(
            buildToolErrorResult(active.url, errorMessage, 'navigation_error', blockedUrl)
          );
        }
      }
    });

    win.webContents.on('did-finish-load', () => {
      if (this.activeCapture) {
        void this.activeCapture.attemptCapture();
      }
    });

    win.on('closed', () => {
      this.interactiveWindow = null;
      if (this.activeCapture) {
        const active = this.activeCapture;
        this.clearActiveCapture();
        active.reject(
          buildToolErrorResult(active.url, 'User closed the interactive browser window.', 'cancelled')
        );
      }
    });

    return win;
  }

  /**
   * Destroy and clear the interactive BrowserWindow if it is still open.
   */
  private closeInteractiveWindow(): void {
    const win = this.interactiveWindow;
    this.interactiveWindow = null;
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
  }

  /**
   * Clear timers and state for the currently active interactive capture.
   */
  private clearActiveCapture(): void {
    if (!this.activeCapture) return;
    clearTimeout(this.activeCapture.timeoutId);
    clearInterval(this.activeCapture.pollIntervalId);
    this.activeCapture = null;
  }

  private hardenWebContents(
    webContents: WebContentsLike,
    options: {
      allowPopups: boolean;
      parentWindow?: BrowserWindowLike;
      onUnsafeNavigation: (message: string, blockedUrl: string) => void;
    }
  ): void {
    const session = webContents.session;
    if (session) {
      session.setPermissionCheckHandler?.((_wc, permission) => permission !== 'web-authn' && permission !== 'bluetooth');
      session.setDevicePermissionHandler?.(() => false);
    }

    this.markInternalNavigation(webContents);
    this.maskUserAgent(webContents);

    const checkSafety = (rawEvent: unknown, urlArg: unknown): void => {
      const url = String(urlArg || '');
      if (url === 'about:blank') return;
      const allowed = isUrlAllowedForWebFetch(url);
      if (!allowed.ok) {
        const event = rawEvent as { preventDefault?: () => void };
        event?.preventDefault?.();
        options.onUnsafeNavigation(allowed.error || 'Blocked by security policy', url);
      }
    };

    webContents.on('will-navigate', checkSafety);
    webContents.on('will-redirect', checkSafety);

    if (options.allowPopups && webContents.setWindowOpenHandler) {
      webContents.setWindowOpenHandler(({ url }) => {
        const allowed = isUrlAllowedForWebFetch(url);
        if (!allowed.ok) {
          return { action: 'deny' };
        }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: options.parentWindow,
            show: true,
            width: 800,
            height: 600,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              partition: 'persist:web-fetch-interactive'
            }
          }
        };
      });

      webContents.on('did-create-window', (rawChild) => {
        const child = rawChild as BrowserWindowLike | null;
        if (!child || child.isDestroyed()) return;
        this.markInternalNavigation(child.webContents);
        this.maskUserAgent(child.webContents);
        child.webContents.on('will-navigate', checkSafety);
        child.webContents.on('will-redirect', checkSafety);
        child.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
      });
    } else if (webContents.setWindowOpenHandler) {
      webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    }
  }

  private maskUserAgent(webContents: WebContentsLike): void {
    if (typeof webContents.getUserAgent !== 'function' || typeof webContents.setUserAgent !== 'function') {
      return;
    }
    const defaultUA = webContents.getUserAgent();
    const maskedUA = defaultUA
      .replace(/Electron\/\S+\s?/g, '')
      .replace(/Chrome\/\d+(\.\d+)+/g, 'Chrome/128.0.0.0');
    webContents.setUserAgent(maskedUA);
  }

  private async fetchMediaResource(targetUrl: string): Promise<{
    ok: boolean;
    buffer?: Buffer;
    mimeType?: string;
    isPdf?: boolean;
    isImage?: boolean;
    finalUrl?: string;
    error?: string;
  }> {
    const allowed = isUrlAllowedForWebFetch(targetUrl);
    if (!allowed.ok || !allowed.url) {
      return { ok: false, error: allowed.error || 'Invalid URL.' };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(allowed.url.toString(), {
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
      const headerCheck = isNonHtmlContentType(response.headers.get('content-type') || '');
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

      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_MEDIA_BYTES) {
        return { ok: false, error: `Media file exceeds maximum size limit of ${MAX_MEDIA_BYTES / (1024 * 1024)}MB.` };
      }

      return { ok: true, buffer, mimeType, isPdf, isImage, finalUrl };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private saveDebugCapture(html: string, markdown: string, prefix: string): void {
    if (this.env.IS_DEBUG_LOG !== 'true' || !this.debugLogDir) return;
    try {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const id = crypto.randomUUID().slice(0, 8);
      fs.writeFileSync(path.join(this.debugLogDir, `web-capture-${timestamp}-${id}-${prefix}-initial.html`), html || '', 'utf-8');
      fs.writeFileSync(path.join(this.debugLogDir, `web-capture-${timestamp}-${id}-${prefix}-extracted.md`), markdown || '', 'utf-8');
    } catch (error) {
      this.logger.error('[Web Fetch Debug] Failed to save debug capture files:', error);
    }
  }

  private resolveEvaluationModel(selectedModel: string): string {
    const configured = this.settingsStore
      ? String(this.settingsStore.getSetting(WEB_SEARCH_EVAL_SETTING_KEY) || '').trim().toLowerCase()
      : '';
    const strategy = configured || WEB_SEARCH_EVAL_DEFAULT;
    if (strategy === 'same_model' && typeof selectedModel === 'string' && selectedModel.trim().length > 0) {
      return selectedModel.trim();
    }
    return 'openrouter/auto';
  }

  private buildSearchToolCallConfig(): { tools: Record<string, unknown>; toolChoice: string } {
    const toolId = `search-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return {
      tools: {
        prepare_web_search_context: tool({
          description: 'Search the web for current information, facts, news, or URLs. Call this tool whenever live web search results are needed; the host will execute a live web search for the given objective and return results in the next pass.',
          inputSchema: z.object({
            objective: z.string().min(1).max(240).describe('What fact or update must be verified on the web')
          }),
          execute: async ({ objective }) => ({ toolId, query: objective })
        })
      },
      toolChoice: 'auto'
    };
  }

  private shouldRunSearchRequest(result: ProviderStreamResult): boolean {
    if (!result || typeof result !== 'object') return false;
    const directToolCalls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
    if (directToolCalls.some((call: unknown) => (call as { toolName?: unknown })?.toolName === 'prepare_web_search_context')) {
      return true;
    }
    const steps = Array.isArray(result.steps) ? result.steps : [];
    for (const step of steps) {
      const stepCalls = Array.isArray((step as { toolCalls?: unknown[] })?.toolCalls)
        ? (step as { toolCalls: unknown[] }).toolCalls
        : [];
      if (stepCalls.some((call) => (call as { toolName?: unknown })?.toolName === 'prepare_web_search_context')) {
        return true;
      }
    }
    return false;
  }

  private extractGeneratedQueryFromResult(result: ProviderStreamResult): string {
    const standardPrompt = 'Incorporate the following web search results into your response.'
      + 'IMPORTANT: Cite them using markdown links named using the domain of the source.'
      + 'Example: [nytimes.com](https://nytimes.com/some-page).';
    const query = extractQueryFromToolResults(result?.toolResults);
    return query ? `${query}\n\n${standardPrompt}` : standardPrompt;
  }

  private buildSearchAugmentedMessages(messages: ProviderMessage[], generatedQuery: string | null): ProviderMessage[] {
    const base = Array.isArray(messages) ? messages.map((message) => ({ ...message })) : [];
    const query = String(generatedQuery || '').trim();
    if (!query) return base;

    const contextLine = `Web search query context: ${query}`;
    const firstSystemIndex = base.findIndex(
      (message) => message?.role === 'system' && typeof message?.content === 'string'
    );

    if (firstSystemIndex >= 0) {
      const existingContent = String(base[firstSystemIndex].content).trim();
      base[firstSystemIndex] = {
        ...base[firstSystemIndex],
        content: existingContent.length > 0 ? `${existingContent}\n\n${contextLine}` : contextLine
      };
      return base;
    }

    base.unshift({ role: 'system', content: contextLine });
    return base;
  }
}

/**
 * Create a WebAccessManager instance.
 * @param deps - Injected adapters and configuration.
 * @returns Configured WebAccessManager.
 */
export function createWebAccessManager(deps: WebAccessManagerDeps): WebAccessManager {
  return new WebAccessManager(deps);
}
