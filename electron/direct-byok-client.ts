import { generateText, streamText, type LanguageModel } from 'ai';
import {
  parseDirectByokModelId,
  type DirectByokProviderId
} from '../src/shared/direct-byok-providers';
import type {
  ProviderGenerateParams,
  ProviderGenerateResult,
  ProviderStreamEvent,
  ProviderStreamParams,
  ProviderStreamResult
} from './ai-provider-adapters';
import type { OpenAiCompatibleClientAiHelpers } from './openai-compatible-client';
import { extractSdkTurnUsage } from './ai-usage-extractor';

export interface DirectByokClientDeps {
  getApiKey: (providerId: DirectByokProviderId) => string | null | Promise<string | null>;
  aiHelpers: OpenAiCompatibleClientAiHelpers;
  fetchFn?: typeof fetch;
}

export interface DirectByokProviderOptionsResult {
  providerOptions?: Record<string, Record<string, unknown>>;
  temperature?: number;
  maxOutputTokens?: number;
}

type NormalizedEffort = 'low' | 'medium' | 'high' | 'xhigh';

interface ProviderModuleCache {
  openai?: Promise<{ createOpenAI: (opts: Record<string, unknown>) => OpenAiSdkProvider }>;
  anthropic?: Promise<{ createAnthropic: (opts: Record<string, unknown>) => AnthropicSdkProvider }>;
  google?: Promise<{ createGoogleGenerativeAI: (opts: Record<string, unknown>) => GoogleSdkProvider }>;
}

interface OpenAiSdkProvider {
  (modelId: string): LanguageModel;
  tools: {
    webSearch: (args?: Record<string, unknown>) => unknown;
  };
}

interface AnthropicSdkProvider {
  (modelId: string): LanguageModel;
  tools: {
    webSearch_20250305: (args?: Record<string, unknown>) => unknown;
  };
}

interface GoogleSdkProvider {
  (modelId: string): LanguageModel;
  tools: {
    googleSearch: (args?: Record<string, unknown>) => unknown;
  };
}

const importEsm = new Function('specifier', 'return import(specifier)') as <T>(specifier: string) => Promise<T>;
const moduleCache: ProviderModuleCache = {};

const EFFORT_BUDGET_TOKENS: Record<NormalizedEffort, number> = {
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 32768
};

const GEMINI_25_BUDGET_TOKENS: Record<NormalizedEffort, number> = {
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576
};

/**
 * Lazily load the ESM-only @ai-sdk/openai package from CommonJS Electron.
 * @returns Module exports containing createOpenAI.
 */
function loadOpenAiModule(): Promise<{ createOpenAI: (opts: Record<string, unknown>) => OpenAiSdkProvider }> {
  if (!moduleCache.openai) {
    moduleCache.openai = importEsm('@ai-sdk/openai');
  }
  return moduleCache.openai;
}

/**
 * Lazily load the ESM-only @ai-sdk/anthropic package from CommonJS Electron.
 * @returns Module exports containing createAnthropic.
 */
function loadAnthropicModule(): Promise<{ createAnthropic: (opts: Record<string, unknown>) => AnthropicSdkProvider }> {
  if (!moduleCache.anthropic) {
    moduleCache.anthropic = importEsm('@ai-sdk/anthropic');
  }
  return moduleCache.anthropic;
}

/**
 * Lazily load the ESM-only @ai-sdk/google package from CommonJS Electron.
 * @returns Module exports containing createGoogleGenerativeAI.
 */
function loadGoogleModule(): Promise<{ createGoogleGenerativeAI: (opts: Record<string, unknown>) => GoogleSdkProvider }> {
  if (!moduleCache.google) {
    moduleCache.google = importEsm('@ai-sdk/google');
  }
  return moduleCache.google;
}

/**
 * Normalize raw reasoning effort strings to supported non-default levels.
 * @param raw Raw reasoning effort string.
 * @returns Normalized effort level or null when Default/none.
 */
function normalizeNonDefaultEffort(raw: unknown): NormalizedEffort | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'minimal') {
    return 'low';
  }
  if (normalized === 'low' || normalized === 'medium' || normalized === 'high' || normalized === 'xhigh') {
    return normalized;
  }
  return null;
}

/**
 * Determine whether an OpenAI model identifier supports reasoningEffort parameters.
 * @param modelId Provider model identifier.
 * @returns True if the model is an OpenAI reasoning-capable family.
 */
function isOpenAiReasoningModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.startsWith('o1') ||
    lower.startsWith('o3') ||
    lower.startsWith('o4') ||
    lower.startsWith('gpt-5') ||
    lower.startsWith('gpt-6')
  );
}

/**
 * Determine whether an Anthropic model uses adaptive thinking + effort rather than fixed budgetTokens.
 * @param modelId Provider model identifier.
 * @returns True for Claude 4.6+, 4.7+, and 5+ families.
 */
function isAnthropicAdaptiveThinkingModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes('4-6') ||
    lower.includes('4.6') ||
    lower.includes('4-7') ||
    lower.includes('4.7') ||
    lower.includes('4-8') ||
    lower.includes('4.8') ||
    /claude-(?:opus|sonnet|haiku)-5/.test(lower)
  );
}

/**
 * Determine whether a Google Gemini model uses qualitative thinkingLevel instead of numeric thinkingBudget.
 * @param modelId Provider model identifier.
 * @returns True for Gemini 3+, Gemini 4+, and Gemini Helium/Nano Banana families.
 */
function isGoogleThinkingLevelModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.startsWith('gemini-3') ||
    lower.startsWith('gemini-4') ||
    lower.startsWith('gemini-helium') ||
    lower.startsWith('gemini-nano-banana')
  );
}

/**
 * Build provider-specific reasoning/thinking options and strip unsupported parameters like temperature.
 * @param providerId Direct BYOK provider identifier.
 * @param modelId Provider model identifier.
 * @param reasoningEffort Requested reasoning effort level.
 * @param temperature Optional requested temperature.
 * @param maxTokens Optional requested max output tokens.
 * @returns Sanitized providerOptions, temperature, and maxOutputTokens.
 */
export function buildDirectByokProviderOptions(
  providerId: DirectByokProviderId,
  modelId: string,
  reasoningEffort: unknown,
  temperature?: number,
  maxTokens?: number,
  enablePromptCaching = false
): DirectByokProviderOptionsResult {
  const safeTemperature = typeof temperature === 'number' && Number.isFinite(temperature)
    ? temperature
    : undefined;
  const safeMaxTokens = typeof maxTokens === 'number' && Number.isFinite(maxTokens)
    ? maxTokens
    : undefined;
  const anthropicCacheControl = providerId === 'anthropic' && enablePromptCaching
    ? { cacheControl: { type: 'ephemeral' as const } }
    : null;

  const effort = normalizeNonDefaultEffort(reasoningEffort);
  if (!effort) {
    if (anthropicCacheControl) {
      return {
        providerOptions: {
          anthropic: anthropicCacheControl
        },
        temperature: safeTemperature,
        maxOutputTokens: safeMaxTokens
      };
    }
    return {
      temperature: safeTemperature,
      maxOutputTokens: safeMaxTokens
    };
  }

  if (providerId === 'openai') {
    if (!isOpenAiReasoningModel(modelId)) {
      return {
        temperature: safeTemperature,
        maxOutputTokens: safeMaxTokens
      };
    }
    return {
      providerOptions: {
        openai: {
          reasoningEffort: effort,
          reasoningSummary: 'auto'
        }
      },
      temperature: undefined,
      maxOutputTokens: safeMaxTokens
    };
  }

  if (providerId === 'anthropic') {
    if (isAnthropicAdaptiveThinkingModel(modelId)) {
      return {
        providerOptions: {
          anthropic: {
            thinking: { type: 'adaptive' },
            effort,
            ...(anthropicCacheControl ?? {})
          }
        },
        temperature: undefined,
        maxOutputTokens: safeMaxTokens
      };
    }
    const budgetTokens = EFFORT_BUDGET_TOKENS[effort];
    const minOutputTokens = budgetTokens + 4096;
    const resolvedMaxTokens = safeMaxTokens !== undefined
      ? Math.max(safeMaxTokens, minOutputTokens)
      : minOutputTokens;
    return {
      providerOptions: {
        anthropic: {
          thinking: {
            type: 'enabled',
            budgetTokens
          },
          ...(anthropicCacheControl ?? {})
        }
      },
      temperature: undefined,
      maxOutputTokens: resolvedMaxTokens
    };
  }

  if (isGoogleThinkingLevelModel(modelId)) {
    return {
      providerOptions: {
        google: {
          thinkingConfig: {
            thinkingLevel: effort,
            includeThoughts: true
          }
        }
      },
      temperature: safeTemperature,
      maxOutputTokens: safeMaxTokens
    };
  }

  return {
    providerOptions: {
      google: {
        thinkingConfig: {
          thinkingBudget: GEMINI_25_BUDGET_TOKENS[effort],
          includeThoughts: true
        }
      }
    },
    temperature: safeTemperature,
    maxOutputTokens: safeMaxTokens
  };
}

/**
 * Determine whether a provider error indicates mixed native search + custom function tools are unsupported.
 * @param error Thrown error.
 * @returns True if retrying with native search only is appropriate.
 */
function isMixedToolsUnsupportedError(error: unknown): boolean {
  const err = error as { message?: unknown; statusCode?: unknown; code?: unknown } | null | undefined;
  const message = typeof err?.message === 'string' ? err.message.toLowerCase() : '';
  if (!message) {
    return false;
  }
  const mentionsToolConflict =
    message.includes('cannot be used together') ||
    message.includes('function calling') ||
    message.includes('tool use') ||
    message.includes('google_search') ||
    message.includes('web_search') ||
    message.includes('provider tools') ||
    message.includes('unsupported tool');
  const status = Number(err?.statusCode ?? err?.code);
  return mentionsToolConflict && (status === 400 || !Number.isFinite(status) || status === 0);
}

/**
 * Instantiate the Vercel AI SDK LanguageModel and optional native web search tool for a provider.
 * @param providerId Direct BYOK provider identifier.
 * @param modelId Provider model identifier.
 * @param apiKey Decrypted plaintext API key.
 * @param fetchFn Fetch implementation.
 * @param enableWebSearch Whether to build the provider's native web search tool.
 * @returns LanguageModel and optional native search tool entry.
 */
async function createSdkModelAndSearchTool(
  providerId: DirectByokProviderId,
  modelId: string,
  apiKey: string,
  fetchFn: typeof fetch,
  enableWebSearch: boolean
): Promise<{ languageModel: LanguageModel; nativeSearchTools: Record<string, unknown> | null }> {
  if (providerId === 'openai') {
    const { createOpenAI } = await loadOpenAiModule();
    const provider = createOpenAI({ apiKey, fetch: fetchFn });
    return {
      languageModel: provider(modelId),
      nativeSearchTools: enableWebSearch ? { web_search: provider.tools.webSearch({}) } : null
    };
  }

  if (providerId === 'anthropic') {
    const { createAnthropic } = await loadAnthropicModule();
    const provider = createAnthropic({ apiKey, fetch: fetchFn });
    return {
      languageModel: provider(modelId),
      nativeSearchTools: enableWebSearch ? { web_search: provider.tools.webSearch_20250305({}) } : null
    };
  }

  const { createGoogleGenerativeAI } = await loadGoogleModule();
  const provider = createGoogleGenerativeAI({ apiKey, fetch: fetchFn });
  return {
    languageModel: provider(modelId),
    nativeSearchTools: enableWebSearch ? { google_search: provider.tools.googleSearch({}) } : null
  };
}

/**
 * Parse and validate a direct BYOK target and resolve its decrypted API key.
 * @param deps Transport dependencies.
 * @param fullModelId Full model identifier (<provider>:<modelId>).
 * @param explicitKey Optional pre-resolved credential.
 * @returns Parsed target and API key.
 */
async function requireDirectTarget(
  deps: DirectByokClientDeps,
  fullModelId: string,
  explicitKey?: string
): Promise<{ providerId: DirectByokProviderId; modelId: string; apiKey: string }> {
  const parsed = parseDirectByokModelId(fullModelId);
  if (!parsed) {
    throw new Error(`Invalid direct BYOK model identifier: "${fullModelId}".`);
  }
  const resolvedKey = typeof explicitKey === 'string' && explicitKey.trim().length > 0
    ? explicitKey.trim()
    : await deps.getApiKey(parsed.providerId);
  if (!resolvedKey || !resolvedKey.trim()) {
    throw new Error(`API key for ${parsed.providerId} is not configured.`);
  }
  return {
    providerId: parsed.providerId,
    modelId: parsed.modelId,
    apiKey: resolvedKey.trim()
  };
}

/**
 * Transcribe an audio ArrayBuffer using the OpenAI Whisper / Audio Transcriptions endpoint directly.
 * @param apiKey Plaintext OpenAI API key.
 * @param arrayBuffer Raw audio buffer (audio/webm).
 * @param model Optional transcription model identifier (defaults to whisper-1).
 * @param fetchFn Optional fetch implementation.
 * @returns Transcribed text.
 */
export async function transcribeAudioWithOpenAi(
  apiKey: string,
  arrayBuffer: ArrayBuffer,
  model = 'whisper-1',
  fetchFn: typeof fetch = fetch
): Promise<string> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('OpenAI API key is required for voice transcription.');
  }
  const rawModel = typeof model === 'string' && model.trim().length > 0 ? model.trim() : 'whisper-1';
  const normalizedModel = rawModel.startsWith('openai/') ? rawModel.slice('openai/'.length) : rawModel;

  const formData = new FormData();
  const audioBlob = new Blob([arrayBuffer], { type: 'audio/webm' });
  formData.append('file', audioBlob, 'audio.webm');
  formData.append('model', normalizedModel);

  const response = await fetchFn('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`
    },
    body: formData
  });

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    const detail = rawBody.trim() ? `: ${rawBody.trim().slice(0, 200)}` : '';
    throw new Error(`OpenAI transcription error ${response.status}${detail}`);
  }

  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload?.text !== 'string') {
    throw new Error('Invalid transcription response format from OpenAI.');
  }
  return payload.text;
}

/**
 * Emit any final SDK source citations that were not already emitted during stream consumption.
 * @param result AI SDK streamText result object.
 * @param onEvent Stream event callback.
 */
async function emitFinalResultSources(
  result: { sources?: PromiseLike<unknown[]> | unknown[] },
  onEvent?: (event: ProviderStreamEvent) => void
): Promise<void> {
  if (!onEvent || !result?.sources) {
    return;
  }
  const sources = await Promise.resolve(result.sources).catch(() => []);
  if (!Array.isArray(sources)) {
    return;
  }
  for (const item of sources) {
    const sourceRecord = item as { sourceType?: unknown; url?: unknown; title?: unknown } | null;
    if (sourceRecord?.sourceType === 'url' && typeof sourceRecord.url === 'string' && sourceRecord.url.trim()) {
      onEvent({
        type: 'source',
        source: {
          url: sourceRecord.url.trim(),
          title: typeof sourceRecord.title === 'string' ? sourceRecord.title.trim() : ''
        }
      });
    }
  }
}

/**
 * Execute one streaming pass against a direct BYOK provider.
 * @param params Stream execution parameters and merged tools.
 * @returns Normalized ProviderStreamResult.
 */
async function runDirectStreamPass(params: {
  languageModel: LanguageModel;
  requestPayload: { system?: string; messages: unknown[] };
  mergedTools: Record<string, unknown> | undefined;
  streamParams: ProviderStreamParams;
  providerOptions: DirectByokProviderOptionsResult;
  consumeFullStream: OpenAiCompatibleClientAiHelpers['consumeFullStream'];
}): Promise<ProviderStreamResult> {
  const { languageModel, requestPayload, mergedTools, streamParams, providerOptions, consumeFullStream } = params;
  const hasTools = Boolean(mergedTools && Object.keys(mergedTools).length > 0);

  if (streamParams.enableWebSearch) {
    streamParams.onEvent?.({ type: 'web-search', active: true });
  }

  try {
    const result = streamText({
      model: languageModel,
      system: requestPayload.system,
      messages: requestPayload.messages as never,
      tools: hasTools ? (mergedTools as never) : undefined,
      toolChoice: hasTools ? (streamParams.toolChoice as never) : undefined,
      activeTools: hasTools ? streamParams.activeTools : undefined,
      stopWhen: hasTools ? (streamParams.stopWhen as never) : undefined,
      temperature: providerOptions.temperature,
      maxOutputTokens: providerOptions.maxOutputTokens,
      providerOptions: providerOptions.providerOptions as never,
      abortSignal: streamParams.signal
    });

    const { fullText, streamError } = await consumeFullStream({
      result,
      onDelta: streamParams.onDelta,
      onEvent: streamParams.onEvent,
      traceLabel: streamParams.traceLabel
    });

    if (streamError) {
      throw streamError;
    }

    await emitFinalResultSources(result as unknown as { sources?: PromiseLike<unknown[]> }, streamParams.onEvent);

    const finalText = await result.text;
    const text = typeof finalText === 'string' ? finalText : fullText;
    const steps = await Promise.resolve(result.steps).catch(() => []);
    const toolCalls = await Promise.resolve(result.toolCalls).catch(() => []);
    const toolResults = await Promise.resolve(result.toolResults).catch(() => []);
    const responseMeta = await Promise.resolve(result.response).catch(() => null);
    const totalUsage = await Promise.resolve(result.totalUsage).catch(() => undefined);
    const usageMeta = await Promise.resolve(result.usage).catch(() => undefined);
    const providerMetadata = await Promise.resolve(result.providerMetadata).catch(() => undefined);
    const usage = extractSdkTurnUsage({
      totalUsage,
      usage: usageMeta,
      steps: Array.isArray(steps) ? steps : [],
      providerMetadata
    });

    return {
      text,
      model: streamParams.model,
      steps: Array.isArray(steps) ? steps : [],
      toolCalls: Array.isArray(toolCalls) ? toolCalls : [],
      toolResults: Array.isArray(toolResults) ? toolResults : [],
      responseMessages: Array.isArray(responseMeta?.messages)
        ? (responseMeta.messages as ProviderStreamResult['responseMessages'])
        : [],
      usage
    };
  } finally {
    if (streamParams.enableWebSearch) {
      streamParams.onEvent?.({ type: 'web-search', active: false });
    }
  }
}

/**
 * Create streaming and non-streaming transport functions for Direct BYOK provider adapters.
 * @param deps Key resolver, AI helpers, and optional fetch implementation.
 * @returns Transport methods for streamCompletion and generateCompletion.
 */
export function createDirectByokTransport(deps: DirectByokClientDeps): {
  streamChatCompletion: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  generateChatCompletion: (params: ProviderGenerateParams) => Promise<ProviderGenerateResult>;
} {
  const baseFetch = deps.fetchFn ?? fetch;
  const { buildRequestPayload, consumeFullStream, normalizeProviderError } = deps.aiHelpers;

  return {
    async streamChatCompletion(params: ProviderStreamParams): Promise<ProviderStreamResult> {
      const target = await requireDirectTarget(deps, params.model, params.apiKey);
      const { languageModel, nativeSearchTools } = await createSdkModelAndSearchTool(
        target.providerId,
        target.modelId,
        target.apiKey,
        baseFetch,
        params.enableWebSearch
      );
      const providerOptions = buildDirectByokProviderOptions(
        target.providerId,
        target.modelId,
        params.reasoningEffort,
        params.temperature,
        params.maxTokens,
        Boolean(params.enablePromptCaching)
      );
      const requestPayload = buildRequestPayload({
        promptText: params.promptText,
        messages: params.messages,
        attachments: params.attachments,
        injectDateSystemMessage: params.injectDateSystemMessage
      });

      const localTools = params.tools && Object.keys(params.tools).length > 0 ? params.tools : null;
      const mergedTools = {
        ...(localTools ?? {}),
        ...(nativeSearchTools ?? {})
      };
      const mergedActiveTools = Array.isArray(params.activeTools) && nativeSearchTools
        ? Array.from(new Set([...params.activeTools, ...Object.keys(nativeSearchTools)]))
        : params.activeTools;

      try {
        return await runDirectStreamPass({
          languageModel,
          requestPayload,
          mergedTools: Object.keys(mergedTools).length > 0 ? mergedTools : undefined,
          streamParams: {
            ...params,
            activeTools: mergedActiveTools
          },
          providerOptions,
          consumeFullStream
        });
      } catch (error) {
        if (nativeSearchTools && localTools && isMixedToolsUnsupportedError(error)) {
          params.onEvent?.({
            type: 'status',
            statusText: 'Retrying with provider web search only...'
          });
          try {
            return await runDirectStreamPass({
              languageModel,
              requestPayload,
              mergedTools: nativeSearchTools,
              streamParams: {
                ...params,
                activeTools: undefined
              },
              providerOptions,
              consumeFullStream
            });
          } catch (retryError) {
            throw normalizeProviderError(retryError);
          }
        }
        throw normalizeProviderError(error);
      }
    },

    async generateChatCompletion(params: ProviderGenerateParams): Promise<ProviderGenerateResult> {
      const target = await requireDirectTarget(deps, params.model, params.apiKey);
      const { languageModel } = await createSdkModelAndSearchTool(
        target.providerId,
        target.modelId,
        target.apiKey,
        baseFetch,
        false
      );
      const requestPayload = buildRequestPayload({
        promptText: params.promptText,
        messages: params.messages,
        attachments: params.attachments,
        injectDateSystemMessage: false
      });

      try {
        const result = await generateText({
          model: languageModel,
          system: requestPayload.system,
          messages: requestPayload.messages as never
        });
        const usage = extractSdkTurnUsage({
          totalUsage: result.totalUsage,
          usage: result.usage,
          steps: Array.isArray(result.steps) ? result.steps : [],
          providerMetadata: result.providerMetadata
        });
        return {
          text: typeof result.text === 'string' ? result.text : '',
          usage
        };
      } catch (error) {
        throw normalizeProviderError(error);
      }
    }
  };
}
