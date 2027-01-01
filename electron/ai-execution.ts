import { hasToolCall, stepCountIs } from 'ai';
import { mergeTurnUsages, type TurnUsage } from '../src/shared/token-usage';
import {
  compactToolActivityForPersistence,
  type ToolActivityEntry,
  type ToolLifecycleEvent
} from '../src/shared/tool-runtime';
import type {
  ProviderAdapter,
  ProviderId,
  ProviderMessage,
  ProviderStreamEvent,
  ProviderStreamResult
} from './ai-provider-adapters';
import {
  createBuiltInToolRegistrations,
  resolveEffectiveToolStepBudget,
  ToolApprovalGate,
  ToolRuntime,
  type ToolRegistration
} from './tool-runtime';

export interface RouteOptions {
  correlationId?: string | null;
  reasoningEffort?: string | null;
}

export interface RequestRoute {
  providerId: ProviderId;
  model: string;
  fallbackModels: string[] | null;
  allowedModels: string[] | null;
  selectedModel: string;
  routingMode: string;
  localFallbackCandidates: string[];
  costQualityTradeoff?: number;
}

export interface SearchOrchestratorAdapter {
  resolveEvaluationModel(params: { selectedModel: string }): string;
  buildToolCallConfig(): { tools: Record<string, unknown>; toolChoice?: unknown };
  shouldRunSearchRequest(result: ProviderStreamResult): boolean;
  extractGeneratedQueryFromResult(result: ProviderStreamResult): string | null;
  buildSearchAugmentedMessages(messages: ProviderMessage[], generatedQuery: string | null): ProviderMessage[];
}

export interface WebFetchToolFactoryContext {
  providerId: ProviderId;
  credential: string;
  model: string | null;
  onEscalationStart: (reason?: string) => void;
}

export type WebFetchToolFactory = (context: WebFetchToolFactoryContext) => Record<string, unknown> | null;

export interface WebSearchToolResolution {
  strategy: 'native' | 'tool' | 'disabled';
  providerLabel?: string;
  tools?: Record<string, unknown>;
}

export type WebSearchToolResolver = (context: {
  providerId: ProviderId;
  model: string;
  hasNativeWebSearch: boolean;
}) => WebSearchToolResolution | null;

export interface AttachmentHydratorAdapter {
  hydrateMessagesForProvider: (
    messages: Array<{ role: string; content: unknown; attachments?: unknown[] }>,
    options: {
      supportsNativePdf: boolean;
      supportsNativeVideo?: boolean;
      providerId?: string;
      modelId?: string;
      credential?: string | null;
      onStatus?: (statusText: string) => void;
    }
  ) => ProviderMessage[] | Promise<ProviderMessage[]>;
  createToolsForMessages?: (
    messages: Array<{ role: string; content: unknown; attachments?: unknown[] }>,
    options: { supportsNativePdf: boolean; supportsNativeVideo?: boolean }
  ) => Record<string, unknown> | null;
}

export interface AiExecutionRoutingDeps {
  normalizeLegacyModelId: (modelId: string) => string;
  normalizeProvider: (providerRaw: string) => string | null;
  getProviderOverrides: () => Record<string, string> | null;
  getGlobalDefaultModel: (providerKey: string, options: RouteOptions) => string | null;
}

export interface AiExecutionEngineDeps {
  providers: ProviderAdapter[];
  routing: AiExecutionRoutingDeps;
  webSearchOrchestrator?: SearchOrchestratorAdapter | null;
  createWebFetchTools?: WebFetchToolFactory | null;
  resolveWebSearchForRequest?: WebSearchToolResolver | null;
  attachmentManager?: AttachmentHydratorAdapter | null;
  toolApprovalGate?: ToolApprovalGate | null;
  estimateCost?: (params: { providerId: ProviderId; model: string; usage: TurnUsage }) => number | null;
  delay?: (ms: number) => Promise<void>;
  maxSameCandidateRetries?: number;
  maxToolSteps?: number;
}

export interface CitationSource {
  url: string;
  title: string;
}

export interface ExecuteRequestInput {
  promptText?: string;
  messages?: ProviderMessage[];
  attachments?: unknown[];
  enableWebSearch?: boolean;
  enableWebFetch?: boolean;
  enablePromptCaching?: boolean;
  model: string;
  modelCandidates?: string[];
  fallbackModels?: string[] | null;
  allowedModels?: string[] | null;
  temperature?: number;
  maxTokens?: number;
  costQualityTradeoff?: number;
  reasoningEffort?: string | null;
  credential?: string | null;
  correlationId?: string | null;
  conversationId?: string | null;
  turnIndex?: number | null;
  streamTarget?: 'main' | 'review';
  maxToolSteps?: number | null;
  extraTools?: ToolRegistration[] | null;
}

export interface ExecuteRequestCallbacks {
  onStart?: (info: { providerId: ProviderId; primaryModel: string; candidates: string[]; credential: string }) => void;
  onAttempt?: (info: { model: string; attemptIndex: number; retryCount: number }) => void;
  onResetOutput?: () => void;
  onDelta?: (info: { fullText: string; model?: string }) => void;
  onStatus?: (statusText: string) => void;
  onToolEvent?: (event: ToolLifecycleEvent) => void;
  onComplete?: (info: {
    text: string;
    model: string;
    sources: CitationSource[];
    usage?: TurnUsage | null;
    toolActivity?: ToolActivityEntry[];
    stepLimitReached?: boolean;
  }) => void;
  onCancelled?: (reason: string) => void;
  onError?: (message: string, code?: string) => void;
}

export interface ExecuteRequestOutcome {
  status: 'completed' | 'cancelled' | 'error';
  text?: string;
  model?: string;
  sources?: CitationSource[];
  usage?: TurnUsage | null;
  toolActivity?: ToolActivityEntry[];
  stepLimitReached?: boolean;
  error?: string;
  code?: string;
}

export interface GenerateChatTitleInput {
  promptText: string;
  activeModel?: string | null;
  credential?: string | null;
}

interface SearchPlan {
  shouldSearch: boolean;
  generatedQuery: string | null;
}

interface RetryableErrorShape {
  retryable?: boolean;
  code?: unknown;
  message?: unknown;
  metadata?: {
    error_type?: unknown;
  };
}

interface ActiveExecutionState {
  controller: AbortController;
  providerId: ProviderId;
  abortReason: string | null;
}

const TITLE_SYSTEM_PROMPT =
  'You are a chat title generator. Generate a concise, clear title (3 to 6 words) for the user conversation based on their prompt. Respond ONLY with the title text, with no quotation marks, markdown, or prefixes like "Title:".';

/**
 * Wait for a fixed number of milliseconds.
 * @param ms Delay duration in milliseconds.
 * @returns Promise resolved after the delay.
 */
function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Clean a raw LLM-generated conversation title by removing markdown wrappers and prefixes.
 * @param raw Raw title string returned by a model.
 * @returns Sanitized title string.
 */
export function sanitizeGeneratedTitle(raw: unknown): string {
  if (!raw || typeof raw !== 'string') {
    return '';
  }

  let title = raw.trim();
  title = title.replace(/^["'`“”«»]+|["'`“”«»]+$/g, '').trim();
  title = title.replace(/^(title|subject)\s*:\s*/i, '').trim();
  title = title.replace(/^["'`“”«»]+|["'`“”«»]+$/g, '').trim();
  title = title.replace(/[*_~`]/g, '');
  title = title.replace(/\s+/g, ' ').trim();

  if (title.length > 60) {
    title = `${title.slice(0, 57).trim()}...`;
  }

  return title;
}

/**
 * Build a bounded fallback title from the opening prompt words.
 * @param promptText Opening user prompt text.
 * @returns Sanitized fallback title.
 */
export function buildPromptFallbackTitle(promptText: unknown): string {
  if (!promptText || typeof promptText !== 'string') {
    return '';
  }

  const words = promptText.trim().replace(/\s+/g, ' ').split(' ').slice(0, 5);
  const candidate = words.join(' ');
  const bounded = candidate.length > 40 ? `${candidate.slice(0, 37)}...` : candidate;
  return sanitizeGeneratedTitle(bounded);
}

/**
 * Determine whether a provider error indicates the selected model or endpoint rejected tool schemas.
 * @param error Thrown provider error.
 * @returns True when tools are unsupported by the model/endpoint.
 */
function isToolUnsupportedError(error: unknown): boolean {
  const err = error as { message?: unknown; statusCode?: unknown; code?: unknown } | null | undefined;
  const message = typeof err?.message === 'string' ? err.message.toLowerCase() : '';
  if (!message) {
    return false;
  }
  if (
    message.includes('does not support tools') ||
    message.includes('tools are not supported') ||
    message.includes('tools is not supported') ||
    message.includes('tool use is not supported') ||
    message.includes('function calling is not supported') ||
    message.includes('unsupported tool')
  ) {
    return true;
  }
  const status = Number(err?.statusCode ?? err?.code);
  return status === 400 && (message.includes('tools') || message.includes('function_call'));
}

/**
 * Determine whether a failed model attempt should be retried on the same candidate before falling back.
 * @param error Error thrown by the provider stream.
 * @param retryCount Current retry index for this candidate.
 * @param maxRetries Maximum retries allowed per candidate.
 * @returns True if the candidate should be retried.
 */
export function shouldRetrySameCandidate(error: unknown, retryCount: number, maxRetries: number): boolean {
  if (retryCount >= maxRetries) {
    return false;
  }

  const candidateError = error as RetryableErrorShape | null | undefined;
  if (candidateError?.retryable) {
    return true;
  }

  const errorType = typeof candidateError?.metadata?.error_type === 'string'
    ? candidateError.metadata.error_type.trim().toLowerCase()
    : '';
  if (errorType === 'provider_unavailable' || errorType === 'provider_overloaded' || errorType === 'timeout') {
    return true;
  }

  const numericCode = Number(candidateError?.code);
  const normalizedCode = Number.isInteger(numericCode) ? numericCode : null;
  const message = typeof candidateError?.message === 'string' ? candidateError.message.trim().toLowerCase() : '';
  return normalizedCode === 502 && message.includes('stream ended before a terminal response event');
}

/**
 * Append unlinked citation URLs as a markdown Sources footer when missing from the response text.
 * @param responseText Accumulated assistant response text.
 * @param sources Deduplicated citation sources emitted during streaming.
 * @returns Updated response text and whether sources were appended.
 */
export function appendUnlinkedSources(
  responseText: string,
  sources: CitationSource[]
): { text: string; appended: boolean } {
  if (!Array.isArray(sources) || sources.length === 0) {
    return { text: responseText, appended: false };
  }

  const unlinkedSources = sources.filter((source) => !responseText.includes(source.url));
  if (unlinkedSources.length === 0) {
    return { text: responseText, appended: false };
  }

  const formattedSources = unlinkedSources
    .map((source, index) => `${index + 1}. [${source.title || source.url}](${source.url})`)
    .join('\n');
  return {
    text: `${responseText.trim()}\n\n---\n**Sources:**\n${formattedSources}`,
    appended: true
  };
}

/**
 * Normalize execution messages from explicit message history or a single prompt string.
 * @param messages Optional conversation history array.
 * @param promptText Optional fallback prompt string.
 * @returns Normalized message array.
 */
function buildExecutionMessages(messages: ProviderMessage[] | undefined, promptText: string | undefined): ProviderMessage[] {
  if (Array.isArray(messages) && messages.length > 0) {
    return messages;
  }

  if (typeof promptText === 'string' && promptText.trim().length > 0) {
    return [{ role: 'user', content: promptText.trim() }];
  }

  return [];
}

/**
 * Extract the last non-empty user message text from a conversation history array.
 * @param messages Conversation history array.
 * @returns Last user message text or empty string.
 */
function extractLastUserMessageText(messages: ProviderMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role === 'user' && typeof msg.content === 'string' && msg.content.trim().length > 0) {
      return msg.content.trim();
    }
  }
  return '';
}

/**
 * Build a concise diagnostic label describing one execution loop step.
 * @param params Trace label fields.
 * @returns Formatted trace label string.
 */
function buildTraceLabel(params: {
  candidate: string;
  loopStep: number;
  enableWebSearch: boolean;
  enableWebFetch: boolean;
}): string {
  return [
    `model=${params.candidate}`,
    `step=${params.loopStep}`,
    `webSearch=${params.enableWebSearch ? 'on' : 'off'}`,
    `webFetch=${params.enableWebFetch ? 'on' : 'off'}`
  ].join(' ');
}

/**
 * Deep AI Execution module owning model routing, provider selection, streaming retries,
 * multi-step tool/search orchestration, provider-scoped cancellation, and title generation.
 */
export class AiExecutionEngine {
  private readonly providers: ProviderAdapter[];
  private readonly routing: AiExecutionRoutingDeps;
  private readonly webSearchOrchestrator: SearchOrchestratorAdapter | null;
  private readonly createWebFetchTools: WebFetchToolFactory | null;
  private readonly resolveWebSearchForRequest: WebSearchToolResolver | null;
  private readonly attachmentManager: AttachmentHydratorAdapter | null;
  private readonly toolApprovalGate: ToolApprovalGate;
  private readonly toolRuntime: ToolRuntime;
  private readonly estimateCost: ((params: { providerId: ProviderId; model: string; usage: TurnUsage }) => number | null) | null;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly maxSameCandidateRetries: number;
  private readonly maxToolSteps: number;
  private activeExecution: ActiveExecutionState | null;

  /**
   * Construct an AiExecutionEngine with injected provider adapters and routing dependencies.
   * @param deps Engine dependencies.
   */
  constructor(deps: AiExecutionEngineDeps) {
    this.providers = deps.providers;
    this.routing = deps.routing;
    this.webSearchOrchestrator = deps.webSearchOrchestrator ?? null;
    this.createWebFetchTools = deps.createWebFetchTools ?? null;
    this.resolveWebSearchForRequest = deps.resolveWebSearchForRequest ?? null;
    this.attachmentManager = deps.attachmentManager ?? null;
    this.toolApprovalGate = deps.toolApprovalGate ?? new ToolApprovalGate();
    this.toolRuntime = new ToolRuntime(this.toolApprovalGate);
    this.estimateCost = deps.estimateCost ?? null;
    this.delay = deps.delay ?? defaultDelay;
    this.maxSameCandidateRetries = deps.maxSameCandidateRetries ?? 1;
    this.maxToolSteps = deps.maxToolSteps ?? 5;
    this.activeExecution = null;
  }

  /**
   * Find the provider adapter responsible for a given model identifier.
   * @param modelId Model identifier to match.
   * @returns Matching ProviderAdapter or null when unknown.
   */
  resolveProvider(modelId: string): ProviderAdapter | null {
    for (const provider of this.providers) {
      if (provider.matchesModel(modelId)) {
        return provider;
      }
    }
    return null;
  }

  /**
   * Resolve a user-selected model or provider group into a concrete execution route.
   * @param selectedModel Selected model or provider identifier.
   * @param options Optional correlation and reasoning effort hints.
   * @returns Resolved RequestRoute.
   */
  resolveRoute(selectedModel: string, options: RouteOptions = {}): RequestRoute {
    const directProvider = this.resolveProvider(selectedModel);
    if (directProvider && !directProvider.supportsFallbackCandidates) {
      return {
        providerId: directProvider.id,
        model: selectedModel,
        fallbackModels: null,
        allowedModels: null,
        selectedModel,
        routingMode: `${directProvider.id}-direct`,
        localFallbackCandidates: [selectedModel],
        costQualityTradeoff: undefined
      };
    }

    const normalizedSelection = this.routing.normalizeLegacyModelId(selectedModel);
    const providerOverrides = this.routing.getProviderOverrides() ?? {};

    if (normalizedSelection === 'openrouter/free') {
      const freeOverride = providerOverrides.free;
      if (typeof freeOverride === 'string' && freeOverride.trim().length > 0) {
        return {
          providerId: 'openrouter',
          model: freeOverride,
          fallbackModels: null,
          allowedModels: null,
          selectedModel: normalizedSelection,
          routingMode: 'free-override-direct',
          localFallbackCandidates: []
        };
      }

      const globalDefault = this.routing.getGlobalDefaultModel('free', options);
      if (globalDefault) {
        return {
          providerId: 'openrouter',
          model: globalDefault,
          fallbackModels: ['openrouter/free'],
          allowedModels: null,
          selectedModel: normalizedSelection,
          routingMode: 'free-global-settings',
          localFallbackCandidates: ['openrouter/free']
        };
      }

      return {
        providerId: 'openrouter',
        model: 'openrouter/free',
        fallbackModels: null,
        allowedModels: null,
        selectedModel: normalizedSelection,
        routingMode: 'free-router-fallback',
        localFallbackCandidates: []
      };
    }

    if (typeof normalizedSelection === 'string' && normalizedSelection.startsWith('provider:')) {
      const providerRaw = normalizedSelection.split(':')[1] ?? '';
      const provider = this.routing.normalizeProvider(providerRaw);
      if (provider) {
        const providerOverride = providerOverrides[provider];
        if (typeof providerOverride === 'string' && providerOverride.trim().length > 0) {
          return {
            providerId: 'openrouter',
            model: providerOverride,
            fallbackModels: null,
            allowedModels: null,
            selectedModel: normalizedSelection,
            routingMode: 'provider-override-direct',
            localFallbackCandidates: []
          };
        }

        const globalDefault = this.routing.getGlobalDefaultModel(provider, options);
        if (globalDefault) {
          return {
            providerId: 'openrouter',
            model: globalDefault,
            fallbackModels: ['openrouter/auto'],
            allowedModels: [`${provider}/*`],
            selectedModel: normalizedSelection,
            routingMode: 'provider-global-settings',
            localFallbackCandidates: [],
            costQualityTradeoff: 9
          };
        }

        return {
          providerId: 'openrouter',
          model: 'openrouter/auto',
          fallbackModels: null,
          allowedModels: [`${provider}/*`],
          selectedModel: normalizedSelection,
          routingMode: 'provider-auto-fallback',
          localFallbackCandidates: [],
          costQualityTradeoff: 9
        };
      }
    }

    return {
      providerId: directProvider?.id ?? 'openrouter',
      model: normalizedSelection,
      fallbackModels: null,
      allowedModels: null,
      selectedModel: normalizedSelection,
      routingMode: 'direct',
      localFallbackCandidates: []
    };
  }

  /**
   * Abort the currently running execution, optionally scoped to a specific provider.
   * @param options Optional provider filter and abort reason.
   * @returns True if an active execution was aborted.
   */
  abortActive(options: { provider?: ProviderId; reason?: string } = {}): boolean {
    if (!this.activeExecution) {
      return false;
    }

    if (options.provider && this.activeExecution.providerId !== options.provider) {
      return false;
    }

    this.activeExecution.abortReason = options.reason ?? 'cancelled';
    if (!this.activeExecution.controller.signal.aborted) {
      try {
        this.activeExecution.controller.abort();
      } catch {
        return true;
      }
    }
    return true;
  }

  /**
   * Return the active execution's provider identifier if a request is currently in flight.
   * @returns Active ProviderId or null.
   */
  getActiveProviderId(): ProviderId | null {
    return this.activeExecution ? this.activeExecution.providerId : null;
  }

  /**
   * Execute a streaming AI request through the resolved provider adapter, handling candidate fallback,
   * retryable errors, multi-step search/fetch tool loops, and citation normalization.
   * @param input Request parameters.
   * @param callbacks Optional lifecycle callbacks.
   * @returns Final execution outcome.
   */
  async execute(
    input: ExecuteRequestInput,
    callbacks: ExecuteRequestCallbacks = {}
  ): Promise<ExecuteRequestOutcome> {
    if (this.activeExecution && !this.activeExecution.controller.signal.aborted) {
      this.abortActive({ reason: 'replaced' });
    }

    const executionMessages = buildExecutionMessages(input.messages, input.promptText);
    const promptFromMessages = extractLastUserMessageText(executionMessages);
    const effectivePromptText =
      typeof input.promptText === 'string' && input.promptText.trim().length > 0
        ? input.promptText.trim()
        : promptFromMessages;

    if (!effectivePromptText) {
      callbacks.onError?.('Prompt is empty.');
      return { status: 'error', error: 'Prompt is empty.' };
    }

    if (!input.model || typeof input.model !== 'string' || !input.model.trim()) {
      callbacks.onError?.('Model is not selected.');
      return { status: 'error', error: 'Model is not selected.' };
    }

    const provider = this.resolveProvider(input.model);
    if (!provider) {
      const errorMessage = `Unsupported model provider for "${input.model}".`;
      callbacks.onError?.(errorMessage);
      return { status: 'error', error: errorMessage };
    }

    let credential: string | null = null;
    if (typeof input.credential === 'string' && input.credential.trim().length > 0) {
      credential = input.credential;
    } else {
      try {
        credential = await provider.resolveCredential(input.model);
      } catch (error) {
        const errObj = error as { message?: string; code?: string };
        const message = errObj?.message || provider.missingCredentialMessage;
        callbacks.onError?.(message, errObj?.code);
        return { status: 'error', error: message, code: errObj?.code };
      }
    }

    if (!credential && provider.requiresCredential !== false) {
      callbacks.onError?.(provider.missingCredentialMessage);
      return { status: 'error', error: provider.missingCredentialMessage };
    }

    const effectiveCredential = credential ?? '';
    const candidates = this.resolveCandidates(provider, input.model, input.modelCandidates);
    const executionState: ActiveExecutionState = {
      controller: new AbortController(),
      providerId: provider.id,
      abortReason: null
    };
    this.activeExecution = executionState;

    callbacks.onStart?.({
      providerId: provider.id,
      primaryModel: candidates[0],
      candidates,
      credential: effectiveCredential
    });

    let currentResponse = '';
    let currentStatusText = '';
    let resolvedModel = candidates[0];
    const currentSources: CitationSource[] = [];
    let toolActivityEntries: ToolActivityEntry[] = [];
    let stepLimitReached = false;
    let passUsages: TurnUsage[] = [];
    let lastError: unknown = null;
    let succeeded = false;

    const conversationId = typeof input.conversationId === 'string' && input.conversationId.trim()
      ? input.conversationId.trim()
      : 'default';
    const turnIndex = typeof input.turnIndex === 'number' && Number.isInteger(input.turnIndex) && input.turnIndex > 0
      ? input.turnIndex
      : 1;
    const streamTarget: 'main' | 'review' = input.streamTarget === 'review' ? 'review' : 'main';

    const recordAndEmitToolEvent = (event: ToolLifecycleEvent): void => {
      if (event.type === 'tool-start' || event.type === 'tool-result' || event.type === 'tool-error') {
        const existingIndex = toolActivityEntries.findIndex((entry) => entry.callId === event.entry.callId);
        if (existingIndex >= 0) {
          toolActivityEntries[existingIndex] = event.entry;
        } else {
          toolActivityEntries.push(event.entry);
        }
      }
      callbacks.onToolEvent?.(event);
    };

    const emitStatus = (statusText: string): void => {
      currentStatusText = statusText;
      callbacks.onStatus?.(statusText);
    };

    const webFetchTools = input.enableWebFetch && this.createWebFetchTools
      ? this.createWebFetchTools({
        providerId: provider.id,
        credential: effectiveCredential,
        model: candidates[0] ?? null,
        onEscalationStart: (reason) => {
          emitStatus(`Waiting for page interaction in browser window (${reason || 'consent'})...`);
        }
      })
      : null;

    const requestState: {
      searchPlan: SearchPlan | null;
      provisionalResponseMessages: ProviderMessage[];
    } = {
      searchPlan: null,
      provisionalResponseMessages: []
    };

    try {
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        if (!candidate) {
          continue;
        }
        let sameCandidateRetryCount = 0;
        let disableToolsForRequest = false;

        while (sameCandidateRetryCount <= this.maxSameCandidateRetries) {
          if (executionState.controller.signal.aborted) {
            const reason = executionState.abortReason ?? 'cancelled';
            callbacks.onCancelled?.(reason);
            return { status: 'cancelled' };
          }

          if (i > 0 || sameCandidateRetryCount > 0) {
            currentResponse = '';
            currentStatusText = '';
            toolActivityEntries = [];
            stepLimitReached = false;
            passUsages = [];
            callbacks.onResetOutput?.();
          }

          resolvedModel = candidate;
          const hasNativeWebSearch = Boolean(provider.hasNativeWebSearch?.(candidate));
          const searchResolution = input.enableWebSearch && this.resolveWebSearchForRequest
            ? this.resolveWebSearchForRequest({
              providerId: provider.id,
              model: candidate,
              hasNativeWebSearch
            })
            : null;
          const effectiveEnableWebSearch = searchResolution
            ? searchResolution.strategy === 'native'
            : Boolean(input.enableWebSearch);
          const webSearchTools = searchResolution?.strategy === 'tool' && searchResolution.tools
            ? searchResolution.tools
            : null;
          const activeSearchProviderLabel = searchResolution?.providerLabel ?? null;
          const supportsNativeVideo = Boolean(provider.supportsNativeVideo?.(candidate));
          const attachmentTools = this.attachmentManager?.createToolsForMessages
            ? this.attachmentManager.createToolsForMessages(
              executionMessages as Array<{ role: string; content: unknown; attachments?: unknown[] }>,
              { supportsNativePdf: provider.supportsNativePdf !== false, supportsNativeVideo }
            )
            : null;
          const extraToolRegistrations = Array.isArray(input.extraTools) ? input.extraTools : [];
          const hasAgentTools = extraToolRegistrations.some(
            (registration) => registration.riskTier === 'write' || registration.riskTier === 'destructive' || registration.source === 'mcp'
          );
          const builtInRegistrations = createBuiltInToolRegistrations({
            ...(webFetchTools ?? {}),
            ...(webSearchTools ?? {}),
            ...(attachmentTools ?? {})
          });
          const mergedRegistrations = [...builtInRegistrations, ...extraToolRegistrations];
          const runtimeTools = !disableToolsForRequest && mergedRegistrations.length > 0
            ? this.toolRuntime.buildExecutionToolSet(mergedRegistrations, {
              conversationId,
              turnIndex,
              streamTarget,
              signal: executionState.controller.signal,
              onEvent: recordAndEmitToolEvent
            })
            : null;
          const effectiveMaxToolSteps = resolveEffectiveToolStepBudget({
            requestedMaxSteps: input.maxToolSteps ?? null,
            hasWebSearchOrAttachmentTools: Boolean(webSearchTools || attachmentTools),
            hasAgentTools
          });

          callbacks.onAttempt?.({
            model: candidate,
            attemptIndex: i,
            retryCount: sameCandidateRetryCount
          });

          try {
            let currentMessages = executionMessages;
            let step = 1;
            let stepSucceeded = false;

            while (step <= this.maxToolSteps) {
              if (executionState.controller.signal.aborted) {
                throw new Error('AbortError');
              }

              const passConfig = this.buildPassConfig({
                provider,
                candidate,
                enableWebSearch: effectiveEnableWebSearch,
                fallbackModels: input.fallbackModels ?? null,
                runtimeTools,
                effectiveMaxToolSteps,
                executionMessages,
                currentMessages,
                searchPlan: requestState.searchPlan,
                provisionalResponseMessages: requestState.provisionalResponseMessages
              });
              currentMessages = passConfig.messages;

              if (provider.usesSearchPlanningPass && passConfig.enableWebSearch) {
                emitStatus('Running web search...');
              }

              const hasPerMessageAttachments = passConfig.messages.some(
                (msg) => Array.isArray(msg.attachments) && msg.attachments.length > 0
              );
              const hydratedMessages = this.attachmentManager && hasPerMessageAttachments
                ? await this.attachmentManager.hydrateMessagesForProvider(
                  passConfig.messages as Array<{ role: string; content: unknown; attachments?: unknown[] }>,
                  {
                    supportsNativePdf: provider.supportsNativePdf !== false,
                    supportsNativeVideo,
                    providerId: provider.id,
                    modelId: passConfig.model,
                    credential: effectiveCredential,
                    onStatus: emitStatus
                  }
                )
                : passConfig.messages;

              const result = await provider.streamCompletion({
                apiKey: effectiveCredential,
                model: passConfig.model,
                fallbackModels: passConfig.fallbackModels,
                promptText: effectivePromptText,
                messages: hydratedMessages,
                attachments: this.attachmentManager && hasPerMessageAttachments ? undefined : input.attachments,
                enableWebSearch: passConfig.enableWebSearch,
                enablePromptCaching: Boolean(input.enablePromptCaching),
                temperature: input.temperature,
                maxTokens: input.maxTokens,
                allowedModels: input.allowedModels ?? null,
                webPluginOptions: passConfig.webPluginOptions,
                tools: passConfig.tools,
                toolChoice: passConfig.toolChoice,
                activeTools: passConfig.activeTools,
                stopWhen: passConfig.stopWhen,
                signal: executionState.controller.signal,
                injectDateSystemMessage: true,
                costQualityTradeoff: input.costQualityTradeoff,
                reasoningEffort: input.reasoningEffort,
                traceLabel: buildTraceLabel({
                  candidate: passConfig.model,
                  loopStep: step,
                  enableWebSearch: passConfig.enableWebSearch || passConfig.runningSearchPlanningPass || Boolean(webSearchTools),
                  enableWebFetch: Boolean(webFetchTools)
                }),
                onEvent: (event) => {
                  this.handleStreamEvent(event, currentSources, () => currentStatusText, emitStatus, activeSearchProviderLabel);
                },
                onDelta: ({ fullText, model }) => {
                  currentResponse = fullText;
                  if (model) {
                    resolvedModel = model;
                  }
                  if (currentStatusText) {
                    emitStatus('');
                  }
                  callbacks.onDelta?.({ fullText, model });
                }
              });

              if (executionState.controller.signal.aborted) {
                throw new Error('AbortError');
              }

              if (result?.usage) {
                passUsages.push(result.usage);
              }

              if (
                provider.usesSearchPlanningPass &&
                effectiveEnableWebSearch &&
                this.webSearchOrchestrator &&
                this.webSearchOrchestrator.shouldRunSearchRequest(result)
              ) {
                requestState.searchPlan = {
                  shouldSearch: true,
                  generatedQuery: this.webSearchOrchestrator.extractGeneratedQueryFromResult(result)
                };
                requestState.provisionalResponseMessages = Array.isArray(result.responseMessages)
                  ? result.responseMessages
                  : [];

                if (currentResponse) {
                  currentResponse = '';
                  callbacks.onDelta?.({ fullText: '' });
                }

                step += 1;
                continue;
              }

              if (typeof result?.text === 'string') {
                currentResponse = result.text;
              }
              if (result?.model) {
                resolvedModel = result.model;
              }

              if (Array.isArray(result?.steps) && result.steps.length >= effectiveMaxToolSteps) {
                const lastStep = result.steps[result.steps.length - 1] as { finishReason?: unknown } | undefined;
                if (currentResponse.trim().length === 0 || lastStep?.finishReason === 'tool-calls') {
                  stepLimitReached = true;
                  const limitNotice = `Reached the maximum tool step limit (${effectiveMaxToolSteps} steps). Ask me to continue if more work is needed.`;
                  currentResponse = currentResponse.trim().length > 0
                    ? `${currentResponse.trim()}\n\n_${limitNotice}_`
                    : limitNotice;
                  callbacks.onDelta?.({ fullText: currentResponse, model: resolvedModel });
                }
              }

              succeeded = true;
              stepSucceeded = true;
              break;
            }

            if (stepSucceeded) {
              break;
            }
          } catch (error) {
            if (executionState.controller.signal.aborted) {
              const reason = executionState.abortReason ?? 'cancelled';
              callbacks.onCancelled?.(reason);
              return { status: 'cancelled' };
            }

            lastError = error;
            if (
              provider.supportsToolFallbackWithoutTools &&
              !disableToolsForRequest &&
              Boolean(runtimeTools) &&
              isToolUnsupportedError(error)
            ) {
              disableToolsForRequest = true;
              currentResponse = '';
              toolActivityEntries = [];
              stepLimitReached = false;
              passUsages = [];
              emitStatus('Model does not support tools; retrying without tools...');
              callbacks.onResetOutput?.();
              continue;
            }
            if (shouldRetrySameCandidate(error, sameCandidateRetryCount, this.maxSameCandidateRetries)) {
              sameCandidateRetryCount += 1;
              await this.delay(500 * (sameCandidateRetryCount + 1));
              continue;
            }

            await this.delay(500);
          }

          break;
        }

        if (succeeded) {
          break;
        }
      }

      if (succeeded) {
        const finalized = appendUnlinkedSources(currentResponse, currentSources);
        currentResponse = finalized.text;
        if (finalized.appended) {
          callbacks.onDelta?.({ fullText: currentResponse, model: resolvedModel });
        }
        let turnUsage = mergeTurnUsages(passUsages);
        if (turnUsage && turnUsage.costUsd === undefined && this.estimateCost) {
          const estimatedCost = this.estimateCost({
            providerId: provider.id,
            model: resolvedModel,
            usage: turnUsage
          });
          if (typeof estimatedCost === 'number' && Number.isFinite(estimatedCost) && estimatedCost >= 0) {
            turnUsage = {
              ...turnUsage,
              costUsd: estimatedCost,
              costSource: 'estimated'
            };
          }
        }
        const compactedToolActivity = compactToolActivityForPersistence(toolActivityEntries);
        callbacks.onComplete?.({
          text: currentResponse,
          model: resolvedModel,
          sources: currentSources,
          usage: turnUsage,
          toolActivity: compactedToolActivity,
          stepLimitReached
        });
        return {
          status: 'completed',
          text: currentResponse,
          model: resolvedModel,
          sources: currentSources,
          usage: turnUsage,
          toolActivity: compactedToolActivity,
          stepLimitReached
        };
      }

      const errorMessage =
        (lastError as { message?: string } | null | undefined)?.message || 'AI request failed';
      callbacks.onError?.(errorMessage);
      return { status: 'error', error: errorMessage };
    } finally {
      if (this.activeExecution === executionState) {
        this.activeExecution = null;
      }
    }
  }

  /**
   * Generate a concise conversation title for turn 1 using the active provider adapter.
   * @param input Prompt text, active model, and optional request-owned credential.
   * @returns Sanitized title string or null when skipped or unavailable.
   */
  async generateChatTitle(input: GenerateChatTitleInput): Promise<string | null> {
    if (!input.promptText || typeof input.promptText !== 'string' || !input.promptText.trim()) {
      return null;
    }

    const activeModel = typeof input.activeModel === 'string' && input.activeModel.trim().length > 0
      ? input.activeModel.trim()
      : null;
    const provider = activeModel
      ? this.resolveProvider(activeModel)
      : this.providers.find((entry) => entry.id === 'openrouter') ?? null;

    if (!provider) {
      return null;
    }

    const titleModel = provider.resolveTitleModel(activeModel);
    if (!titleModel) {
      return null;
    }

    let credential: string | null = null;
    if (typeof input.credential === 'string' && input.credential.trim().length > 0) {
      credential = input.credential;
    } else {
      try {
        credential = await provider.resolveCredential(activeModel ?? undefined);
      } catch {
        credential = null;
      }
    }

    if (!credential && provider.requiresCredential !== false) {
      if (provider.fallbackTitleToPromptOnError) {
        const fallback = buildPromptFallbackTitle(input.promptText);
        return fallback || null;
      }
      return null;
    }

    try {
      const result = await provider.generateCompletion({
        apiKey: credential ?? '',
        model: titleModel,
        messages: [
          { role: 'system', content: TITLE_SYSTEM_PROMPT },
          { role: 'user', content: input.promptText.trim() }
        ]
      });

      const cleanTitle = sanitizeGeneratedTitle(result?.text ?? '');
      return cleanTitle.length > 0 ? cleanTitle : null;
    } catch {
      if (provider.fallbackTitleToPromptOnError) {
        const fallback = buildPromptFallbackTitle(input.promptText);
        return fallback || null;
      }
      return null;
    }
  }

  /**
   * Build the candidate model list while enforcing provider fallback isolation.
   * @param provider Resolved provider adapter.
   * @param primaryModel Primary selected model.
   * @param modelCandidates Optional candidate list from routing.
   * @returns Ordered deduplicated list of candidate model IDs.
   */
  private resolveCandidates(
    provider: ProviderAdapter,
    primaryModel: string,
    modelCandidates: string[] | undefined
  ): string[] {
    if (!provider.supportsFallbackCandidates) {
      return [primaryModel];
    }

    if (Array.isArray(modelCandidates) && modelCandidates.length > 0) {
      const unique = modelCandidates.filter(
        (value, index, array) => typeof value === 'string' && value.trim().length > 0 && array.indexOf(value) === index
      );
      if (unique.length > 0) {
        return unique;
      }
    }

    return [primaryModel];
  }

  /**
   * Compute model, tool, and search parameters for one step of the execution loop.
   * @param params Step configuration inputs.
   * @returns Resolved step configuration.
   */
  private buildPassConfig(params: {
    provider: ProviderAdapter;
    candidate: string;
    enableWebSearch: boolean;
    fallbackModels: string[] | null;
    runtimeTools: Record<string, unknown> | null;
    effectiveMaxToolSteps: number;
    executionMessages: ProviderMessage[];
    currentMessages: ProviderMessage[];
    searchPlan: SearchPlan | null;
    provisionalResponseMessages: ProviderMessage[];
  }): {
    model: string;
    messages: ProviderMessage[];
    fallbackModels: string[] | null;
    enableWebSearch: boolean;
    webPluginOptions: Record<string, unknown> | null;
    tools: Record<string, unknown> | undefined;
    toolChoice: unknown;
    activeTools: string[] | undefined;
    stopWhen: unknown;
    runningSearchPlanningPass: boolean;
  } {
    let model = params.candidate;
    let messages = params.currentMessages;
    let fallbackModels = params.fallbackModels;
    let enableWebSearch = false;
    let webPluginOptions: Record<string, unknown> | null = null;
    let tools: Record<string, unknown> | undefined;
    let toolChoice: unknown;
    let activeTools: string[] | undefined;
    let stopWhen: unknown;

    const localTools: Record<string, unknown> = {
      ...(params.runtimeTools ?? {})
    };
    const localToolNames = Object.keys(localTools);
    const hasLocalTools = localToolNames.length > 0;
    const localStopWhen = stepCountIs(params.effectiveMaxToolSteps);

    const runningSearchPlanningPass =
      params.provider.usesSearchPlanningPass &&
      params.enableWebSearch &&
      Boolean(this.webSearchOrchestrator) &&
      !params.searchPlan;

    if (!params.provider.usesSearchPlanningPass) {
      enableWebSearch = params.enableWebSearch;
      if (hasLocalTools) {
        tools = { ...localTools };
        activeTools = localToolNames;
        stopWhen = localStopWhen;
      }
    } else if (runningSearchPlanningPass && this.webSearchOrchestrator) {
      fallbackModels = null;
      model = this.webSearchOrchestrator.resolveEvaluationModel({
        selectedModel: params.candidate
      });
      const toolConfig = this.webSearchOrchestrator.buildToolCallConfig();
      tools = toolConfig.tools;
      toolChoice = toolConfig.toolChoice;
    } else if (params.searchPlan?.shouldSearch && this.webSearchOrchestrator) {
      enableWebSearch = true;
      messages = this.webSearchOrchestrator.buildSearchAugmentedMessages(
        [...params.executionMessages, ...params.provisionalResponseMessages],
        params.searchPlan.generatedQuery
      );
      webPluginOptions = params.searchPlan.generatedQuery
        ? { search_prompt: params.searchPlan.generatedQuery }
        : null;
      if (params.provisionalResponseMessages.length > 0) {
        const planningToolConfig = this.webSearchOrchestrator.buildToolCallConfig();
        tools = { ...planningToolConfig.tools };
        activeTools = [];
      }
    }

    if (params.provider.usesSearchPlanningPass && runningSearchPlanningPass && hasLocalTools) {
      tools = {
        ...(tools ?? {}),
        ...localTools
      };
      activeTools = ['prepare_web_search_context', ...localToolNames];
      stopWhen = [hasToolCall('prepare_web_search_context'), localStopWhen];
    } else if (params.provider.usesSearchPlanningPass && !runningSearchPlanningPass && hasLocalTools) {
      tools = {
        ...(tools ?? {}),
        ...localTools
      };
      activeTools = localToolNames;
      stopWhen = localStopWhen;
    }

    return {
      model,
      messages,
      fallbackModels,
      enableWebSearch,
      webPluginOptions,
      tools,
      toolChoice,
      activeTools,
      stopWhen,
      runningSearchPlanningPass
    };
  }

  /**
   * Handle one low-level provider stream event, updating citations and transient status text.
   * @param event Stream event emitted by the provider.
   * @param sources Mutable citation collection for the active execution.
   * @param getStatusText Reader for the current status label.
   * @param emitStatus Emitter for status updates.
   */
  private handleStreamEvent(
    event: ProviderStreamEvent,
    sources: CitationSource[],
    getStatusText: () => string,
    emitStatus: (statusText: string) => void,
    searchProviderLabel: string | null = null
  ): void {
    if (!event || typeof event !== 'object') {
      return;
    }

    if (event.type === 'web-search') {
      if (event.active) {
        emitStatus('Running web search...');
      } else if (getStatusText() === 'Running web search...') {
        emitStatus('');
      }
      return;
    }

    if (event.type === 'source') {
      const source = event.source;
      if (source && typeof source.url === 'string') {
        const url = source.url.trim();
        try {
          const parsed = new URL(url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            if (!sources.some((existing) => existing.url === url)) {
              sources.push({
                url,
                title: typeof source.title === 'string' ? source.title.trim() : ''
              });
            }
          }
        } catch {
          return;
        }
      }
      return;
    }

    if (event.type === 'reasoning-delta') {
      const reasoningText = typeof event.text === 'string' ? event.text.slice(0, 100) : '';
      emitStatus(`Thinking: ${reasoningText || 'working'}...`);
      return;
    }

    if (event.type === 'tool-call') {
      if (event.toolName === 'prepare_web_search_context') {
        emitStatus('Preparing web search...');
        return;
      }
      if (event.toolName === 'web_search') {
        emitStatus(`Searching web via ${searchProviderLabel || 'web'}...`);
        return;
      }
      if (event.toolName === 'fetch_web_page') {
        emitStatus('Fetching webpage...');
      }
      if (event.toolName === 'fetch_youtube_transcript') {
        emitStatus('Fetching YouTube transcript...');
        return;
      }
      if (event.toolName === 'read_attachment') {
        emitStatus('Reading attached file...');
        return;
      }
      if (event.toolName === 'search_attachment') {
        emitStatus('Searching attached file...');
        return;
      }
      if (event.toolName === 'inspect_video_frames') {
        emitStatus('Inspecting video frames...');
        return;
      }
      if (event.toolName === 'read_video_transcript') {
        emitStatus('Reading video transcript...');
        return;
      }
      if (event.toolName === 'search_video_transcript') {
        emitStatus('Searching video transcript...');
      }
      return;
    }

    if (event.type === 'tool-result') {
      if (event.toolName === 'prepare_web_search_context') {
        emitStatus('Preparing web search...');
        return;
      }
      if (event.toolName === 'web_search') {
        emitStatus('Web search complete. Preparing answer...');
        return;
      }
      if (event.toolName === 'fetch_web_page') {
        emitStatus('Webpage fetched. Preparing answer...');
        return;
      }
      if (event.toolName === 'fetch_youtube_transcript') {
        emitStatus('YouTube transcript fetched. Preparing answer...');
        return;
      }
      if (event.toolName === 'read_attachment' || event.toolName === 'search_attachment') {
        emitStatus('Finished reading attached file. Preparing answer...');
        return;
      }
      if (event.toolName === 'inspect_video_frames') {
        emitStatus('Inspected video frames. Preparing answer...');
        return;
      }
      if (event.toolName === 'read_video_transcript' || event.toolName === 'search_video_transcript') {
        emitStatus('Finished reading video transcript. Preparing answer...');
      }
      return;
    }

    if (event.type === 'status') {
      emitStatus(typeof event.statusText === 'string' ? event.statusText : '');
    }
  }
}

/**
 * Factory helper to create an AiExecutionEngine instance.
 * @param deps Engine dependencies.
 * @returns Configured AiExecutionEngine.
 */
export function createAiExecutionEngine(deps: AiExecutionEngineDeps): AiExecutionEngine {
  return new AiExecutionEngine(deps);
}
