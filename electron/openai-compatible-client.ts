import type { createOpenAICompatible as CreateOpenAICompatibleFn } from '@ai-sdk/openai-compatible';
import { generateText, streamText, type LanguageModel } from 'ai';
import { getOpenAiCompatiblePreset, parseOpenAiCompatModelId } from '../src/shared/openai-compatible-presets';
import { extractSdkTurnUsage } from './ai-usage-extractor';
import type {
  ProviderGenerateParams,
  ProviderGenerateResult,
  ProviderStreamEvent,
  ProviderStreamParams,
  ProviderStreamResult
} from './ai-provider-adapters';
import type { SanitizedOpenAiCompatibleProfile } from './openai-compatible-manager';

export interface OpenAiCompatibleClientAiHelpers {
  buildRequestPayload: (params: {
    promptText?: string;
    messages?: unknown[];
    attachments?: unknown[];
    injectDateSystemMessage?: boolean;
  }) => { system?: string; messages: unknown[] };
  consumeFullStream: (params: {
    result: unknown;
    onDelta?: (delta: { fullText: string; model?: string }) => void;
    onEvent?: (event: ProviderStreamEvent) => void;
    traceLabel?: string;
  }) => Promise<{ fullText: string; streamError: Error | null }>;
  normalizeProviderError: (error: unknown) => Error;
}

export interface OpenAiCompatibleClientDeps {
  resolveTarget: (fullModelId: string) => OpenAiCompatibleResolvedTarget | null;
  aiHelpers: OpenAiCompatibleClientAiHelpers;
  fetchFn?: typeof fetch;
}

interface SearchResultCandidate {
  url?: unknown;
  title?: unknown;
}

/**
 * Extract citation sources from Alibaba DashScope search_info payloads.
 * @param payload Parsed JSON response or SSE chunk.
 * @param emitEvent Stream event emitter.
 */
function emitAlibabaSearchCitations(
  payload: unknown,
  emitEvent: (event: ProviderStreamEvent) => void
): void {
  const root = payload as {
    search_info?: { search_results?: SearchResultCandidate[] };
    choices?: Array<{
      delta?: { search_info?: { search_results?: SearchResultCandidate[] } };
      message?: { search_info?: { search_results?: SearchResultCandidate[] } };
    }>;
  } | null;

  const candidates: SearchResultCandidate[] = [];
  if (Array.isArray(root?.search_info?.search_results)) {
    candidates.push(...root.search_info.search_results);
  }
  if (Array.isArray(root?.choices)) {
    for (const choice of root.choices) {
      if (Array.isArray(choice?.delta?.search_info?.search_results)) {
        candidates.push(...choice.delta.search_info.search_results);
      }
      if (Array.isArray(choice?.message?.search_info?.search_results)) {
        candidates.push(...choice.message.search_info.search_results);
      }
    }
  }

  for (const item of candidates) {
    const url = typeof item?.url === 'string' ? item.url.trim() : '';
    if (!url) {
      continue;
    }
    const title = typeof item?.title === 'string' ? item.title.trim() : '';
    emitEvent({
      type: 'source',
      source: { url, title }
    });
  }
}

/**
 * Build a preset-specific request/response hook for OpenAiCompatibleAdapter.
 * @param profile Saved endpoint profile metadata.
 * @param enableWebSearch Whether Web Access is enabled for the request.
 * @returns PresetRequestHook or null when no customization is needed.
 */
export function buildPresetRequestHook(
  profile: SanitizedOpenAiCompatibleProfile,
  enableWebSearch: boolean
): PresetRequestHook | null {
  if (profile.presetId === 'alibaba' && enableWebSearch) {
    const searchStrategy = profile.alibabaSearchStrategy ?? 'turbo';
    return {
      emitsWebSearchStatus: true,
      transformBody: (body) => ({
        ...body,
        enable_search: true,
        search_options: {
          enable_source: true,
          search_strategy: searchStrategy
        }
      }),
      inspectPayload: (payload, emitEvent) => {
        emitAlibabaSearchCitations(payload, emitEvent);
      }
    };
  }

  return null;
}

/**
 * Parse and inspect SSE data lines from a cloned Response stream for provider-specific citations.
 * @param body ReadableStream from cloned Response.
 * @param inspectPayload Payload inspector callback.
 * @param emitEvent Stream event emitter.
 */
async function inspectSseBodyStream(
  body: ReadableStream<Uint8Array>,
  inspectPayload: (payload: unknown, emitEvent: (event: ProviderStreamEvent) => void) => void,
  emitEvent: (event: ProviderStreamEvent) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data:')) {
          continue;
        }
        const rawData = line.slice(5).trim();
        if (!rawData || rawData === '[DONE]') {
          continue;
        }
        try {
          const parsed = JSON.parse(rawData);
          inspectPayload(parsed, emitEvent);
        } catch {
          continue;
        }
      }
    }
  } catch {
    return;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Wrap fetch to apply preset-level JSON body transformations and inspect SSE/JSON responses.
 * @param baseFetch Underlying fetch implementation.
 * @param hook Preset request/response hook.
 * @param emitEvent Stream event emitter.
 * @returns Fetch function compatible with @ai-sdk/openai-compatible.
 */
export function createFetchWithPresetHook(
  baseFetch: typeof fetch,
  hook: PresetRequestHook | null,
  emitEvent?: (event: ProviderStreamEvent) => void
): typeof fetch {
  if (!hook) {
    return baseFetch;
  }

  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    let nextInit = init;
    if (hook.transformBody && typeof init?.body === 'string') {
      try {
        const parsed = JSON.parse(init.body) as Record<string, unknown>;
        const transformed = hook.transformBody(parsed);
        nextInit = {
          ...init,
          body: JSON.stringify(transformed)
        };
      } catch {
        nextInit = init;
      }
    }

    if (hook.emitsWebSearchStatus && emitEvent) {
      emitEvent({ type: 'web-search', active: true });
    }

    const response = await baseFetch(input, nextInit);

    if (hook.inspectPayload && emitEvent && response.ok && response.body) {
      const contentType = response.headers.get('content-type') || '';
      const cloned = response.clone();
      if (contentType.includes('text/event-stream')) {
        void inspectSseBodyStream(cloned.body!, hook.inspectPayload, emitEvent);
      } else if (contentType.includes('application/json')) {
        void cloned.json()
          .then((payload) => hook.inspectPayload?.(payload, emitEvent))
          .catch(() => undefined);
      }
    }

    return response;
  };
}

const importEsm = new Function('specifier', 'return import(specifier)') as <T>(specifier: string) => Promise<T>;
let cachedOpenAiCompatibleModule: Promise<{ createOpenAICompatible: typeof CreateOpenAICompatibleFn }> | null = null;

/**
 * Lazily load the ESM-only @ai-sdk/openai-compatible package from CommonJS Electron.
 * @returns Module exports containing createOpenAICompatible.
 */
function loadOpenAiCompatibleModule(): Promise<{ createOpenAICompatible: typeof CreateOpenAICompatibleFn }> {
  if (!cachedOpenAiCompatibleModule) {
    cachedOpenAiCompatibleModule = importEsm<{ createOpenAICompatible: typeof CreateOpenAICompatibleFn }>(
      '@ai-sdk/openai-compatible'
    );
  }
  return cachedOpenAiCompatibleModule;
}

/**
 * Create a LanguageModel instance for an OpenAI-compatible target using @ai-sdk/openai-compatible.
 * @param target Resolved profile, decrypted key, and provider model ID.
 * @param fetchFn Fetch implementation (optionally wrapped by preset hook).
 * @returns AI SDK LanguageModel.
 */
async function buildOpenAiCompatibleLanguageModel(
  target: OpenAiCompatibleResolvedTarget,
  fetchFn: typeof fetch
): Promise<LanguageModel> {
  const { createOpenAICompatible } = await loadOpenAiCompatibleModule();
  const preset = getOpenAiCompatiblePreset(target.profile.presetId);
  const provider = createOpenAICompatible({
    name: target.profile.presetId,
    baseURL: target.profile.baseUrl,
    ...(target.apiKey ? { apiKey: target.apiKey } : {}),
    includeUsage: preset.supportsStreamUsage,
    fetch: fetchFn
  });
  return provider.chatModel(target.modelId);
}

/**
 * Map a promise rejection or connection failure into a user-friendly OpenAI-compatible error.
 * @param error Thrown error.
 * @param target Target profile metadata.
 * @returns Normalized Error.
 */
function normalizeOpenAiCompatibleError(
  error: unknown,
  target: OpenAiCompatibleResolvedTarget,
  normalizeProviderError: (error: unknown) => Error
): Error {
  const normalized = normalizeProviderError(error);
  const message = normalized.message || '';
  const lower = message.toLowerCase();
  if (
    lower.includes('econnrefused') ||
    lower.includes('fetch failed') ||
    lower.includes('cannot connect to api')
  ) {
    return new Error(
      `Could not connect to ${target.profile.name} (${target.profile.baseUrl}). Make sure the server is running and reachable.`
    );
  }
  return normalized;
}

/**
 * Resolve a target profile and provider model ID or throw a descriptive error.
 * @param deps Client dependencies.
 * @param fullModelId Full model identifier (openai-compat:<profileId>:<modelId>).
 * @returns Resolved target.
 */
function requireResolvedTarget(
  deps: OpenAiCompatibleClientDeps,
  fullModelId: string
): OpenAiCompatibleResolvedTarget {
  const parsed = parseOpenAiCompatModelId(fullModelId);
  if (!parsed) {
    throw new Error(`Invalid OpenAI-compatible model identifier: "${fullModelId}".`);
  }
  const target = deps.resolveTarget(fullModelId);
  if (!target) {
    throw new Error(`Configured endpoint profile "${parsed.profileId}" was not found.`);
  }
  return target;
}

export interface PresetRequestHook {
  transformBody?: (body: Record<string, unknown>) => Record<string, unknown>;
  inspectPayload?: (payload: unknown, emitEvent: (event: ProviderStreamEvent) => void) => void;
  emitsWebSearchStatus?: boolean;
}

export interface OpenAiCompatibleResolvedTarget {
  profile: SanitizedOpenAiCompatibleProfile;
  apiKey: string | null;
  modelId: string;
}

/**
 * Create streaming and non-streaming transport functions for OpenAiCompatibleAdapter.
 * @param deps Target resolver, AI helpers, and optional fetch implementation.
 * @returns Transport methods for streamCompletion and generateCompletion.
 */
export function createOpenAiCompatibleTransport(deps: OpenAiCompatibleClientDeps): {
  streamChatCompletion: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  generateChatCompletion: (params: ProviderGenerateParams) => Promise<ProviderGenerateResult>;
} {
  const baseFetch = deps.fetchFn ?? fetch;
  const { buildRequestPayload, consumeFullStream, normalizeProviderError } = deps.aiHelpers;

  return {
    async streamChatCompletion(params: ProviderStreamParams): Promise<ProviderStreamResult> {
      const target = requireResolvedTarget(deps, params.model);
      const hook = buildPresetRequestHook(target.profile, params.enableWebSearch);
      const requestFetch = createFetchWithPresetHook(baseFetch, hook, params.onEvent);
      const languageModel = await buildOpenAiCompatibleLanguageModel(target, requestFetch);

      const requestPayload = buildRequestPayload({
        promptText: params.promptText,
        messages: params.messages,
        attachments: params.attachments,
        injectDateSystemMessage: params.injectDateSystemMessage
      });

      try {
        const result = streamText({
          model: languageModel,
          system: requestPayload.system,
          messages: requestPayload.messages as never,
          tools: params.tools as never,
          toolChoice: params.toolChoice as never,
          activeTools: params.activeTools,
          stopWhen: params.stopWhen as never,
          temperature: typeof params.temperature === 'number' && Number.isFinite(params.temperature)
            ? params.temperature
            : undefined,
          maxOutputTokens: typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens)
            ? params.maxTokens
            : undefined,
          abortSignal: params.signal
        });

        const { fullText, streamError } = await consumeFullStream({
          result,
          onDelta: params.onDelta,
          onEvent: params.onEvent,
          traceLabel: params.traceLabel
        });

        if (streamError) {
          throw streamError;
        }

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
          model: params.model,
          steps: Array.isArray(steps) ? steps : [],
          toolCalls: Array.isArray(toolCalls) ? toolCalls : [],
          toolResults: Array.isArray(toolResults) ? toolResults : [],
          responseMessages: Array.isArray(responseMeta?.messages)
            ? (responseMeta.messages as ProviderStreamResult['responseMessages'])
            : [],
          usage
        };
      } catch (error) {
        throw normalizeOpenAiCompatibleError(error, target, normalizeProviderError);
      }
    },

    async generateChatCompletion(params: ProviderGenerateParams): Promise<ProviderGenerateResult> {
      const target = requireResolvedTarget(deps, params.model);
      const languageModel = await buildOpenAiCompatibleLanguageModel(target, baseFetch);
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
        throw normalizeOpenAiCompatibleError(error, target, normalizeProviderError);
      }
    }
  };
}
