/**
 * Owns stream update and completion state transitions.
 */
export class StreamSessionService {
  /**
   * Create one stream service.
   */
  constructor() {}

  /**
   * Handle one stream update payload.
   * @param {object} context
   * @returns {void}
   */
  handleUpdate(context) {
    const {
      state,
      target,
      payload,
      renderChatView,
      scrollMainChatToBottom
    } = context;

    state.isMainStreaming = target === 'main';
    state.isReviewStreaming = target === 'review';
    if (payload && Object.prototype.hasOwnProperty.call(payload, 'responseText')) {
      state.pendingAssistantText = typeof payload?.responseText === 'string' ? payload.responseText : '';
    }
    if (payload && Object.prototype.hasOwnProperty.call(payload, 'statusText')) {
      state.pendingStatusText = typeof payload?.statusText === 'string' ? payload.statusText : '';
    }
    if (typeof payload?.conversationId === 'string' && payload.conversationId.trim()) {
      state.detailConversationId = payload.conversationId;
    }
    if (Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0) {
      state.detailTurnIndex = payload.turnIndex;
    }

    renderChatView();
    scrollMainChatToBottom();
  }

  /**
   * Handle one stream completion payload.
   * @param {object} context
   * @returns {Promise<void>}
   */
  async handleComplete(context) {
    const {
      state,
      target,
      payload,
      normalizeMessageContent,
      finalizeStreamedTurn,
      maybeAutoCollapseContextPanel,
      renderAttachmentList,
      renderWebSearchToggle,
      renderChatView,
      scrollMainChatToBottom,
      refreshHistoryList
    } = context;

    const responseText = typeof payload?.responseText === 'string' ? payload.responseText : state.pendingAssistantText;
    if (target === 'review') {
      if (normalizeMessageContent(responseText) || state.pendingRequestMessages.length > 0) {
        finalizeStreamedTurn(responseText);
      }
    } else {
      finalizeStreamedTurn(responseText);
    }

    if (typeof payload?.conversationId === 'string' && payload.conversationId.trim()) {
      state.detailConversationId = payload.conversationId;
    }
    if (Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0) {
      state.detailTurnIndex = payload.turnIndex;
    }

    state.isMainStreaming = false;
    state.isReviewStreaming = false;
    state.pendingAssistantText = '';
    state.pendingStatusText = '';
    state.pendingRequestMessages = [];
    state.detailAttachments = [];
    state.activeMessageEditId = '';

    if (target === 'review') {
      state.reviewHasStartedInitialRequest = true;
    } else {
      maybeAutoCollapseContextPanel();
    }

    renderAttachmentList();
    renderWebSearchToggle();
    renderChatView();
    scrollMainChatToBottom();

    if (typeof refreshHistoryList === 'function') {
      await refreshHistoryList(state.activeHistoryQuery);
    }
  }

  /**
   * Handle one top-level LLM error payload.
   * @param {object} context
   * @returns {void}
   */
  handleLlmError(context) {
    const {
      state,
      payload,
      showNotification,
      renderChatView
    } = context;

    if (state.isMainStreaming || state.isReviewStreaming) {
      state.isMainStreaming = false;
      state.isReviewStreaming = false;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.pendingStatusText = '';
      renderChatView();
    }

    showNotification(payload?.message || 'OpenRouter request failed.', 'error');
  }
}
