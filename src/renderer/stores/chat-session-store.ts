import { createStore, type StoreApi } from 'zustand/vanilla';
import type {
  ChatGptStatus,
  DirectByokStatusMap,
  InteractionRecord,
  LlmSettings,
  ReasoningEffort
} from '../../types/electron-api';
import type { StoredAttachmentMeta } from '../../shared/attachments';
import {
  normalizeTurnUsage,
  parseTurnUsageJson,
  type TurnUsage
} from '../../shared/token-usage';
import {
  compactToolActivityForPersistence,
  parseToolActivityJson,
  type ToolActivityEntry,
  type ToolApprovalDecision,
  type ToolApprovalRequest,
  type ToolLifecycleEvent
} from '../../shared/tool-runtime';
import {
  appendQuoteToDraft,
  buildInitialPromptText,
  cloneAttachmentEntries,
  createConversationId,
  getTemplateParams,
  isChatTool,
  normalizeIncomingAttachment,
  normalizeMessageContent,
  normalizeReasoningEffort,
  parseStoredAttachmentsJson,
  resolveOneOffFolderMeta,
  setTemplateParams,
  supportsToolAttachments,
  toOptimisticAttachmentMeta,
  toPendingAttachmentInput,
  toRequestMessages,
  toTemplateId,
  type AttachmentEntry,
  type ChatMessage,
  type NormalizedTemplate,
  type RequestMessage
} from './workspace-utils';

export interface ChatSessionApi {
  getLlmSettings: () => Promise<LlmSettings>;
  requestLlmResponse: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  cancelResponseStreaming: () => Promise<unknown>;
  resolveToolApproval?: (decision: ToolApprovalDecision) => Promise<{ ok: boolean; error?: string }>;
  replaceTextAndClose: (text: string) => Promise<unknown>;
  getInteractionConversation: (conversationId: string) => Promise<{
    success?: boolean;
    interactions?: InteractionRecord[];
    error?: string;
  } | InteractionRecord[]>;
  forkInteractionConversation?: (payload: { conversationId: string; upToTurnIndex: number }) => Promise<{
    success: boolean;
    conversationId?: string;
    title?: string;
    interactions?: InteractionRecord[];
    error?: string;
  }>;
  resolveAttachmentFile: (payload: { path: string; type: 'image' | 'pdf'; name: string }) => Promise<{
    success?: boolean;
    error?: string;
    attachment?: { dataUrl?: string; name?: string; type?: string };
  }>;
  inspectAttachmentFile?: (payload: { path: string; name?: string; mimeType?: string }) => Promise<{
    success: boolean;
    attachment?: {
      kind: 'image' | 'pdf' | 'document' | 'gif' | 'video';
      type: 'image' | 'pdf' | 'document' | 'gif' | 'video';
      name: string;
      mimeType: string;
      path: string;
      sizeBytes: number;
      charCount?: number;
      truncated?: boolean;
      truncationSummary?: string;
      embeddedImageCount?: number;
      width?: number;
      height?: number;
      durationSec?: number;
      frameCount?: number;
      isAnimated?: boolean;
      hasAudio?: boolean;
      previewDataUrl?: string;
    };
    error?: string;
  }>;
  captureScreenshotAttachment?: () => Promise<{
    success?: boolean;
    cancelled?: boolean;
    error?: string;
    attachment?: unknown;
  }>;
  copyTextToClipboard: (text: string) => Promise<unknown>;
  getOpenRouterKeyStatus?: () => Promise<{ hasKey?: boolean }>;
  getChatGptStatus?: () => Promise<ChatGptStatus>;
  getDirectByokStatus?: () => Promise<DirectByokStatusMap>;
  getAudioTranscriptionCapability?: () => Promise<{
    available: boolean;
    providers: Array<{ providerId: string; label: string }>;
    preferredProvider?: string;
  }>;
  transcribeAudio?: (arrayBuffer: ArrayBuffer) => Promise<{ success?: boolean; text?: string; error?: string }>;
  notify?: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  onMainStreamCompleted?: () => void;
  onConversationForked?: (conversationId: string) => void;
  onAutoCollapseContext?: () => void;
  onOpenSettingsSection?: (section: string) => void;
}

export interface StreamUpdatePayload {
  responseText?: string;
  text?: string;
  statusText?: string;
  status?: string;
  conversationId?: string;
  turnIndex?: number;
}

export interface StreamCompletePayload {
  responseText?: string;
  text?: string;
  conversationId?: string;
  turnIndex?: number;
  turnAttachments?: StoredAttachmentMeta[];
  usage?: TurnUsage | null;
  toolActivity?: ToolActivityEntry[];
}

export interface ReviewModePayload {
  template?: Partial<NormalizedTemplate> & { id?: number | null; name?: string; prompt?: string };
  inlineTemplate?: Partial<NormalizedTemplate> & { id?: number | null; name?: string; prompt?: string };
  executionMode?: string;
  templateId?: number | null;
  templateName?: string;
  promptText?: string;
  capturedText?: string;
  conversationId?: string;
  turnIndex?: number;
  allowReplace?: boolean;
  deferInitialLlmStart?: boolean;
  resumeConversation?: boolean;
  forceNewConversation?: boolean;
  reuseCurrentChat?: boolean;
  initialResponseText?: string;
  initialSelectedAttachments?: unknown[];
  attachments?: unknown[];
  enableWebSearch?: boolean;
  enableWebFetch?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  layoutMode?: 'compact' | 'expanded';
}

export interface ExitReviewModePayload {
  reason?: string;
  clearChat?: boolean;
}

export interface ChatSessionState {
  detailConversationId: string;
  detailTurnIndex: number;
  detailTemplateName: string;
  detailMessages: ChatMessage[];
  detailAttachments: AttachmentEntry[];
  isInitialActionTurnPending: boolean;
  chatWebSearchEnabled: boolean;
  chatWebFetchEnabled: boolean;
  chatReasoningEffort: ReasoningEffort;
  activeMessageEditId: string;
  activeMessageEditDraft: string;
  detailInitialInputSeed: string | null;
  detailInitialAttachmentsSeed: AttachmentEntry[] | null;
  composerText: string;
  composerDragDepth: number;
  composerFocusSignal: number;
  lastDispatchedDraft: { composerText: string; attachments: AttachmentEntry[] } | null;
  pendingRegenerateSnapshot: { replacedAssistantMessage: ChatMessage; turnIndex: number } | null;

  pendingRequestMessages: RequestMessage[];
  pendingAssistantText: string;
  pendingStatusText: string;
  pendingToolActivity: ToolActivityEntry[];
  pendingApprovalQueue: ToolApprovalRequest[];
  resolvingApprovalIds: Record<string, boolean>;
  isMainStreaming: boolean;
  isReviewStreaming: boolean;

  isReviewSession: boolean;
  reviewDeferInitialLlmStart: boolean;
  reviewHasStartedInitialRequest: boolean;
  reviewAllowReplace: boolean;
  reviewInlineTemplate: NormalizedTemplate | null;
  reviewCapturedText: string;
  reviewInitialTemplateName: string;
  reviewInitialPromptText: string;
  reviewResumeConversationMode: boolean;
  reviewResumeHydrationFailed: boolean;

  isRecordingVoice: boolean;
  isTranscribingVoice: boolean;
  templateParamsVersion: number;

  setComposerText: (text: string) => void;
  setComposerDragDepth: (depth: number) => void;
  setDetailMessages: (messages: ChatMessage[]) => void;
  setDetailTemplateName: (name: string) => void;
  openToolAsNewChat: (tool: NormalizedTemplate) => void;
  openHistoryConversation: (
    conversationId: string,
    templates: NormalizedTemplate[]
  ) => Promise<{ success: boolean; resolvedToolId: number | null; oneOffFolderKey?: string | null }>;

  sendMessage: (activeTool: NormalizedTemplate | null, selectedModelId: string) => Promise<void>;
  rerunInitialWithParams: (activeTool: NormalizedTemplate | null, selectedModelId: string) => Promise<void>;
  updateTemplateParam: (
    tool: NormalizedTemplate,
    paramName: string,
    paramValue: string,
    selectedModelId: string
  ) => Promise<void>;

  handleProcessTemplateBackground: (
    payload: Record<string, unknown>,
    templates: NormalizedTemplate[],
    selectedModelId: string,
    currentToolId?: number | null
  ) => Promise<{ resolvedToolId: number | null; shouldClearSelectedHistory: boolean }>;
  handleEnterReviewMode: (
    payload: ReviewModePayload,
    templates: NormalizedTemplate[],
    currentToolId?: number | null
  ) => Promise<{
    resolvedToolId: number | null;
    layoutMode: 'review-compact' | 'review-expanded';
    shouldClearSelectedHistory: boolean;
  }>;
  handleExitReviewMode: (payload?: ExitReviewModePayload) => void;

  handleMainStreamUpdate: (payload: StreamUpdatePayload) => void;
  handleMainStreamComplete: (payload?: StreamCompletePayload) => void;
  handleReviewStreamUpdate: (payload: StreamUpdatePayload) => void;
  handleReviewStreamComplete: (payload?: StreamCompletePayload) => void;
  handleLlmError: (payload?: { error?: string; message?: string }) => void;
  handleToolLifecycleEvent: (event: ToolLifecycleEvent) => void;
  resolveToolApproval: (decision: ToolApprovalDecision) => Promise<boolean>;
  cancelStreaming: () => Promise<void>;

  toggleWebAccess: () => void;
  setReasoningEffort: (effort: ReasoningEffort) => void;
  addAttachment: (entry: AttachmentEntry) => void;
  attachLocalFiles: (files: Array<{ name: string; path?: string; type?: string }>) => Promise<void>;
  removeAttachment: (index: number) => void;
  captureScreenshot: () => Promise<void>;

  toggleMessageEdit: (
    messageId: string,
    nextContent?: string,
    options?: { activeTool?: NormalizedTemplate | null; selectedModelId?: string }
  ) => void;
  setActiveMessageEditDraft: (draft: string) => void;
  commitActiveMessageEdit: () => void;
  commitMessageEdit: (
    messageId: string,
    nextContent: string,
    options?: { activeTool?: NormalizedTemplate | null; selectedModelId?: string }
  ) => void;
  copyMessage: (messageId: string) => Promise<void>;
  quoteMessage: (messageId: string, selectedText?: string) => void;
  regenerateLatestTurn: (activeTool: NormalizedTemplate | null, selectedModelId: string) => Promise<void>;
  forkConversationAtTurn: (upToTurnIndex: number) => Promise<string | null>;
  replaceReviewText: () => Promise<void>;

  checkVoiceCapability: () => Promise<boolean>;
  setVoiceRecording: (recording: boolean) => void;
  setVoiceTranscribing: (transcribing: boolean) => void;

  isAnyStreaming: () => boolean;
  getDisplayMessages: () => ChatMessage[];
  getLatestAssistantText: () => string;
  dispose: () => void;
}

export type ChatSessionStore = StoreApi<ChatSessionState>;

/**
 * Convert hydrated SQLite interaction rows into user and assistant chat messages.
 * @param {InteractionRecord[]} turns - Ordered interaction records.
 * @returns {ChatMessage[]}
 */
function buildMessagesFromInteractions(turns: InteractionRecord[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const turn of turns) {
    const timestamp = turn.created_at || turn.updated_at || new Date().toISOString();
    const userContent = String(turn.prompt_text || turn.input_text || '').trim();
    const turnAttachments = parseStoredAttachmentsJson(turn.attachments_json);
    const turnIndex = Number(turn.turn_index || 1);
    if (userContent || turnAttachments.length > 0) {
      messages.push({
        id: `turn-${turn.id}-user`,
        role: 'user',
        content: userContent,
        timestampIso: timestamp,
        turnIndex,
        ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {})
      });
    }
    const assistantContent = String(turn.response_text || '').trim();
    const toolActivity = parseToolActivityJson(turn.tool_activity_json);
    if (assistantContent || toolActivity.length > 0) {
      const turnUsage = parseTurnUsageJson(turn.usage_json);
      messages.push({
        id: `turn-${turn.id}-assistant`,
        role: 'assistant',
        content: assistantContent,
        timestampIso: turn.updated_at || timestamp,
        turnIndex,
        ...(turnUsage ? { usage: turnUsage } : {}),
        ...(toolActivity.length > 0 ? { toolActivity } : {})
      });
    }
  }
  return messages;
}

/**
 * Determine whether an incoming shortcut action should continue the currently open chat.
 * Only reuses when the chat area is visible with messages, reuseCurrentChat is explicitly allowed,
 * forceNewConversation is false, and the active chat belongs to the exact same saved action.
 * @param {object} params - Active session, visibility/reuse flags, and incoming template identifiers.
 * @returns {boolean}
 */
function shouldReuseCurrentConversation(params: {
  isInlineAction: boolean;
  incomingTemplateId: number | null;
  currentToolId: number | null;
  hasActiveInlineTemplate: boolean;
  currentConversationId: string;
  hasVisibleMessages: boolean;
  forceNewConversation: boolean;
  reuseCurrentChat: boolean;
}): boolean {
  if (params.forceNewConversation || !params.reuseCurrentChat) {
    return false;
  }
  if (params.isInlineAction || params.hasActiveInlineTemplate) {
    return false;
  }
  if (!params.currentConversationId || !params.hasVisibleMessages) {
    return false;
  }
  if (params.incomingTemplateId === null || params.currentToolId === null) {
    return false;
  }
  return Number(params.incomingTemplateId) === Number(params.currentToolId);
}

/**
 * Build a synthetic inline NormalizedTemplate when a review or history turn has no saved template.
 * @param {string} name - Display name.
 * @param {string} prompt - Prompt template text.
 * @returns {NormalizedTemplate}
 */
function createSyntheticInlineTemplate(name: string, prompt: string): NormalizedTemplate {
  return {
    id: 0,
    name: name || 'Inline Action',
    prompt: prompt || '{{input}}',
    allowPreSendInput: true,
    allowScreenshotInput: false,
    enableWebSearch: false,
    enableWebFetch: false
  };
}

/**
 * Apply an incoming main or review stream update payload to session state.
 * @param {ChatSessionState} state - Current chat session state.
 * @param {StreamUpdatePayload} payload - Incoming stream update payload.
 * @param {'isMainStreaming' | 'isReviewStreaming'} streamFlag - Active stream flag to set.
 * @returns {Partial<ChatSessionState>}
 */
function applyStreamUpdate(
  state: ChatSessionState,
  payload: StreamUpdatePayload,
  streamFlag: 'isMainStreaming' | 'isReviewStreaming'
): Partial<ChatSessionState> {
  const nextText = typeof payload?.responseText === 'string'
    ? payload.responseText
    : (typeof payload?.text === 'string' ? payload.text : undefined);
  const nextStatus = typeof payload?.statusText === 'string'
    ? payload.statusText
    : (typeof payload?.status === 'string' ? payload.status : undefined);
  const nextConversationId = typeof payload?.conversationId === 'string' && payload.conversationId.trim()
    ? payload.conversationId.trim()
    : state.detailConversationId;
  const nextTurnIndex = typeof payload?.turnIndex === 'number' && payload.turnIndex > 0
    ? payload.turnIndex
    : state.detailTurnIndex;

  return {
    [streamFlag]: true,
    detailConversationId: nextConversationId,
    detailTurnIndex: nextTurnIndex,
    pendingAssistantText: nextText !== undefined ? nextText : state.pendingAssistantText,
    pendingStatusText: nextStatus !== undefined ? nextStatus : state.pendingStatusText
  };
}

/**
 * Finalize a completed stream turn into committed detailMessages, deduplicating the pending user prompt.
 * @param {ChatSessionState} state - Current chat session state.
 * @param {StreamCompletePayload | undefined} payload - Optional completion payload.
 * @returns {Partial<ChatSessionState>}
 */
function finalizeStreamedTurn(
  state: ChatSessionState,
  payload?: StreamCompletePayload
): Partial<ChatSessionState> {
  const finalAssistantText = typeof payload?.responseText === 'string'
    ? payload.responseText
    : (typeof payload?.text === 'string' ? payload.text : state.pendingAssistantText);
  const nowIso = new Date().toISOString();
  const nextMessages = [...state.detailMessages];

  const lastPendingUser = [...state.pendingRequestMessages]
    .reverse()
    .find((msg) => msg.role === 'user');
  const finalUserAttachments = Array.isArray(payload?.turnAttachments) && payload.turnAttachments.length > 0
    ? payload.turnAttachments
    : (lastPendingUser?.attachments ?? []);
  const nextConversationId = payload?.conversationId || state.detailConversationId;
  const regenerateSnapshot = state.pendingRegenerateSnapshot;
  const nextTurnIndex = regenerateSnapshot
    ? regenerateSnapshot.turnIndex
    : (typeof payload?.turnIndex === 'number' && payload.turnIndex > 0
      ? payload.turnIndex
      : Math.max(state.detailTurnIndex + 1, 1));

  if (lastPendingUser && (lastPendingUser.content || finalUserAttachments.length > 0)) {
    const tail = nextMessages[nextMessages.length - 1];
    if (!tail || tail.role !== 'user' || tail.content !== lastPendingUser.content) {
      nextMessages.push({
        id: `msg-user-${Date.now()}-${nextMessages.length}`,
        role: 'user',
        content: lastPendingUser.content,
        timestampIso: nowIso,
        turnIndex: nextTurnIndex,
        ...(finalUserAttachments.length > 0 ? { attachments: finalUserAttachments } : {})
      });
    }
  }

  const finalizedToolActivity = compactToolActivityForPersistence(
    Array.isArray(payload?.toolActivity) && payload.toolActivity.length > 0
      ? payload.toolActivity
      : state.pendingToolActivity
  );
  if (finalAssistantText || finalizedToolActivity.length > 0) {
    const turnUsage = normalizeTurnUsage(payload?.usage);
    nextMessages.push({
      id: `msg-assistant-${Date.now()}-${nextMessages.length}`,
      role: 'assistant',
      content: finalAssistantText,
      timestampIso: nowIso,
      turnIndex: nextTurnIndex,
      ...(turnUsage ? { usage: turnUsage } : {}),
      ...(finalizedToolActivity.length > 0 ? { toolActivity: finalizedToolActivity } : {})
    });
  }

  return {
    detailConversationId: nextConversationId,
    detailTurnIndex: regenerateSnapshot ? state.detailTurnIndex : nextTurnIndex,
    detailMessages: nextMessages,
    detailAttachments: [],
    lastDispatchedDraft: null,
    pendingRegenerateSnapshot: null,
    pendingRequestMessages: [],
    pendingAssistantText: '',
    pendingStatusText: '',
    pendingToolActivity: [],
    pendingApprovalQueue: [],
    resolvingApprovalIds: {},
    isMainStreaming: false,
    isReviewStreaming: false,
    isInitialActionTurnPending: false
  };
}

/**
 * Create the deep framework-agnostic ChatSessionStore behind an injected ChatSessionApi seam.
 * @param {ChatSessionApi} api - Injected IPC and notification adapter.
 * @returns {ChatSessionStore}
 */
export function createChatSessionStore(api: ChatSessionApi): ChatSessionStore {
  let disposed = false;

  return createStore<ChatSessionState>((set, get) => ({
    detailConversationId: '',
    detailTurnIndex: 0,
    detailTemplateName: '',
    detailMessages: [],
    detailAttachments: [],
    isInitialActionTurnPending: false,
    chatWebSearchEnabled: false,
    chatWebFetchEnabled: false,
    chatReasoningEffort: 'none',
    activeMessageEditId: '',
    activeMessageEditDraft: '',
    detailInitialInputSeed: '',
    detailInitialAttachmentsSeed: [],
    composerText: '',
    composerDragDepth: 0,
    composerFocusSignal: 0,
    lastDispatchedDraft: null,
    pendingRegenerateSnapshot: null,

    pendingRequestMessages: [],
    pendingAssistantText: '',
    pendingStatusText: '',
    pendingToolActivity: [],
    pendingApprovalQueue: [],
    resolvingApprovalIds: {},
    isMainStreaming: false,
    isReviewStreaming: false,

    isReviewSession: false,
    reviewDeferInitialLlmStart: false,
    reviewHasStartedInitialRequest: false,
    reviewAllowReplace: false,
    reviewInlineTemplate: null,
    reviewCapturedText: '',
    reviewInitialTemplateName: 'Unknown Action',
    reviewInitialPromptText: '',
    reviewResumeConversationMode: false,
    reviewResumeHydrationFailed: false,

    isRecordingVoice: false,
    isTranscribingVoice: false,
    templateParamsVersion: 0,

    setComposerText(text: string): void {
      set({ composerText: text });
    },

    setComposerDragDepth(depth: number): void {
      set({ composerDragDepth: Math.max(0, depth) });
    },

    setDetailMessages(messages: ChatMessage[]): void {
      set({ detailMessages: Array.isArray(messages) ? messages : [] });
    },

    setDetailTemplateName(name: string): void {
      set({ detailTemplateName: name });
    },

    openToolAsNewChat(tool: NormalizedTemplate): void {
      const current = get();
      if (current.isMainStreaming || current.isReviewStreaming || current.pendingApprovalQueue.length > 0) {
        void api.cancelResponseStreaming();
      }
      const webEnabled = Boolean(tool.enableWebSearch || tool.enableWebFetch);
      set({
        detailConversationId: '',
        detailTurnIndex: 0,
        detailTemplateName: tool.name || '',
        detailMessages: [],
        detailAttachments: [],
        isInitialActionTurnPending: true,
        chatWebSearchEnabled: webEnabled,
        chatWebFetchEnabled: webEnabled,
        chatReasoningEffort: normalizeReasoningEffort(tool.reasoning_effort),
        activeMessageEditId: '',
        activeMessageEditDraft: '',
        detailInitialInputSeed: '',
        detailInitialAttachmentsSeed: [],
        pendingRequestMessages: [],
        pendingAssistantText: '',
        pendingStatusText: '',
        pendingToolActivity: [],
        pendingApprovalQueue: [],
        resolvingApprovalIds: {},
        isMainStreaming: false,
        isReviewStreaming: false,
        isReviewSession: false,
        reviewDeferInitialLlmStart: false,
        reviewHasStartedInitialRequest: false,
        reviewAllowReplace: false,
        reviewInlineTemplate: null,
        reviewCapturedText: '',
        reviewResumeConversationMode: false,
        reviewResumeHydrationFailed: false
      });
    },

    async openHistoryConversation(
      conversationId: string,
      templates: NormalizedTemplate[]
    ): Promise<{ success: boolean; resolvedToolId: number | null; oneOffFolderKey?: string | null }> {
      if (!conversationId) {
        return { success: false, resolvedToolId: null, oneOffFolderKey: null };
      }

      const current = get();
      if (current.isMainStreaming || current.isReviewStreaming || current.pendingApprovalQueue.length > 0) {
        void api.cancelResponseStreaming();
      }

      try {
        const response = await api.getInteractionConversation(conversationId);
        if (disposed) {
          return { success: false, resolvedToolId: null, oneOffFolderKey: null };
        }
        const turns = Array.isArray(response)
          ? response
          : (Array.isArray(response?.interactions) ? response.interactions : []);
        const sortedTurns = [...turns].sort((a, b) => {
          const turnDelta = Number(a.turn_index || 1) - Number(b.turn_index || 1);
          if (turnDelta !== 0) {
            return turnDelta;
          }
          return (a.id || 0) - (b.id || 0);
        });

        if (sortedTurns.length === 0) {
          api.notify?.('Conversation could not be loaded.', 'error');
          return { success: false, resolvedToolId: null };
        }

        const firstTurn = sortedTurns[0];
        const latestTurn = sortedTurns[sortedTurns.length - 1];
        const byId = toTemplateId(latestTurn.template_id)
          ? templates.find((t) => Number(t.id) === Number(latestTurn.template_id))
          : null;
        const byName = !byId && latestTurn.template_name
          ? templates.find((t) => t.name === latestTurn.template_name)
          : null;
        const chatTool = templates.find((t) => isChatTool(t)) || null;

        let resolvedTool: NormalizedTemplate | null = byId || byName || null;
        let inlineTemplate: NormalizedTemplate | null = null;
        if (!resolvedTool) {
          if (latestTurn.template_name === 'Inline Action' || !latestTurn.template_id) {
            inlineTemplate = createSyntheticInlineTemplate(
              latestTurn.template_name || 'Inline Action',
              firstTurn.prompt_text || '{{input}}'
            );
            resolvedTool = inlineTemplate;
          } else {
            resolvedTool = chatTool;
          }
        }

        if (!resolvedTool) {
          api.notify?.('No action available to open this conversation.', 'error');
          return { success: false, resolvedToolId: null };
        }

        const messages = buildMessagesFromInteractions(sortedTurns);
        const displayTitle = String(latestTurn.title || latestTurn.template_name || resolvedTool.name || '').trim();
        const webEnabled = Boolean(resolvedTool.enableWebSearch || resolvedTool.enableWebFetch);
        const inputSeed = typeof firstTurn.input_text === 'string' ? firstTurn.input_text : null;

        set({
          detailConversationId: conversationId,
          detailTurnIndex: Number(latestTurn.turn_index || sortedTurns.length),
          detailTemplateName: displayTitle,
          detailMessages: messages,
          detailAttachments: [],
          isInitialActionTurnPending: false,
          chatWebSearchEnabled: webEnabled,
          chatWebFetchEnabled: webEnabled,
          chatReasoningEffort: normalizeReasoningEffort(resolvedTool.reasoning_effort),
          activeMessageEditId: '',
        activeMessageEditDraft: '',
          detailInitialInputSeed: inputSeed,
          detailInitialAttachmentsSeed: null,
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: '',
          pendingToolActivity: [],
          pendingApprovalQueue: [],
          resolvingApprovalIds: {},
          isMainStreaming: false,
          isReviewStreaming: false,
          isReviewSession: false,
          reviewDeferInitialLlmStart: false,
          reviewHasStartedInitialRequest: false,
          reviewAllowReplace: false,
          reviewInlineTemplate: inlineTemplate,
          reviewResumeConversationMode: false,
          reviewResumeHydrationFailed: false
        });

        api.onAutoCollapseContext?.();
        const oneOffFolderKey = resolveOneOffFolderMeta(latestTurn, templates)?.folderKey ?? null;
        return {
          success: true,
          resolvedToolId: inlineTemplate ? null : resolvedTool.id,
          oneOffFolderKey
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to load conversation.';
        api.notify?.(message, 'error');
        return { success: false, resolvedToolId: null };
      }
    },

    async sendMessage(activeTool: NormalizedTemplate | null, selectedModelId: string): Promise<void> {
      const state = get();
      const tool = state.reviewInlineTemplate || activeTool;
      if (!tool) {
        return;
      }

      if (state.isMainStreaming || state.isReviewStreaming) {
        await get().cancelStreaming();
        return;
      }

      const typedText = normalizeMessageContent(state.composerText);
      const isDeferredReviewInitial = state.isReviewSession
        && state.reviewDeferInitialLlmStart
        && !state.reviewHasStartedInitialRequest;

      if (!isDeferredReviewInitial && !typedText && state.detailAttachments.length === 0) {
        return;
      }

      let composedInput = typedText;
      if (isDeferredReviewInitial) {
        const captured = normalizeMessageContent(state.reviewCapturedText);
        if (captured && typedText) {
          composedInput = `${typedText}\n\n${captured}`;
        } else {
          composedInput = typedText || captured;
        }
        if (!composedInput && state.detailAttachments.length === 0) {
          api.notify?.('Initial prompt requires input text or at least one attachment.', 'error');
          return;
        }
      }

      const settings = await api.getLlmSettings().catch(() => ({} as LlmSettings));
      const model = selectedModelId || String(settings?.selectedModel || '').trim();
      if (!model) {
        api.notify?.('Please select a model before sending a message.', 'error');
        return;
      }

      const draftSnapshot = {
        composerText: state.composerText,
        attachments: cloneAttachmentEntries(state.detailAttachments)
      };
      const pendingAttachments = state.detailAttachments.map(toPendingAttachmentInput);
      const optimisticAttachments = state.detailAttachments.map(toOptimisticAttachmentMeta);

      const isInitialTurn = isDeferredReviewInitial || state.isInitialActionTurnPending;
      const paramValues = tool.id ? getTemplateParams(tool.id) : {};
      let promptText = composedInput;
      let requestMessages: RequestMessage[];
      let ipcMessages: RequestMessage[];

      if (isInitialTurn) {
        promptText = buildInitialPromptText(tool.prompt, paramValues, composedInput);
        if (!normalizeMessageContent(promptText) && pendingAttachments.length === 0) {
          api.notify?.('Prompt is empty.', 'error');
          return;
        }
        const userTurn: RequestMessage = {
          role: 'user',
          content: promptText,
          ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {})
        };
        const ipcUserTurn: RequestMessage = { role: 'user', content: promptText };
        requestMessages = state.detailMessages.length > 0
          ? [...toRequestMessages(state.detailMessages), userTurn]
          : [userTurn];
        ipcMessages = state.detailMessages.length > 0
          ? [...toRequestMessages(state.detailMessages), ipcUserTurn]
          : [ipcUserTurn];
      } else {
        const userTurn: RequestMessage = {
          role: 'user',
          content: composedInput,
          ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {})
        };
        const ipcUserTurn: RequestMessage = { role: 'user', content: composedInput };
        requestMessages = [...toRequestMessages(state.detailMessages), userTurn];
        ipcMessages = [...toRequestMessages(state.detailMessages), ipcUserTurn];
      }

      const conversationId = state.detailConversationId || createConversationId();
      const nextTurnIndex = state.detailTurnIndex > 0 ? state.detailTurnIndex + 1 : 1;
      const streamTarget: 'main' | 'review' = state.isReviewSession ? 'review' : 'main';

      set({
        detailConversationId: conversationId,
        composerText: '',
        detailAttachments: [],
        lastDispatchedDraft: draftSnapshot,
        detailInitialInputSeed: isInitialTurn ? composedInput : state.detailInitialInputSeed,
        detailInitialAttachmentsSeed: isInitialTurn
          ? cloneAttachmentEntries(draftSnapshot.attachments)
          : state.detailInitialAttachmentsSeed,
        reviewHasStartedInitialRequest: isDeferredReviewInitial ? true : state.reviewHasStartedInitialRequest,
        reviewInitialPromptText: isDeferredReviewInitial ? promptText : state.reviewInitialPromptText,
        detailMessages: state.detailMessages,
        pendingRequestMessages: requestMessages,
        pendingAssistantText: '',
        pendingStatusText: '',
        pendingToolActivity: [],
        pendingApprovalQueue: [],
        resolvingApprovalIds: {},
        isMainStreaming: streamTarget === 'main',
        isReviewStreaming: streamTarget === 'review',
        activeMessageEditId: '',
        activeMessageEditDraft: ''
      });

      api.onAutoCollapseContext?.();

      try {
        await api.requestLlmResponse({
          templateId: tool.id || null,
          templateName: tool.name,
          promptText,
          messages: ipcMessages,
          inputText: composedInput,
          model,
          conversationId,
          turnIndex: nextTurnIndex,
          attachments: pendingAttachments,
          enableWebSearch: Boolean(get().chatWebSearchEnabled),
          enableWebFetch: Boolean(get().chatWebFetchEnabled),
          reasoningEffort: get().chatReasoningEffort,
          temperature: settings?.temperature,
          maxTokens: settings?.maxTokens,
          streamTarget
        });
        set({ isInitialActionTurnPending: false });
      } catch (error) {
        const current = get();
        const shouldRestoreDraft = !current.pendingAssistantText.trim() && current.lastDispatchedDraft !== null;
        set({
          isMainStreaming: false,
          isReviewStreaming: false,
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: '',
          ...(shouldRestoreDraft && current.lastDispatchedDraft
            ? {
              composerText: current.lastDispatchedDraft.composerText,
              detailAttachments: current.lastDispatchedDraft.attachments
            }
            : {}),
          lastDispatchedDraft: null
        });
        const message = error instanceof Error ? error.message : 'Failed to send message.';
        api.notify?.(message, 'error');
      }
    },

    async rerunInitialWithParams(
      activeTool: NormalizedTemplate | null,
      selectedModelId: string
    ): Promise<void> {
      const state = get();
      const tool = state.reviewInlineTemplate || activeTool;
      if (!tool || state.isMainStreaming || state.isReviewStreaming) {
        return;
      }
      if (state.isReviewSession && state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest) {
        return;
      }
      if (state.detailMessages.length === 0) {
        return;
      }
      if (state.detailInitialInputSeed === null) {
        api.notify?.('Cannot re-run with updated parameters because the original input was not saved.', 'error');
        return;
      }
      if (!Array.isArray(state.detailInitialAttachmentsSeed) && supportsToolAttachments(tool)) {
        api.notify?.('Cannot re-run with updated parameters because original attachments are unavailable.', 'error');
        return;
      }

      const settings = await api.getLlmSettings().catch(() => ({} as LlmSettings));
      const model = selectedModelId || String(settings?.selectedModel || '').trim();
      if (!model) {
        api.notify?.('Please select a model before sending a message.', 'error');
        return;
      }

      const seedAttachments = Array.isArray(state.detailInitialAttachmentsSeed)
        ? state.detailInitialAttachmentsSeed
        : [];
      const pendingAttachments = seedAttachments.map(toPendingAttachmentInput);
      const optimisticAttachments = seedAttachments.map(toOptimisticAttachmentMeta);

      const paramValues = tool.id ? getTemplateParams(tool.id) : {};
      const promptText = buildInitialPromptText(tool.prompt, paramValues, state.detailInitialInputSeed);
      const userTurn: RequestMessage = {
        role: 'user',
        content: promptText,
        ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {})
      };
      const ipcUserTurn: RequestMessage = { role: 'user', content: promptText };
      const requestMessages: RequestMessage[] = state.detailMessages.length > 0
        ? [...toRequestMessages(state.detailMessages), userTurn]
        : [userTurn];
      const ipcMessages: RequestMessage[] = state.detailMessages.length > 0
        ? [...toRequestMessages(state.detailMessages), ipcUserTurn]
        : [ipcUserTurn];
      const conversationId = state.detailConversationId || createConversationId();
      const nextTurnIndex = state.detailTurnIndex > 0 ? state.detailTurnIndex + 1 : 1;
      const streamTarget: 'main' | 'review' = state.isReviewSession ? 'review' : 'main';

      set({
        detailConversationId: conversationId,
        detailMessages: state.detailMessages,
        pendingRequestMessages: requestMessages,
        pendingAssistantText: '',
        pendingStatusText: '',
        pendingToolActivity: [],
        pendingApprovalQueue: [],
        resolvingApprovalIds: {},
        isMainStreaming: streamTarget === 'main',
        isReviewStreaming: streamTarget === 'review',
        activeMessageEditId: '',
        activeMessageEditDraft: ''
      });

      try {
        await api.requestLlmResponse({
          templateId: tool.id || null,
          templateName: tool.name,
          promptText,
          messages: ipcMessages,
          inputText: state.detailInitialInputSeed,
          model,
          conversationId,
          turnIndex: nextTurnIndex,
          attachments: pendingAttachments,
          enableWebSearch: Boolean(get().chatWebSearchEnabled),
          enableWebFetch: Boolean(get().chatWebFetchEnabled),
          reasoningEffort: get().chatReasoningEffort,
          temperature: settings?.temperature,
          maxTokens: settings?.maxTokens,
          streamTarget
        });
      } catch (error) {
        set({
          isMainStreaming: false,
          isReviewStreaming: false,
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: ''
        });
        const message = error instanceof Error ? error.message : 'Failed to re-run action.';
        api.notify?.(message, 'error');
      }
    },

    async updateTemplateParam(
      tool: NormalizedTemplate,
      paramName: string,
      paramValue: string,
      selectedModelId: string
    ): Promise<void> {
      const current = getTemplateParams(tool.id);
      current[paramName] = paramValue;
      setTemplateParams(tool.id, current);
      set((state) => ({ templateParamsVersion: state.templateParamsVersion + 1 }));

      const state = get();
      const canRerun = !state.isMainStreaming
        && !state.isReviewStreaming
        && !(state.isReviewSession && state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest)
        && state.detailMessages.length > 0;
      if (canRerun) {
        await get().rerunInitialWithParams(tool, selectedModelId);
      }
    },

    async handleProcessTemplateBackground(
      payload: Record<string, unknown>,
      templates: NormalizedTemplate[],
      selectedModelId: string,
      currentToolId: number | null = null
    ): Promise<{ resolvedToolId: number | null; shouldClearSelectedHistory: boolean }> {
      const state = get();
      const executionMode = String(payload.executionMode || '').trim().toLowerCase();
      const rawInlineTemplate = payload.inlineTemplate as Partial<NormalizedTemplate> | undefined;
      const rawTemplate = payload.template as Partial<NormalizedTemplate> | undefined;
      const isInlineExecution = executionMode === 'inline' || Boolean(rawInlineTemplate && !rawTemplate?.id);
      const resolvedTemplate = !isInlineExecution && rawTemplate?.id
        ? (templates.find((t) => Number(t.id) === Number(rawTemplate.id)) || (rawTemplate as NormalizedTemplate))
        : createSyntheticInlineTemplate(
          String(rawInlineTemplate?.name || rawTemplate?.name || 'Inline Action'),
          String(rawInlineTemplate?.prompt || rawTemplate?.prompt || '{{input}}')
        );
      const resolvedToolId = !isInlineExecution && resolvedTemplate.id ? Number(resolvedTemplate.id) : null;

      const capturedText = String(payload.capturedText || payload.selectedText || '');
      const paramValues = resolvedToolId ? getTemplateParams(resolvedToolId) : {};
      const promptText = typeof payload.promptText === 'string' && payload.promptText.trim()
        ? payload.promptText
        : buildInitialPromptText(resolvedTemplate.prompt, paramValues, capturedText);

      const settings = await api.getLlmSettings().catch(() => ({} as LlmSettings));
      const model = String(payload.model || selectedModelId || settings?.selectedModel || '').trim();
      if (!model) {
        api.notify?.('Please select a model before running an action.', 'error');
        return { resolvedToolId, shouldClearSelectedHistory: false };
      }

      const rawAttachments = Array.isArray(payload.initialAttachments)
        ? payload.initialAttachments
        : (Array.isArray(payload.attachments) ? payload.attachments : []);
      const incomingAttachments = rawAttachments
        .map(normalizeIncomingAttachment)
        .filter((item): item is NonNullable<typeof item> => item !== null);
      const pendingAttachments = incomingAttachments.map(toPendingAttachmentInput);
      const optimisticAttachments = incomingAttachments.map(toOptimisticAttachmentMeta);

      const forceNewConversation = Boolean(payload.forceNewConversation);
      const reuseCurrentChat = Boolean(payload.reuseCurrentChat) && !forceNewConversation;
      const shouldReuse = shouldReuseCurrentConversation({
        isInlineAction: isInlineExecution,
        incomingTemplateId: resolvedToolId,
        currentToolId,
        hasActiveInlineTemplate: Boolean(state.reviewInlineTemplate),
        currentConversationId: state.detailConversationId,
        hasVisibleMessages: state.detailMessages.length > 0,
        forceNewConversation,
        reuseCurrentChat
      });

      const conversationId = shouldReuse
        ? state.detailConversationId
        : createConversationId();
      const nextTurnIndex = shouldReuse && state.detailTurnIndex > 0
        ? state.detailTurnIndex + 1
        : 1;
      const baseMessages = shouldReuse ? state.detailMessages : [];
      const userTurn: RequestMessage = {
        role: 'user',
        content: promptText,
        ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {})
      };
      const ipcUserTurn: RequestMessage = { role: 'user', content: promptText };
      const requestMessages: RequestMessage[] = baseMessages.length > 0
        ? [...toRequestMessages(baseMessages), userTurn]
        : [userTurn];
      const ipcMessages: RequestMessage[] = baseMessages.length > 0
        ? [...toRequestMessages(baseMessages), ipcUserTurn]
        : [ipcUserTurn];
      const webEnabled = Boolean(
        payload.enableWebSearch
        ?? payload.enableWebFetch
        ?? resolvedTemplate.enableWebSearch
        ?? resolvedTemplate.enableWebFetch
      );
      const effort = normalizeReasoningEffort(
        payload.reasoningEffort ?? resolvedTemplate.reasoning_effort
      );

      set({
        detailConversationId: conversationId,
        detailTurnIndex: shouldReuse ? state.detailTurnIndex : 0,
        detailTemplateName: shouldReuse
          ? (state.detailTemplateName || resolvedTemplate.name || 'Action')
          : (resolvedTemplate.name || 'Action'),
        detailMessages: baseMessages,
        detailAttachments: [],
        lastDispatchedDraft: null,
        detailInitialInputSeed: shouldReuse ? state.detailInitialInputSeed : capturedText,
        detailInitialAttachmentsSeed: shouldReuse
          ? state.detailInitialAttachmentsSeed
          : cloneAttachmentEntries(incomingAttachments),
        isInitialActionTurnPending: false,
        chatWebSearchEnabled: webEnabled,
        chatWebFetchEnabled: webEnabled,
        chatReasoningEffort: effort,
        pendingRequestMessages: requestMessages,
        pendingAssistantText: '',
        pendingStatusText: '',
        isMainStreaming: false,
        isReviewStreaming: true,
        isReviewSession: true,
        reviewDeferInitialLlmStart: false,
        reviewHasStartedInitialRequest: true,
        reviewAllowReplace: typeof payload.allowReplace === 'boolean'
          ? payload.allowReplace
          : state.reviewAllowReplace,
        reviewInlineTemplate: resolvedToolId ? null : resolvedTemplate,
        reviewCapturedText: capturedText,
        reviewInitialTemplateName: resolvedTemplate.name || 'Unknown Action',
        reviewInitialPromptText: promptText
      });

      try {
        await api.requestLlmResponse({
          templateId: resolvedToolId,
          templateName: resolvedTemplate.name,
          promptText,
          messages: ipcMessages,
          inputText: capturedText,
          model,
          conversationId,
          turnIndex: nextTurnIndex,
          attachments: pendingAttachments,
          enableWebSearch: webEnabled,
          enableWebFetch: webEnabled,
          reasoningEffort: resolvedTemplate.reasoning_effort ?? null,
          temperature: settings?.temperature,
          maxTokens: settings?.maxTokens,
          streamTarget: 'review'
        });
      } catch (error) {
        set({
          isReviewStreaming: false,
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: ''
        });
        const message = error instanceof Error ? error.message : 'Failed to run action.';
        api.notify?.(message, 'error');
      }

      return { resolvedToolId, shouldClearSelectedHistory: !shouldReuse };
    },

    async handleEnterReviewMode(
      payload: ReviewModePayload,
      templates: NormalizedTemplate[],
      currentToolId: number | null = null
    ): Promise<{
      resolvedToolId: number | null;
      layoutMode: 'review-compact' | 'review-expanded';
      shouldClearSelectedHistory: boolean;
    }> {
      const state = get();
      const layoutMode: 'review-compact' | 'review-expanded' =
        payload.layoutMode === 'expanded' ? 'review-expanded' : 'review-compact';
      const deferStart = Boolean(payload.deferInitialLlmStart);
      const resumeMode = Boolean(payload.resumeConversation);
      const executionMode = String(payload.executionMode || '').trim().toLowerCase();
      const rawInlineTemplate = payload.inlineTemplate || (!payload.templateId && payload.template ? payload.template : undefined);
      const isInlineAction = executionMode === 'inline' || Boolean(rawInlineTemplate && !payload.templateId);

      const templateId = isInlineAction ? null : toTemplateId(payload.template?.id ?? payload.templateId);
      const matchedTemplate = templateId
        ? templates.find((t) => Number(t.id) === templateId) || null
        : null;
      const inlineTemplate = !matchedTemplate && rawInlineTemplate
        ? createSyntheticInlineTemplate(
          String(rawInlineTemplate.name || payload.templateName || 'Inline Action'),
          String(rawInlineTemplate.prompt || payload.promptText || '{{input}}')
        )
        : null;
      const activeTemplate = matchedTemplate || inlineTemplate;

      const preserveInFlight = (state.isMainStreaming || state.isReviewStreaming)
        && state.pendingRequestMessages.length > 0
        && !deferStart
        && !resumeMode;

      if (resumeMode && payload.conversationId) {
        const opened = await get().openHistoryConversation(payload.conversationId, templates);
        set({
          isReviewSession: true,
          reviewAllowReplace: typeof payload.allowReplace === 'boolean'
          ? payload.allowReplace
          : state.reviewAllowReplace,
          reviewDeferInitialLlmStart: false,
          reviewHasStartedInitialRequest: true,
          reviewResumeConversationMode: true,
          reviewResumeHydrationFailed: !opened.success
        });
        return { resolvedToolId: opened.resolvedToolId, layoutMode, shouldClearSelectedHistory: false };
      }

      if (preserveInFlight) {
        set({
          isReviewSession: true,
          reviewAllowReplace: typeof payload.allowReplace === 'boolean'
          ? payload.allowReplace
          : state.reviewAllowReplace,
          reviewCapturedText: typeof payload.capturedText === 'string'
            ? payload.capturedText
            : state.reviewCapturedText
        });
        api.onAutoCollapseContext?.();
        return { resolvedToolId: matchedTemplate?.id ?? null, layoutMode, shouldClearSelectedHistory: false };
      }

      const forceNewConversation = Boolean(payload.forceNewConversation);
      const reuseCurrentChat = Boolean(payload.reuseCurrentChat) && !forceNewConversation;
      const shouldReuse = shouldReuseCurrentConversation({
        isInlineAction: Boolean(inlineTemplate),
        incomingTemplateId: matchedTemplate?.id ?? null,
        currentToolId,
        hasActiveInlineTemplate: Boolean(state.reviewInlineTemplate),
        currentConversationId: state.detailConversationId,
        hasVisibleMessages: state.detailMessages.length > 0,
        forceNewConversation,
        reuseCurrentChat
      });

      const rawAttachments = Array.isArray(payload.initialSelectedAttachments)
        ? payload.initialSelectedAttachments
        : (Array.isArray(payload.attachments) ? payload.attachments : []);
      const incomingAttachments = rawAttachments
        .map(normalizeIncomingAttachment)
        .filter((item): item is NonNullable<typeof item> => item !== null);
      const webEnabled = Boolean(
        payload.enableWebSearch
        ?? payload.enableWebFetch
        ?? activeTemplate?.enableWebSearch
        ?? activeTemplate?.enableWebFetch
      );
      const initialResponseText = normalizeMessageContent(payload.initialResponseText);
      const baseMessages = shouldReuse ? [...state.detailMessages] : [];
      if (initialResponseText) {
        baseMessages.push({
          id: `msg-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
          role: 'assistant',
          content: initialResponseText,
          timestampIso: new Date().toISOString()
        });
      }

      set({
        detailConversationId: shouldReuse ? state.detailConversationId : '',
        detailTurnIndex: shouldReuse ? state.detailTurnIndex : 0,
        detailTemplateName: shouldReuse
          ? (state.detailTemplateName || String(payload.templateName || activeTemplate?.name || 'Action'))
          : String(payload.templateName || activeTemplate?.name || 'Action'),
        detailMessages: baseMessages,
        detailAttachments: [],
        lastDispatchedDraft: null,
        isInitialActionTurnPending: shouldReuse ? false : deferStart,
        chatWebSearchEnabled: webEnabled,
        chatWebFetchEnabled: webEnabled,
        chatReasoningEffort: normalizeReasoningEffort(
          payload.reasoningEffort ?? activeTemplate?.reasoning_effort
        ),
        activeMessageEditId: '',
        activeMessageEditDraft: '',
        detailInitialInputSeed: shouldReuse
          ? state.detailInitialInputSeed
          : (typeof payload.capturedText === 'string' ? payload.capturedText : ''),
        detailInitialAttachmentsSeed: shouldReuse
          ? state.detailInitialAttachmentsSeed
          : cloneAttachmentEntries(incomingAttachments),
        pendingRequestMessages: [],
        pendingAssistantText: '',
        pendingStatusText: '',
        pendingToolActivity: [],
        pendingApprovalQueue: [],
        resolvingApprovalIds: {},
        isMainStreaming: false,
        isReviewStreaming: !deferStart && !initialResponseText,
        isReviewSession: true,
        reviewDeferInitialLlmStart: deferStart,
        reviewHasStartedInitialRequest: !deferStart || Boolean(initialResponseText),
        reviewAllowReplace: typeof payload.allowReplace === 'boolean'
          ? payload.allowReplace
          : state.reviewAllowReplace,
        reviewInlineTemplate: inlineTemplate,
        reviewCapturedText: typeof payload.capturedText === 'string' ? payload.capturedText : '',
        reviewInitialTemplateName: String(payload.templateName || activeTemplate?.name || 'Unknown Action'),
        reviewInitialPromptText: String(payload.promptText || ''),
        reviewResumeConversationMode: false,
        reviewResumeHydrationFailed: false
      });

      api.onAutoCollapseContext?.();
      return {
        resolvedToolId: matchedTemplate?.id ?? null,
        layoutMode,
        shouldClearSelectedHistory: !shouldReuse
      };
    },

    handleExitReviewMode(payload?: ExitReviewModePayload): void {
      if (payload?.clearChat) {
        set({
          detailConversationId: '',
          detailTurnIndex: 0,
          detailMessages: [],
          detailAttachments: [],
          detailInitialInputSeed: null,
          detailInitialAttachmentsSeed: null,
          isInitialActionTurnPending: false,
          activeMessageEditId: '',
        activeMessageEditDraft: '',
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: '',
          pendingToolActivity: [],
          pendingApprovalQueue: [],
          resolvingApprovalIds: {},
          isMainStreaming: false,
          isReviewStreaming: false,
          isReviewSession: false,
          reviewDeferInitialLlmStart: false,
          reviewHasStartedInitialRequest: false,
          reviewAllowReplace: false,
          reviewInlineTemplate: null,
          reviewResumeConversationMode: false,
          reviewResumeHydrationFailed: false
        });
        return;
      }
      set({
        isReviewSession: false,
        reviewDeferInitialLlmStart: false,
        reviewHasStartedInitialRequest: false,
        reviewAllowReplace: false,
        reviewResumeConversationMode: false,
        reviewResumeHydrationFailed: false
      });
    },

    handleMainStreamUpdate(payload: StreamUpdatePayload): void {
      if (disposed) {
        return;
      }
      set((state) => applyStreamUpdate(state, payload, 'isMainStreaming'));
    },

    handleMainStreamComplete(payload?: StreamCompletePayload): void {
      if (disposed) {
        return;
      }
      set((state) => finalizeStreamedTurn(state, payload));
      api.onAutoCollapseContext?.();
      api.onMainStreamCompleted?.();
    },

    handleReviewStreamUpdate(payload: StreamUpdatePayload): void {
      if (disposed) {
        return;
      }
      set((state) => applyStreamUpdate(state, payload, 'isReviewStreaming'));
    },

    handleReviewStreamComplete(payload?: StreamCompletePayload): void {
      if (disposed) {
        return;
      }
      set((state) => finalizeStreamedTurn(state, payload));
      api.onAutoCollapseContext?.();
      api.onMainStreamCompleted?.();
    },

    handleLlmError(payload?: { error?: string; message?: string }): void {
      const state = get();
      if (state.isMainStreaming || state.isReviewStreaming || state.pendingApprovalQueue.length > 0) {
        const shouldRestoreDraft = !state.pendingAssistantText.trim() && state.lastDispatchedDraft !== null;
        const shouldRestoreRegenerate = !state.pendingAssistantText.trim() && state.pendingRegenerateSnapshot !== null;
        set({
          isMainStreaming: false,
          isReviewStreaming: false,
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: '',
          pendingToolActivity: [],
          pendingApprovalQueue: [],
          resolvingApprovalIds: {},
          ...(shouldRestoreRegenerate && state.pendingRegenerateSnapshot
            ? {
              detailMessages: [...state.detailMessages, state.pendingRegenerateSnapshot.replacedAssistantMessage]
            }
            : {}),
          ...(shouldRestoreDraft && state.lastDispatchedDraft
            ? {
              composerText: state.lastDispatchedDraft.composerText,
              detailAttachments: state.lastDispatchedDraft.attachments
            }
            : {}),
          lastDispatchedDraft: null,
          pendingRegenerateSnapshot: null
        });
      }
      const message = payload?.error || payload?.message || 'LLM request failed.';
      api.notify?.(message, 'error');
    },

    handleToolLifecycleEvent(event: ToolLifecycleEvent): void {
      if (disposed) {
        return;
      }
      set((state) => {
        if (
          state.detailConversationId &&
          event.conversationId &&
          event.conversationId !== 'default' &&
          state.detailConversationId !== event.conversationId
        ) {
          return {};
        }

        if (event.type === 'tool-start' || event.type === 'tool-result' || event.type === 'tool-error') {
          const existingIndex = state.pendingToolActivity.findIndex((item) => item.callId === event.entry.callId);
          const nextActivity = existingIndex >= 0
            ? state.pendingToolActivity.map((item, idx) => (idx === existingIndex ? event.entry : item))
            : [...state.pendingToolActivity, event.entry];
          return { pendingToolActivity: nextActivity };
        }

        if (event.type === 'tool-approval-required') {
          const alreadyQueued = state.pendingApprovalQueue.some(
            (item) => item.requestId === event.request.requestId
          );
          if (alreadyQueued) {
            return {};
          }
          return {
            pendingApprovalQueue: [...state.pendingApprovalQueue, event.request]
          };
        }

        const nextQueue = state.pendingApprovalQueue.filter(
          (item) => item.requestId !== event.requestId
        );
        const nextResolving = { ...state.resolvingApprovalIds };
        delete nextResolving[event.requestId];
        return {
          pendingApprovalQueue: nextQueue,
          resolvingApprovalIds: nextResolving
        };
      });
    },

    async resolveToolApproval(decision: ToolApprovalDecision): Promise<boolean> {
      if (!api.resolveToolApproval) {
        api.notify?.('Tool approvals are unavailable.', 'error');
        return false;
      }
      const { requestId } = decision;
      set((state) => ({
        resolvingApprovalIds: {
          ...state.resolvingApprovalIds,
          [requestId]: true
        }
      }));
      try {
        const result = await api.resolveToolApproval(decision);
        if (!result.ok) {
          api.notify?.(result.error || 'Could not resolve approval request.', 'error');
          return false;
        }
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to resolve approval request.';
        api.notify?.(message, 'error');
        return false;
      } finally {
        set((state) => {
          const nextResolving = { ...state.resolvingApprovalIds };
          delete nextResolving[requestId];
          return { resolvingApprovalIds: nextResolving };
        });
      }
    },

    async cancelStreaming(): Promise<void> {
      try {
        await api.cancelResponseStreaming();
      } catch {
        return;
      } finally {
        set((state) => {
          const snapshot = state.pendingRegenerateSnapshot;
          const partialText = state.pendingAssistantText;
          let nextMessages = state.detailMessages;
          if (snapshot) {
            if (partialText.trim()) {
              nextMessages = [
                ...state.detailMessages,
                {
                  id: `msg-assistant-${Date.now()}-${state.detailMessages.length}`,
                  role: 'assistant',
                  content: partialText,
                  timestampIso: new Date().toISOString(),
                  turnIndex: snapshot.turnIndex
                }
              ];
            } else {
              nextMessages = [...state.detailMessages, snapshot.replacedAssistantMessage];
            }
          }
          return {
            detailMessages: nextMessages,
            isMainStreaming: false,
            isReviewStreaming: false,
            pendingRequestMessages: [],
            pendingAssistantText: '',
            pendingStatusText: '',
            pendingToolActivity: [],
            pendingApprovalQueue: [],
            resolvingApprovalIds: {},
            lastDispatchedDraft: null,
            pendingRegenerateSnapshot: null
          };
        });
      }
    },

    toggleWebAccess(): void {
      set((state) => {
        const next = !(state.chatWebSearchEnabled || state.chatWebFetchEnabled);
        return {
          chatWebSearchEnabled: next,
          chatWebFetchEnabled: next
        };
      });
    },

    setReasoningEffort(effort: ReasoningEffort): void {
      set({ chatReasoningEffort: normalizeReasoningEffort(effort) });
    },

    addAttachment(entry: AttachmentEntry): void {
      set((state) => ({
        detailAttachments: [...state.detailAttachments, entry]
      }));
    },

    async attachLocalFiles(files: Array<{ name: string; path?: string; type?: string }>): Promise<void> {
      const errors: string[] = [];

      for (const file of files) {
        const localPath = typeof file.path === 'string' ? file.path.trim() : '';
        if (!localPath) {
          errors.push(`${file.name || 'File'}: Unable to access local file path.`);
          continue;
        }

        if (api.inspectAttachmentFile) {
          try {
            const result = await api.inspectAttachmentFile({
              path: localPath,
              name: file.name,
              mimeType: file.type
            });
            if (!result.success || !result.attachment) {
              errors.push(`${file.name || 'File'}: ${result.error || 'Unable to attach file.'}`);
              continue;
            }
            const info = result.attachment;
            get().addAttachment({
              kind: 'fileRef',
              type: info.kind,
              name: info.name,
              path: info.path,
              mimeType: info.mimeType,
              sizeBytes: info.sizeBytes,
              ...(typeof info.charCount === 'number' ? { charCount: info.charCount } : {}),
              ...(typeof info.truncated === 'boolean' ? { truncated: info.truncated } : {}),
              ...(info.truncationSummary ? { truncationSummary: info.truncationSummary } : {}),
              ...(typeof info.embeddedImageCount === 'number' ? { embeddedImageCount: info.embeddedImageCount } : {}),
              ...(typeof info.width === 'number' ? { width: info.width } : {}),
              ...(typeof info.height === 'number' ? { height: info.height } : {}),
              ...(typeof info.durationSec === 'number' ? { durationSec: info.durationSec } : {}),
              ...(typeof info.frameCount === 'number' ? { frameCount: info.frameCount } : {}),
              ...(typeof info.isAnimated === 'boolean' ? { isAnimated: info.isAnimated } : {}),
              ...(typeof info.hasAudio === 'boolean' ? { hasAudio: info.hasAudio } : {}),
              ...(info.previewDataUrl ? { previewDataUrl: info.previewDataUrl } : {})
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unable to attach file.';
            errors.push(`${file.name || 'File'}: ${message}`);
          }
          continue;
        }

        const lowerName = file.name.toLowerCase();
        const lowerType = (file.type || '').toLowerCase();
        const isPdf = lowerType === 'application/pdf' || lowerName.endsWith('.pdf');
        const isImage = lowerType.startsWith('image/');
        get().addAttachment({
          kind: 'fileRef',
          type: isPdf ? 'pdf' : (isImage ? 'image' : 'document'),
          name: file.name,
          path: localPath,
          ...(lowerType ? { mimeType: lowerType } : {})
        });
      }

      if (errors.length > 0) {
        api.notify?.(errors.join('\n'), 'error');
      }
    },

    removeAttachment(index: number): void {
      set((state) => ({
        detailAttachments: state.detailAttachments.filter((_, idx) => idx !== index)
      }));
    },

    async captureScreenshot(): Promise<void> {
      if (!api.captureScreenshotAttachment) {
        api.notify?.('Screenshot capture is unavailable.', 'error');
        return;
      }
      try {
        const result = await api.captureScreenshotAttachment();
        if (!result?.success) {
          api.notify?.(result?.error || 'Screenshot capture failed.', 'error');
          return;
        }
        if (result.cancelled) {
          return;
        }
        const entry = normalizeIncomingAttachment(result.attachment);
        if (!entry) {
          api.notify?.('Screenshot payload is invalid.', 'error');
          return;
        }
        get().addAttachment(entry);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Screenshot capture failed.';
        api.notify?.(message, 'error');
      }
    },

    toggleMessageEdit(
      messageId: string,
      nextContent?: string,
      options?: { activeTool?: NormalizedTemplate | null; selectedModelId?: string }
    ): void {
      const state = get();
      if (state.activeMessageEditId === messageId) {
        const contentToCommit = typeof nextContent === 'string'
          ? nextContent
          : state.activeMessageEditDraft;
        get().commitMessageEdit(messageId, contentToCommit, options);
        return;
      }
      if (state.activeMessageEditId) {
        get().commitActiveMessageEdit();
      }
      const target = get().getDisplayMessages().find((msg) => msg.id === messageId);
      set({
        activeMessageEditId: messageId,
        activeMessageEditDraft: target?.content ?? ''
      });
    },

    setActiveMessageEditDraft(draft: string): void {
      set({ activeMessageEditDraft: draft });
    },

    commitActiveMessageEdit(): void {
      const state = get();
      if (!state.activeMessageEditId) {
        return;
      }
      get().commitMessageEdit(state.activeMessageEditId, state.activeMessageEditDraft);
    },

    commitMessageEdit(
      messageId: string,
      nextContent: string,
      options?: { activeTool?: NormalizedTemplate | null; selectedModelId?: string }
    ): void {
      const state = get();
      const targetIndex = state.detailMessages.findIndex((msg) => msg.id === messageId);
      const targetMessage = targetIndex >= 0 ? state.detailMessages[targetIndex] : null;
      let lastUserIndex = -1;
      for (let i = state.detailMessages.length - 1; i >= 0; i -= 1) {
        if (state.detailMessages[i].role === 'user') {
          lastUserIndex = i;
          break;
        }
      }
      const hasFollowingAssistant = targetIndex >= 0
        && state.detailMessages.slice(targetIndex + 1).some((msg) => msg.role === 'assistant');
      const shouldAutoRegenerate = Boolean(
        targetMessage
        && targetMessage.role === 'user'
        && targetIndex === lastUserIndex
        && hasFollowingAssistant
        && !state.isMainStreaming
        && !state.isReviewStreaming
        && nextContent.trim().length > 0
        && nextContent !== targetMessage.content
      );

      set((current) => {
        const isClosingActive = current.activeMessageEditId === messageId;
        return {
          detailMessages: current.detailMessages.map((msg) =>
            msg.id === messageId ? { ...msg, content: nextContent } : msg
          ),
          activeMessageEditId: isClosingActive ? '' : current.activeMessageEditId,
          activeMessageEditDraft: isClosingActive ? '' : current.activeMessageEditDraft
        };
      });

      if (shouldAutoRegenerate) {
        void get().regenerateLatestTurn(options?.activeTool ?? null, options?.selectedModelId ?? '');
      }
    },

    async copyMessage(messageId: string): Promise<void> {
      const state = get();
      const target = state.getDisplayMessages().find((msg) => msg.id === messageId);
      if (!target) {
        return;
      }
      const textToCopy = state.activeMessageEditId === messageId
        ? state.activeMessageEditDraft
        : target.content;
      try {
        await api.copyTextToClipboard(textToCopy);
        api.notify?.('Message copied.', 'success');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to copy message.';
        api.notify?.(message, 'error');
      }
    },

    quoteMessage(messageId: string, selectedText?: string): void {
      const state = get();
      const trimmedSelection = typeof selectedText === 'string' ? selectedText.trim() : '';
      let sourceText = trimmedSelection;
      if (!sourceText) {
        const target = state.getDisplayMessages().find((msg) => msg.id === messageId);
        if (!target) {
          return;
        }
        sourceText = state.activeMessageEditId === messageId
          ? state.activeMessageEditDraft
          : target.content;
      }
      if (!sourceText.trim()) {
        return;
      }
      const nextComposerText = appendQuoteToDraft(state.composerText, sourceText);
      set({
        composerText: nextComposerText,
        composerFocusSignal: state.composerFocusSignal + 1
      });
    },

    async regenerateLatestTurn(activeTool: NormalizedTemplate | null, selectedModelId: string): Promise<void> {
      const state = get();
      if (state.isMainStreaming || state.isReviewStreaming) {
        return;
      }

      let lastAssistantIndex = -1;
      for (let i = state.detailMessages.length - 1; i >= 0; i -= 1) {
        if (state.detailMessages[i].role === 'assistant') {
          lastAssistantIndex = i;
          break;
        }
      }
      if (lastAssistantIndex < 0) {
        return;
      }

      const lastAssistant = state.detailMessages[lastAssistantIndex];
      const priorMessages = state.detailMessages.slice(0, lastAssistantIndex);
      let lastUser: ChatMessage | null = null;
      for (let i = priorMessages.length - 1; i >= 0; i -= 1) {
        if (priorMessages[i].role === 'user') {
          lastUser = priorMessages[i];
          break;
        }
      }
      if (!lastUser) {
        return;
      }

      const settings = await api.getLlmSettings().catch(() => ({} as LlmSettings));
      const model = selectedModelId || String(settings?.selectedModel || '').trim();
      if (!model) {
        api.notify?.('Please select a model before regenerating.', 'error');
        return;
      }

      const tool = state.reviewInlineTemplate || activeTool;
      const conversationId = state.detailConversationId || createConversationId();
      const targetTurnIndex = lastAssistant.turnIndex ?? lastUser.turnIndex ?? (state.detailTurnIndex || 1);
      const streamTarget: 'main' | 'review' = state.isReviewSession ? 'review' : 'main';
      const requestMessages = toRequestMessages(priorMessages);
      const ipcMessages = requestMessages.map((msg) => ({
        role: msg.role,
        content: msg.content
      }));

      set({
        detailConversationId: conversationId,
        detailMessages: priorMessages,
        pendingRegenerateSnapshot: {
          replacedAssistantMessage: lastAssistant,
          turnIndex: targetTurnIndex
        },
        pendingRequestMessages: requestMessages,
        pendingAssistantText: '',
        pendingStatusText: '',
        pendingToolActivity: [],
        pendingApprovalQueue: [],
        resolvingApprovalIds: {},
        isMainStreaming: streamTarget === 'main',
        isReviewStreaming: streamTarget === 'review',
        activeMessageEditId: '',
        activeMessageEditDraft: ''
      });

      try {
        await api.requestLlmResponse({
          templateId: tool?.id || null,
          templateName: tool?.name || state.detailTemplateName || 'Chat',
          promptText: lastUser.content,
          messages: ipcMessages,
          inputText: lastUser.content,
          model,
          conversationId,
          turnIndex: targetTurnIndex,
          attachments: [],
          regenerate: true,
          enableWebSearch: Boolean(get().chatWebSearchEnabled),
          enableWebFetch: Boolean(get().chatWebFetchEnabled),
          reasoningEffort: get().chatReasoningEffort,
          temperature: settings?.temperature,
          maxTokens: settings?.maxTokens,
          streamTarget
        });
      } catch (error) {
        const current = get();
        const shouldRestore = !current.pendingAssistantText.trim() && current.pendingRegenerateSnapshot !== null;
        set({
          isMainStreaming: false,
          isReviewStreaming: false,
          pendingRequestMessages: [],
          pendingAssistantText: '',
          pendingStatusText: '',
          ...(shouldRestore && current.pendingRegenerateSnapshot
            ? {
              detailMessages: [...current.detailMessages, current.pendingRegenerateSnapshot.replacedAssistantMessage]
            }
            : {}),
          pendingRegenerateSnapshot: null
        });
        const message = error instanceof Error ? error.message : 'Failed to regenerate response.';
        api.notify?.(message, 'error');
      }
    },

    async forkConversationAtTurn(upToTurnIndex: number): Promise<string | null> {
      const state = get();
      if (state.isMainStreaming || state.isReviewStreaming) {
        return null;
      }
      if (!state.detailConversationId || !Number.isInteger(upToTurnIndex) || upToTurnIndex < 1) {
        return null;
      }
      if (!api.forkInteractionConversation) {
        api.notify?.('Conversation branching is unavailable.', 'error');
        return null;
      }

      try {
        const result = await api.forkInteractionConversation({
          conversationId: state.detailConversationId,
          upToTurnIndex
        });
        if (!result?.success || !result.conversationId) {
          api.notify?.(result?.error || 'Failed to branch conversation.', 'error');
          return null;
        }
        api.onConversationForked?.(result.conversationId);
        api.notify?.('Conversation branched.', 'success');
        return result.conversationId;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to branch conversation.';
        api.notify?.(message, 'error');
        return null;
      }
    },

    async replaceReviewText(): Promise<void> {
      get().commitActiveMessageEdit();
      const text = get().getLatestAssistantText();
      if (!text) {
        return;
      }
      await api.replaceTextAndClose(text);
    },

    async checkVoiceCapability(): Promise<boolean> {
      try {
        if (api.getAudioTranscriptionCapability) {
          const cap = await api.getAudioTranscriptionCapability();
          if (cap.available) {
            return true;
          }
          api.notify?.(
            'Voice transcription requires a configured speech-to-text provider (OpenAI, Google Gemini, Alibaba Qwen, DeepSeek, xAI Grok, OpenRouter, or a compatible endpoint).',
            'info'
          );
          api.onOpenSettingsSection?.('api-keys');
          return false;
        }
        const [orStatus, chatGptStatus, directByokStatus] = await Promise.all([
          api.getOpenRouterKeyStatus ? api.getOpenRouterKeyStatus() : Promise.resolve({ hasKey: true }),
          api.getChatGptStatus ? api.getChatGptStatus() : Promise.resolve({ connected: false }),
          api.getDirectByokStatus ? api.getDirectByokStatus() : Promise.resolve(null)
        ]);
        const hasOpenAiByok = Boolean(directByokStatus?.openai?.hasKey);
        if (hasOpenAiByok || orStatus?.hasKey) {
          return true;
        }
        if (chatGptStatus?.connected || directByokStatus?.anthropic?.hasKey || directByokStatus?.google?.hasKey) {
          api.notify?.(
            'Voice transcription requires an OpenAI API key or OpenRouter connection. Please configure one in Settings.',
            'info'
          );
          api.onOpenSettingsSection?.('api-keys');
          return false;
        }
        return true;
      } catch {
        return true;
      }
    },

    setVoiceRecording(recording: boolean): void {
      set({ isRecordingVoice: Boolean(recording) });
    },

    setVoiceTranscribing(transcribing: boolean): void {
      set({ isTranscribingVoice: Boolean(transcribing) });
    },

    isAnyStreaming(): boolean {
      const state = get();
      return state.isMainStreaming || state.isReviewStreaming;
    },

    getDisplayMessages(): ChatMessage[] {
      const state = get();
      const output: ChatMessage[] = [...state.detailMessages];

      if (state.isMainStreaming || state.isReviewStreaming) {
        const lastPendingUser = [...state.pendingRequestMessages]
          .reverse()
          .find((msg) => msg.role === 'user');
        const pendingAttachments = lastPendingUser?.attachments ?? [];
        if (lastPendingUser && (lastPendingUser.content || pendingAttachments.length > 0)) {
          const tail = output[output.length - 1];
          if (!tail || tail.role !== 'user' || tail.content !== lastPendingUser.content) {
            output.push({
              id: 'pending-user',
              role: 'user',
              content: lastPendingUser.content,
              timestampIso: new Date().toISOString(),
              ...(pendingAttachments.length > 0 ? { attachments: pendingAttachments } : {})
            });
          }
        }
        if (state.pendingStatusText) {
          output.push({
            id: 'stream-status',
            role: 'status',
            content: state.pendingStatusText,
            timestampIso: new Date().toISOString()
          });
        }
        if (state.pendingRequestMessages.length > 0 || state.pendingAssistantText) {
          output.push({
            id: 'stream-assistant',
            role: 'assistant',
            content: state.pendingAssistantText || '...',
            timestampIso: new Date().toISOString()
          });
        }
      }

      return output;
    },

    getLatestAssistantText(): string {
      const state = get();
      if (state.pendingAssistantText.trim()) {
        return state.pendingAssistantText;
      }
      for (let i = state.detailMessages.length - 1; i >= 0; i -= 1) {
        const msg = state.detailMessages[i];
        if (msg.role !== 'assistant') {
          continue;
        }
        const effectiveContent = state.activeMessageEditId === msg.id
          ? state.activeMessageEditDraft
          : msg.content;
        if (effectiveContent.trim()) {
          return effectiveContent;
        }
      }
      return '';
    },

    dispose(): void {
      disposed = true;
    }
  }));
}
