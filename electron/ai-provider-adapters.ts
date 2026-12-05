import {
  isOpenAiCompatibleModelId,
  stripOpenAiCompatiblePrefix
} from '../src/shared/openai-compatible';

export type ProviderId = 'openrouter' | 'chatgpt' | 'openai-compatible';

export interface ProviderEndpoint {
  baseUrl: string;
  apiKey: string;
}

export interface ProviderMessage {
  role: string;
  content: unknown;
}

export interface ProviderStreamEvent {
  type: string;
  active?: boolean;
  source?: {
    url?: string;
    title?: string;
  };
  text?: string;
  toolName?: string;
  statusText?: string;
}

export interface ProviderStreamParams {
  apiKey: string;
  model: string;
  endpoint?: ProviderEndpoint | null;
  fallbackModels?: string[] | null;
  promptText: string;
  messages: ProviderMessage[];
  attachments?: unknown[];
  enableWebSearch: boolean;
  temperature?: number;
  maxTokens?: number;
  allowedModels?: string[] | null;
  webPluginOptions?: Record<string, unknown> | null;
  tools?: Record<string, unknown>;
  toolChoice?: unknown;
  activeTools?: string[];
  stopWhen?: unknown;
  signal: AbortSignal;
  injectDateSystemMessage: boolean;
  costQualityTradeoff?: number;
  reasoningEffort?: string | null;
  traceLabel: string;
  onEvent: (event: ProviderStreamEvent) => void;
  onDelta: (delta: { fullText: string; model?: string }) => void;
}

export interface ProviderStreamResult {
  text?: string;
  model?: string;
  toolCalls?: unknown[];
  toolResults?: unknown[];
  responseMessages?: ProviderMessage[];
  steps?: unknown[];
}

export interface ProviderGenerateParams {
  apiKey: string;
  model: string;
  messages: ProviderMessage[];
  endpoint?: ProviderEndpoint | null;
}

export interface ProviderGenerateResult {
  text?: string;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly missingCredentialMessage: string;
  readonly requiresCredential: boolean;
  readonly supportsFallbackCandidates: boolean;
  readonly usesSearchPlanningPass: boolean;
  readonly fallbackTitleToPromptOnError: boolean;
  matchesModel(modelId: string): boolean;
  resolveCredential(): Promise<string | null>;
  resolveTitleModel(activeModel: string | null): string | null;
  streamCompletion(params: ProviderStreamParams): Promise<ProviderStreamResult>;
  generateCompletion(params: ProviderGenerateParams): Promise<ProviderGenerateResult>;
}

export interface OpenRouterAdapterDeps {
  getApiKey: () => string | null | Promise<string | null>;
  getTitleModel: () => string | null;
  streamChatCompletion: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  generateChatCompletion: (params: ProviderGenerateParams) => Promise<ProviderGenerateResult>;
}

export interface ChatGptAdapterDeps {
  getAccessToken: () => Promise<string | null>;
  streamChatCompletion: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  generateChatCompletion: (params: ProviderGenerateParams) => Promise<ProviderGenerateResult>;
}

export interface OpenAiCompatibleAdapterDeps {
  getEndpoint: () => ProviderEndpoint | null;
  streamChatCompletion: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  generateChatCompletion: (params: ProviderGenerateParams) => Promise<ProviderGenerateResult>;
}

/**
 * Determine whether a model identifier targets the ChatGPT subscriber provider.
 * @param modelId Model identifier to inspect.
 * @returns True when the model belongs to ChatGPT Plan.
 */
export function isChatGptModelId(modelId: unknown): boolean {
  return typeof modelId === 'string' && (modelId.startsWith('chatgpt:') || modelId === 'chatgpt');
}

/**
 * Create the OpenRouter provider adapter wrapping the shared AI SDK client.
 * @param deps Injected OpenRouter credential, title model, and transport functions.
 * @returns ProviderAdapter configured for OpenRouter.
 */
export function createOpenRouterProviderAdapter(deps: OpenRouterAdapterDeps): ProviderAdapter {
  return {
    id: 'openrouter',
    missingCredentialMessage: 'OpenRouter API key is missing.',
    requiresCredential: true,
    supportsFallbackCandidates: true,
    usesSearchPlanningPass: true,
    fallbackTitleToPromptOnError: false,

    matchesModel(modelId: string): boolean {
      return typeof modelId === 'string'
        && modelId.trim().length > 0
        && !isChatGptModelId(modelId)
        && !isOpenAiCompatibleModelId(modelId);
    },

    async resolveCredential(): Promise<string | null> {
      const key = await deps.getApiKey();
      return typeof key === 'string' && key.trim().length > 0 ? key : null;
    },

    resolveTitleModel(): string | null {
      const titleModel = deps.getTitleModel();
      return typeof titleModel === 'string' && titleModel.trim().length > 0 ? titleModel.trim() : null;
    },

    streamCompletion(params: ProviderStreamParams): Promise<ProviderStreamResult> {
      return deps.streamChatCompletion(params);
    },

    generateCompletion(params: ProviderGenerateParams): Promise<ProviderGenerateResult> {
      return deps.generateChatCompletion(params);
    }
  };
}

/**
 * Create the ChatGPT subscriber provider adapter wrapping the shared AI SDK client.
 * @param deps Injected ChatGPT token resolver and transport functions.
 * @returns ProviderAdapter configured for ChatGPT Plan.
 */
export function createChatGptProviderAdapter(deps: ChatGptAdapterDeps): ProviderAdapter {
  return {
    id: 'chatgpt',
    missingCredentialMessage: 'ChatGPT account is not connected.',
    requiresCredential: true,
    supportsFallbackCandidates: false,
    usesSearchPlanningPass: false,
    fallbackTitleToPromptOnError: true,

    matchesModel(modelId: string): boolean {
      return isChatGptModelId(modelId);
    },

    async resolveCredential(): Promise<string | null> {
      const token = await deps.getAccessToken();
      return typeof token === 'string' && token.trim().length > 0 ? token : null;
    },

    resolveTitleModel(activeModel: string | null): string | null {
      return typeof activeModel === 'string' && activeModel.trim().length > 0 ? activeModel.trim() : null;
    },

    streamCompletion(params: ProviderStreamParams): Promise<ProviderStreamResult> {
      return deps.streamChatCompletion(params);
    },

    generateCompletion(params: ProviderGenerateParams): Promise<ProviderGenerateResult> {
      return deps.generateChatCompletion(params);
    }
  };
}

/**
 * Create the generic OpenAI-compatible provider adapter for local or third-party endpoints.
 * @param deps Injected endpoint resolver and transport functions.
 * @returns ProviderAdapter configured for an OpenAI-compatible endpoint.
 */
export function createOpenAiCompatibleProviderAdapter(deps: OpenAiCompatibleAdapterDeps): ProviderAdapter {
  const missingEndpointMessage =
    'OpenAI-compatible endpoint is not configured. Add a base URL in Settings > Custom Endpoint.';

  return {
    id: 'openai-compatible',
    missingCredentialMessage: missingEndpointMessage,
    requiresCredential: false,
    supportsFallbackCandidates: false,
    usesSearchPlanningPass: false,
    fallbackTitleToPromptOnError: true,

    matchesModel(modelId: string): boolean {
      return isOpenAiCompatibleModelId(modelId);
    },

    async resolveCredential(): Promise<string | null> {
      const endpoint = deps.getEndpoint();
      if (!endpoint) {
        throw new Error(missingEndpointMessage);
      }
      return endpoint.apiKey;
    },

    resolveTitleModel(activeModel: string | null): string | null {
      const bareModel = stripOpenAiCompatiblePrefix(activeModel);
      return bareModel.length > 0 ? bareModel : null;
    },

    async streamCompletion(params: ProviderStreamParams): Promise<ProviderStreamResult> {
      const endpoint = deps.getEndpoint();
      if (!endpoint) {
        throw new Error(missingEndpointMessage);
      }
      const result = await deps.streamChatCompletion({
        ...params,
        model: stripOpenAiCompatiblePrefix(params.model),
        endpoint
      });
      return { ...result, model: params.model };
    },

    generateCompletion(params: ProviderGenerateParams): Promise<ProviderGenerateResult> {
      const endpoint = deps.getEndpoint();
      if (!endpoint) {
        return Promise.reject(new Error(missingEndpointMessage));
      }
      return deps.generateChatCompletion({
        ...params,
        model: stripOpenAiCompatiblePrefix(params.model),
        endpoint
      });
    }
  };
}
