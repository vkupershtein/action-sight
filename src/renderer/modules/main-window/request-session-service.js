/**
 * Owns request-session send pipelines for main and review chat modes.
 */
export class RequestSessionService {
  /**
   * Create one request session service.
   */
  constructor() {}

  /**
   * Send one main chat message.
   * @param {object} context
   * @returns {Promise<void>}
   */
  async sendMainMessage(context) {
    const {
      state,
      getSelectedTool,
      normalizeMessageContent,
      buildInitialPrompt,
      toRequestMessages,
      createConversationId,
      attachmentService,
      historyConversationService,
      getSelectedModel,
      showNotification,
      renderChatView,
      autoResizeComposerInput,
      closeParamsPopover,
      maybeAutoCollapseContextPanel,
      scrollMainChatToBottom,
      inputElement
    } = context;

    const tool = getSelectedTool();
    if (!tool || !inputElement) return;

    const userText = normalizeMessageContent(inputElement.value);
    if (!userText && state.detailAttachments.length === 0) return;

    const settings = await window.electronAPI.getLlmSettings();
    const model = getSelectedModel() || settings?.selectedModel;
    if (!model) {
      showNotification('Please select a model before sending a message.', 'error');
      return;
    }

    if (!state.detailMessages.length && state.detailConversationId) {
      const restored = await historyConversationService.restoreDetailState(state.detailConversationId);
      if (restored.success && restored.state) {
        state.detailConversationId = restored.state.detailConversationId;
        state.detailTurnIndex = restored.state.detailTurnIndex;
        state.detailMessages = restored.state.detailMessages;
        state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
        state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
      }
    }

    let requestAttachments = [];
    try {
      requestAttachments = await attachmentService.buildRequestParts(state.detailAttachments);
    } catch (error) {
      showNotification(error?.message || 'Failed to prepare attachments.', 'error');
      return;
    }

    const isInitialActionTurn = Boolean(state.isInitialActionTurnPending);
    let promptText = userText;
    let requestMessages = [];
    if (isInitialActionTurn) {
      promptText = buildInitialPrompt(tool, userText);
      state.detailInitialInputSeed = userText;
      state.detailInitialAttachmentsSeed = attachmentService.cloneEntries(state.detailAttachments);
      requestMessages = [{ role: 'user', content: promptText }];
    } else {
      requestMessages = [...toRequestMessages(state.detailMessages), { role: 'user', content: userText }];
    }

    if (!state.detailConversationId) {
      state.detailConversationId = createConversationId();
      state.detailTurnIndex = 0;
    }

    state.pendingRequestMessages = requestMessages;
    state.pendingAssistantText = '';
    state.pendingStatusText = '';
    state.isMainStreaming = true;
    state.isReviewStreaming = false;

    inputElement.value = '';
    autoResizeComposerInput(inputElement);
    closeParamsPopover();
    maybeAutoCollapseContextPanel();
    renderChatView();
    scrollMainChatToBottom();

    try {
      await window.electronAPI.requestLlmResponse({
        templateId: tool.id,
        templateName: tool.name,
        promptText,
        messages: requestMessages,
        inputText: userText,
        model,
        conversationId: state.detailConversationId,
        turnIndex: state.detailTurnIndex > 0 ? state.detailTurnIndex + 1 : 1,
        attachments: requestAttachments,
        enableWebSearch: Boolean(state.chatWebSearchEnabled),
        enableWebFetch: Boolean(state.chatWebFetchEnabled),
        reasoningEffort: state.chatReasoningEffort,
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens,
        streamTarget: 'main'
      });
      state.isInitialActionTurnPending = false;
    } catch (error) {
      state.isMainStreaming = false;
      state.isReviewStreaming = false;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.pendingStatusText = '';
      renderChatView();
      showNotification(error?.message || 'Failed to send message.', 'error');
      return;
    }
  }

  /**
   * Send one deferred initial review message.
   * @param {object} context
   * @returns {Promise<void>}
   */
  async sendReviewInitialMessage(context) {
    const {
      state,
      getSelectedTool,
      normalizeMessageContent,
      buildReviewComposedInputText,
      canSendInitialReviewPrompt,
      buildInitialPrompt,
      reserveNextTurnPayload,
      attachmentService,
      getSelectedModel,
      showNotification,
      renderChatView,
      autoResizeComposerInput,
      maybeAutoCollapseContextPanel,
      scrollMainChatToBottom,
      inputElement
    } = context;

    const tool = getSelectedTool();
    if (!tool || !inputElement) return;

    const typedText = normalizeMessageContent(inputElement.value);
    const composedInputText = buildReviewComposedInputText(typedText);
    if (!canSendInitialReviewPrompt(tool, composedInputText)) {
      showNotification('Initial prompt requires input text or at least one attachment.', 'error');
      return;
    }

    const settings = await window.electronAPI.getLlmSettings();
    const model = getSelectedModel() || settings?.selectedModel;
    if (!model) {
      showNotification('Please select a model before sending a message.', 'error');
      return;
    }

    const promptText = buildInitialPrompt(tool, composedInputText);
    if (!normalizeMessageContent(promptText)) {
      showNotification('Prompt is empty.', 'error');
      return;
    }

    let requestAttachments = [];
    try {
      requestAttachments = await attachmentService.buildRequestParts(state.detailAttachments);
    } catch (error) {
      showNotification(error?.message || 'Failed to prepare attachments.', 'error');
      return;
    }

    state.reviewHasStartedInitialRequest = true;
    state.isInitialActionTurnPending = true;
    state.reviewInitialPromptText = promptText;
    state.detailInitialInputSeed = composedInputText;
    state.detailInitialAttachmentsSeed = attachmentService.cloneEntries(state.detailAttachments);
    state.pendingRequestMessages = [{ role: 'user', content: promptText }];
    state.pendingAssistantText = '';
    state.pendingStatusText = '';
    state.detailMessages = [];
    state.isReviewStreaming = true;
    state.isMainStreaming = false;

    inputElement.value = '';
    autoResizeComposerInput(inputElement);
    maybeAutoCollapseContextPanel();
    renderChatView();
    scrollMainChatToBottom();

    const nextTurn = reserveNextTurnPayload();
    try {
      await window.electronAPI.requestLlmResponse({
        templateId: tool.id,
        templateName: tool.name,
        promptText,
        messages: [...state.pendingRequestMessages],
        inputText: composedInputText,
        model,
        conversationId: nextTurn.conversationId,
        turnIndex: nextTurn.turnIndex,
        attachments: requestAttachments,
        enableWebSearch: Boolean(state.chatWebSearchEnabled),
        enableWebFetch: Boolean(state.chatWebFetchEnabled),
        reasoningEffort: state.chatReasoningEffort,
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens,
        streamTarget: 'review'
      });
      state.isInitialActionTurnPending = false;
    } catch (error) {
      state.isReviewStreaming = false;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.pendingStatusText = '';
      renderChatView();
      showNotification(error?.message || 'Failed to send review prompt.', 'error');
    }
  }

  /**
   * Send one review follow-up message.
   * @param {object} context
   * @returns {Promise<void>}
   */
  async sendReviewFollowupMessage(context) {
    const {
      state,
      getSelectedTool,
      normalizeMessageContent,
      toRequestMessages,
      reserveNextTurnPayload,
      attachmentService,
      historyConversationService,
      getSelectedModel,
      showNotification,
      renderChatView,
      autoResizeComposerInput,
      scrollMainChatToBottom,
      inputElement
    } = context;

    const tool = getSelectedTool();
    if (!tool || !inputElement) return;
    if (state.reviewResumeHydrationFailed) return;

    const followupText = normalizeMessageContent(inputElement.value);
    if (!followupText) return;

    const settings = await window.electronAPI.getLlmSettings();
    const model = getSelectedModel() || settings?.selectedModel;
    if (!model) {
      showNotification('Please select a model before sending a message.', 'error');
      return;
    }

    if (!state.detailMessages.length && state.detailConversationId) {
      const restored = await historyConversationService.restoreDetailState(state.detailConversationId);
      if (restored.success && restored.state) {
        state.detailConversationId = restored.state.detailConversationId;
        state.detailTurnIndex = restored.state.detailTurnIndex;
        state.detailMessages = restored.state.detailMessages;
        state.isInitialActionTurnPending = false;
        state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
        state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
      }
    }

    const historyMessages = toRequestMessages(state.detailMessages);
    const requestMessages = [...historyMessages, { role: 'user', content: followupText }];

    let requestAttachments = [];
    try {
      requestAttachments = await attachmentService.buildRequestParts(state.detailAttachments);
    } catch (error) {
      showNotification(error?.message || 'Failed to prepare attachments.', 'error');
      return;
    }

    state.pendingRequestMessages = requestMessages;
    state.pendingAssistantText = '';
    state.pendingStatusText = '';
    state.isReviewStreaming = true;
    state.isMainStreaming = false;

    inputElement.value = '';
    autoResizeComposerInput(inputElement);
    renderChatView();
    scrollMainChatToBottom();

    const nextTurn = reserveNextTurnPayload();
    try {
      await window.electronAPI.requestLlmResponse({
        templateId: tool.id,
        templateName: tool.name || state.reviewInitialTemplateName || 'Follow-up',
        promptText: followupText,
        messages: requestMessages,
        inputText: followupText,
        model,
        conversationId: nextTurn.conversationId,
        turnIndex: nextTurn.turnIndex,
        attachments: requestAttachments,
        enableWebSearch: Boolean(state.chatWebSearchEnabled),
        enableWebFetch: Boolean(state.chatWebFetchEnabled),
        reasoningEffort: state.chatReasoningEffort,
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens,
        streamTarget: 'review'
      });
      state.isInitialActionTurnPending = false;
    } catch (error) {
      state.isReviewStreaming = false;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.pendingStatusText = '';
      renderChatView();
      showNotification(error?.message || 'Failed to send follow-up.', 'error');
    }
  }

  /**
   * Rerun initial prompt with updated parameter selections.
   * @param {object} context
   * @returns {Promise<void>}
   */
  async rerunInitialWithParams(context) {
    const {
      state,
      getSelectedTool,
      normalizeMessageContent,
      buildInitialPrompt,
      toRequestMessages,
      reserveNextTurnPayload,
      attachmentService,
      supportsToolAttachments,
      getTemplateParams,
      replaceParameters,
      getSelectedModel,
      showNotification,
      renderChatView,
      scrollMainChatToBottom
    } = context;

    const tool = getSelectedTool();
    if (!tool) return;
    if (state.isAnyStreaming && state.isAnyStreaming()) return;
    if (state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest) return;

    if (state.detailInitialInputSeed === null) {
      showNotification('Cannot rerun with updated params: original input is unavailable for this chat.', 'error');
      return;
    }

    let rerunAttachmentEntries = [];
    if (Array.isArray(state.detailInitialAttachmentsSeed)) {
      rerunAttachmentEntries = attachmentService.cloneEntries(state.detailInitialAttachmentsSeed);
    } else {
      if (supportsToolAttachments(tool)) {
        showNotification('Cannot rerun with updated params: original attachments are unavailable for this chat.', 'error');
        return;
      }
    }

    let rerunAttachments = [];
    try {
      rerunAttachments = await attachmentService.buildRequestParts(rerunAttachmentEntries);
    } catch (error) {
      showNotification(error?.message || 'Failed to prepare attachments for rerun.', 'error');
      return;
    }

    const settings = await window.electronAPI.getLlmSettings();
    const model = getSelectedModel() || settings?.selectedModel;
    if (!model) {
      showNotification('Please select a model before sending a message.', 'error');
      return;
    }

    let promptText = buildInitialPrompt(tool, state.detailInitialInputSeed || '');
    promptText = replaceParameters(promptText, getTemplateParams(tool.id));

    state.reviewHasStartedInitialRequest = true;
    state.isInitialActionTurnPending = false;
    state.reviewInitialPromptText = promptText;

    const requestMessages = state.detailMessages.length
      ? [...toRequestMessages(state.detailMessages), { role: 'user', content: promptText }]
      : [{ role: 'user', content: promptText }];

    state.pendingRequestMessages = requestMessages;
    state.pendingAssistantText = '';
    state.pendingStatusText = '';
    state.isMainStreaming = !state.isReviewSession;
    state.isReviewStreaming = state.isReviewSession;
    renderChatView();
    scrollMainChatToBottom();

    const nextTurn = reserveNextTurnPayload();
    try {
      await window.electronAPI.requestLlmResponse({
        templateId: tool.id,
        templateName: tool.name,
        promptText,
        inputText: normalizeMessageContent(state.detailInitialInputSeed || ''),
        messages: requestMessages,
        model,
        conversationId: nextTurn.conversationId,
        turnIndex: nextTurn.turnIndex,
        attachments: rerunAttachments,
        enableWebSearch: Boolean(state.chatWebSearchEnabled),
        enableWebFetch: Boolean(state.chatWebFetchEnabled),
        reasoningEffort: state.chatReasoningEffort,
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens,
        streamTarget: state.isReviewSession ? 'review' : 'main'
      });
    } catch (error) {
      state.isMainStreaming = false;
      state.isReviewStreaming = false;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.pendingStatusText = '';
      renderChatView();
      showNotification(error?.message || 'Failed to rerun prompt with updated params.', 'error');
    }
  }
}
