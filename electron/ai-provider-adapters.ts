import { isOpenAiCompatibleModelId } from '../src/shared/openai-compatible-presets';

export type ProviderId = 'openrouter' | 'chatgpt' | 'openai-compatible';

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
  messages?: ProviderMessage[];
  promptText?: string;
  attachments?: unknown[];
}

export interface ProviderGenerateResult {
  text?: string;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly missingCredentialMessage: string;
  readonly requiresCredential?: boolean;
  readonly supportsFallbackCandidates: boolean;
  readonly usesSearchPlanningPass: boolean;
  readonly fallbackTitleToPromptOnError: boolean;
  readonly supportsToolFallbackWithoutTools?: boolean;
  matchesModel(modelId: string): boolean;
  resolveCredential(modelId?: string): Promise<string | null>;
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

export interface OpenAiCompatibleAdapterDeps {
  resolveCredentialForModel: (modelId?: string) => Promise<{
    credential: string | null;
    requiresCredential: boolean;
    missingMessage?: string;
  }>;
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
    supportsFallbackCandidates: true,
    usesSearchPlanningPass: true,
    fallbackTitleToPromptOnError: false,

    matchesModel(modelId: string): boolean {
      return (
        typeof modelId === 'string' &&
        modelId.trim().length > 0 &&
        !isChatGptModelId(modelId) &&
        !isOpenAiCompatibleModelId(modelId)
      );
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

export interface ChatGptAdapterDeps {
  getAccessToken: () => Promise<string | null>;
  streamChatCompletion: (params: ProviderStreamParams) => Promise<ProviderStreamResult>;
  generateChatCompletion: (params: ProviderGenerateParams) => Promise<ProviderGenerateResult>;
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
 * Create the OpenAI-compatible & local models provider adapter.
 * @param deps Injected profile credential resolver and transport functions.
 * @returns ProviderAdapter configured for OpenAI-compatible endpoints.
 */
export function createOpenAiCompatibleProviderAdapter(deps: OpenAiCompatibleAdapterDeps): ProviderAdapter {
  return {
    id: 'openai-compatible',
    missingCredentialMessage: 'Endpoint API key is missing.',
    requiresCredential: false,
    supportsFallbackCandidates: false,
    usesSearchPlanningPass: false,
    fallbackTitleToPromptOnError: true,
    supportsToolFallbackWithoutTools: true,

    matchesModel(modelId: string): boolean {
      return isOpenAiCompatibleModelId(modelId);
    },

    async resolveCredential(modelId?: string): Promise<string | null> {
      const resolved = await deps.resolveCredentialForModel(modelId);
      if (resolved.requiresCredential && (!resolved.credential || !resolved.credential.trim())) {
        throw new Error(resolved.missingMessage || 'API key is required for this endpoint.');
      }
      return typeof resolved.credential === 'string' && resolved.credential.trim().length > 0
        ? resolved.credential.trim()
        : null;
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
