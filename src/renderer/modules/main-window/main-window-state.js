/**
 * Owns renderer runtime state for the main window flow.
 */
export class MainWindowState {
  /**
   * Create one state container instance.
   */
  constructor() {
    this.catalog = {
      templates: [],
      defaultTemplateId: null,
      actionDisplayLimit: 7
    };

    this.history = {
      conversations: [],
      activeQuery: '',
      selectedConversationId: null,
      pageLimit: 50,
      pageOffset: 0,
      conversationsTotalCount: 0,
      loading: false,
      hasMore: true,
      chatDisplayLimit: 10
    };

    this.chat = {
      selectedToolId: null,
      selectedSidebarTab: 'tools',
      isInitialActionTurnPending: false,
      detailConversationId: '',
      detailTurnIndex: 0,
      detailMessages: [],
      detailAttachments: [],
      chatWebSearchEnabled: false,
      chatWebFetchEnabled: false,
      chatReasoningEffort: 'none',
      activeMessageEditId: '',
      detailInitialInputSeed: '',
      detailInitialAttachmentsSeed: [],
      composerDragDepth: 0
    };

    this.stream = {
      pendingRequestMessages: [],
      pendingAssistantText: '',
      pendingStatusText: '',
      isMainStreaming: false,
      isReviewStreaming: false
    };

    this.review = {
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
      preReviewSidebarCollapsed: false
    };

    this.ui = {
      uiMode: 'main',
      hasManualContextOverride: false,
      contextCollapsed: false,
      attachOptionsOpen: false,
      reasoningEffortOpen: false
    };
  }

  /**
   * Return one read-oriented snapshot for rendering.
   * @returns {object}
   */
  getSnapshot() {
    return {
      catalog: { ...this.catalog },
      history: { ...this.history },
      chat: { ...this.chat },
      stream: { ...this.stream },
      review: { ...this.review },
      ui: { ...this.ui }
    };
  }

  /**
   * Set stream state for one active target.
   * @param {'main'|'review'} target
   * @returns {void}
   */
  setStreamingTarget(target) {
    this.stream.isMainStreaming = target === 'main';
    this.stream.isReviewStreaming = target === 'review';
  }

  /**
   * Clear all pending stream buffers and flags.
   * @returns {void}
   */
  clearStreamingState() {
    this.stream.isMainStreaming = false;
    this.stream.isReviewStreaming = false;
    this.stream.pendingAssistantText = '';
    this.stream.pendingStatusText = '';
    this.stream.pendingRequestMessages = [];
  }

  /**
   * Reset review session flags to defaults.
   * @returns {void}
   */
  resetReviewFlags() {
    this.review.isReviewSession = false;
    this.review.reviewDeferInitialLlmStart = false;
    this.review.reviewHasStartedInitialRequest = false;
    this.review.reviewAllowReplace = false;
    this.review.reviewInlineTemplate = null;
    this.review.reviewCapturedText = '';
    this.review.reviewInitialTemplateName = 'Unknown Action';
    this.review.reviewInitialPromptText = '';
    this.review.reviewResumeConversationMode = false;
    this.review.reviewResumeHydrationFailed = false;
  }

  /**
   * Reset detail conversation state for a fresh chat.
   * @returns {void}
   */
  resetDetailConversation() {
    this.chat.detailConversationId = '';
    this.chat.detailTurnIndex = 0;
    this.chat.detailMessages = [];
    this.chat.detailAttachments = [];
    this.chat.activeMessageEditId = '';
    this.chat.detailInitialInputSeed = '';
    this.chat.detailInitialAttachmentsSeed = [];
    this.stream.pendingRequestMessages = [];
    this.stream.pendingAssistantText = '';
    this.stream.pendingStatusText = '';
    this.stream.isMainStreaming = false;
    this.stream.isReviewStreaming = false;
  }

  /**
   * Get legacy flattened state property.
   * @param {string} key
   * @returns {*}
   */
  getValue(key) {
    if (key in this.catalog) return this.catalog[key];
    if (key in this.history) return this.history[key];
    if (key in this.chat) return this.chat[key];
    if (key in this.stream) return this.stream[key];
    if (key in this.review) return this.review[key];
    if (key in this.ui) return this.ui[key];
    return undefined;
  }

  /**
   * Set legacy flattened state property.
   * @param {string} key
   * @param {*} value
   * @returns {void}
   */
  setValue(key, value) {
    if (key in this.catalog) {
      this.catalog[key] = value;
      return;
    }
    if (key in this.history) {
      this.history[key] = value;
      return;
    }
    if (key in this.chat) {
      this.chat[key] = value;
      return;
    }
    if (key in this.stream) {
      this.stream[key] = value;
      return;
    }
    if (key in this.review) {
      this.review[key] = value;
      return;
    }
    if (key in this.ui) {
      this.ui[key] = value;
    }
  }

  /**
   * Return whether any stream is currently active.
   * @returns {boolean}
   */
  isAnyStreaming() {
    return Boolean(this.stream.isMainStreaming || this.stream.isReviewStreaming);
  }

  /**
   * Get flat alias: templates.
   */
  get templates() { return this.catalog.templates; }
  /**
   * Set flat alias: templates.
   */
  set templates(value) { this.catalog.templates = value; }

  /**
   * Get flat alias: defaultTemplateId.
   */
  get defaultTemplateId() { return this.catalog.defaultTemplateId; }
  /**
   * Set flat alias: defaultTemplateId.
   */
  set defaultTemplateId(value) { this.catalog.defaultTemplateId = value; }

  /**
   * Get flat alias: actionDisplayLimit.
   * @returns {number}
   */
  get actionDisplayLimit() { return this.catalog.actionDisplayLimit; }
  /**
   * Set flat alias: actionDisplayLimit.
   * @param {number} value
   */
  set actionDisplayLimit(value) { this.catalog.actionDisplayLimit = value; }

  /**
   * Get flat alias: chatDisplayLimit.
   * @returns {number}
   */
  get chatDisplayLimit() { return this.history.chatDisplayLimit; }
  /**
   * Set flat alias: chatDisplayLimit.
   * @param {number} value
   */
  set chatDisplayLimit(value) { this.history.chatDisplayLimit = value; }

  /**
   * Get flat alias: historyConversations.
   */
  get historyConversations() { return this.history.conversations; }
  /**
   * Set flat alias: historyConversations.
   */
  set historyConversations(value) { this.history.conversations = value; }

  /**
   * Get flat alias: activeHistoryQuery.
   */
  get activeHistoryQuery() { return this.history.activeQuery; }
  /**
   * Set flat alias: activeHistoryQuery.
   */
  set activeHistoryQuery(value) { this.history.activeQuery = value; }

  /**
   * Get flat alias: selectedHistoryConversationId.
   */
  get selectedHistoryConversationId() { return this.history.selectedConversationId; }
  /**
   * Set flat alias: selectedHistoryConversationId.
   */
  set selectedHistoryConversationId(value) { this.history.selectedConversationId = value; }

  /**
   * Get flat alias: historyPageLimit.
   * @returns {number}
   */
  get historyPageLimit() { return this.history.pageLimit; }
  /**
   * Set flat alias: historyPageLimit.
   * @param {number} value
   */
  set historyPageLimit(value) { this.history.pageLimit = value; }

  /**
   * Get flat alias: historyPageOffset.
   * @returns {number}
   */
  get historyPageOffset() { return this.history.pageOffset; }
  /**
   * Set flat alias: historyPageOffset.
   * @param {number} value
   */
  set historyPageOffset(value) { this.history.pageOffset = value; }

  /**
   * Get flat alias: historyConversationsTotalCount.
   * @returns {number}
   */
  get historyConversationsTotalCount() { return this.history.conversationsTotalCount; }
  /**
   * Set flat alias: historyConversationsTotalCount.
   * @param {number} value
   */
  set historyConversationsTotalCount(value) { this.history.conversationsTotalCount = value; }

  /**
   * Get flat alias: historyLoading.
   * @returns {boolean}
   */
  get historyLoading() { return this.history.loading; }
  /**
   * Set flat alias: historyLoading.
   * @param {boolean} value
   */
  set historyLoading(value) { this.history.loading = value; }

  /**
   * Get flat alias: historyHasMore.
   * @returns {boolean}
   */
  get historyHasMore() { return this.history.hasMore; }
  /**
   * Set flat alias: historyHasMore.
   * @param {boolean} value
   */
  set historyHasMore(value) { this.history.hasMore = value; }

  /**
   * Get flat alias: selectedToolId.
   */
  get selectedToolId() { return this.chat.selectedToolId; }
  /**
   * Set flat alias: selectedToolId.
   */
  set selectedToolId(value) { this.chat.selectedToolId = value; }

  /**
   * Get flat alias: selectedSidebarTab.
   */
  get selectedSidebarTab() { return this.chat.selectedSidebarTab; }
  /**
   * Set flat alias: selectedSidebarTab.
   */
  set selectedSidebarTab(value) { this.chat.selectedSidebarTab = value; }

  /**
   * Get flat alias: isInitialActionTurnPending.
   */
  get isInitialActionTurnPending() { return this.chat.isInitialActionTurnPending; }
  /**
   * Set flat alias: isInitialActionTurnPending.
   */
  set isInitialActionTurnPending(value) { this.chat.isInitialActionTurnPending = value; }

  /**
   * Get flat alias: detailConversationId.
   */
  get detailConversationId() { return this.chat.detailConversationId; }
  /**
   * Set flat alias: detailConversationId.
   */
  set detailConversationId(value) { this.chat.detailConversationId = value; }

  /**
   * Get flat alias: detailTurnIndex.
   */
  get detailTurnIndex() { return this.chat.detailTurnIndex; }
  /**
   * Set flat alias: detailTurnIndex.
   */
  set detailTurnIndex(value) { this.chat.detailTurnIndex = value; }

  /**
   * Get flat alias: detailMessages.
   */
  get detailMessages() { return this.chat.detailMessages; }
  /**
   * Set flat alias: detailMessages.
   */
  set detailMessages(value) { this.chat.detailMessages = value; }

  /**
   * Get flat alias: detailAttachments.
   */
  get detailAttachments() { return this.chat.detailAttachments; }
  /**
   * Set flat alias: detailAttachments.
   */
  set detailAttachments(value) { this.chat.detailAttachments = value; }

  /**
   * Get flat alias: chatWebSearchEnabled.
   */
  get chatWebSearchEnabled() { return this.chat.chatWebSearchEnabled; }
  /**
   * Set flat alias: chatWebSearchEnabled.
   */
  set chatWebSearchEnabled(value) { this.chat.chatWebSearchEnabled = value; }

  /**
   * Get flat alias: chatWebFetchEnabled.
   */
  get chatWebFetchEnabled() { return this.chat.chatWebFetchEnabled; }
  /**
   * Set flat alias: chatWebFetchEnabled.
   */
  set chatWebFetchEnabled(value) { this.chat.chatWebFetchEnabled = value; }

  /**
   * Get flat alias: chatReasoningEffort.
   */
  get chatReasoningEffort() { return this.chat.chatReasoningEffort; }
  /**
   * Set flat alias: chatReasoningEffort.
   */
  set chatReasoningEffort(value) { this.chat.chatReasoningEffort = value; }

  /**
   * Get flat alias: activeMessageEditId.
   */
  get activeMessageEditId() { return this.chat.activeMessageEditId; }
  /**
   * Set flat alias: activeMessageEditId.
   */
  set activeMessageEditId(value) { this.chat.activeMessageEditId = value; }

  /**
   * Get flat alias: detailInitialInputSeed.
   */
  get detailInitialInputSeed() { return this.chat.detailInitialInputSeed; }
  /**
   * Set flat alias: detailInitialInputSeed.
   */
  set detailInitialInputSeed(value) { this.chat.detailInitialInputSeed = value; }

  /**
   * Get flat alias: detailInitialAttachmentsSeed.
   */
  get detailInitialAttachmentsSeed() { return this.chat.detailInitialAttachmentsSeed; }
  /**
   * Set flat alias: detailInitialAttachmentsSeed.
   */
  set detailInitialAttachmentsSeed(value) { this.chat.detailInitialAttachmentsSeed = value; }

  /**
   * Get flat alias: composerDragDepth.
   */
  get composerDragDepth() { return this.chat.composerDragDepth; }
  /**
   * Set flat alias: composerDragDepth.
   */
  set composerDragDepth(value) { this.chat.composerDragDepth = value; }

  /**
   * Get flat alias: pendingRequestMessages.
   */
  get pendingRequestMessages() { return this.stream.pendingRequestMessages; }
  /**
   * Set flat alias: pendingRequestMessages.
   */
  set pendingRequestMessages(value) { this.stream.pendingRequestMessages = value; }

  /**
   * Get flat alias: pendingAssistantText.
   */
  get pendingAssistantText() { return this.stream.pendingAssistantText; }
  /**
   * Set flat alias: pendingAssistantText.
   */
  set pendingAssistantText(value) { this.stream.pendingAssistantText = value; }

  /**
   * Get flat alias: pendingStatusText.
   */
  get pendingStatusText() { return this.stream.pendingStatusText; }

  /**
   * Set flat alias: pendingStatusText.
   */
  set pendingStatusText(value) { this.stream.pendingStatusText = value; }

  /**
   * Get flat alias: isMainStreaming.
   */
  get isMainStreaming() { return this.stream.isMainStreaming; }
  /**
   * Set flat alias: isMainStreaming.
   */
  set isMainStreaming(value) { this.stream.isMainStreaming = value; }

  /**
   * Get flat alias: isReviewStreaming.
   */
  get isReviewStreaming() { return this.stream.isReviewStreaming; }
  /**
   * Set flat alias: isReviewStreaming.
   */
  set isReviewStreaming(value) { this.stream.isReviewStreaming = value; }

  /**
   * Get flat alias: isReviewSession.
   */
  get isReviewSession() { return this.review.isReviewSession; }
  /**
   * Set flat alias: isReviewSession.
   */
  set isReviewSession(value) { this.review.isReviewSession = value; }

  /**
   * Get flat alias: reviewDeferInitialLlmStart.
   */
  get reviewDeferInitialLlmStart() { return this.review.reviewDeferInitialLlmStart; }
  /**
   * Set flat alias: reviewDeferInitialLlmStart.
   */
  set reviewDeferInitialLlmStart(value) { this.review.reviewDeferInitialLlmStart = value; }

  /**
   * Get flat alias: reviewHasStartedInitialRequest.
   */
  get reviewHasStartedInitialRequest() { return this.review.reviewHasStartedInitialRequest; }
  /**
   * Set flat alias: reviewHasStartedInitialRequest.
   */
  set reviewHasStartedInitialRequest(value) { this.review.reviewHasStartedInitialRequest = value; }

  /**
   * Get flat alias: reviewAllowReplace.
   */
  get reviewAllowReplace() { return this.review.reviewAllowReplace; }
  /**
   * Set flat alias: reviewAllowReplace.
   */
  set reviewAllowReplace(value) { this.review.reviewAllowReplace = value; }

  /**
   * Get flat alias: reviewInlineTemplate.
   */
  get reviewInlineTemplate() { return this.review.reviewInlineTemplate; }
  /**
   * Set flat alias: reviewInlineTemplate.
   */
  set reviewInlineTemplate(value) { this.review.reviewInlineTemplate = value; }

  /**
   * Get flat alias: reviewCapturedText.
   */
  get reviewCapturedText() { return this.review.reviewCapturedText; }
  /**
   * Set flat alias: reviewCapturedText.
   */
  set reviewCapturedText(value) { this.review.reviewCapturedText = value; }

  /**
   * Get flat alias: reviewInitialTemplateName.
   */
  get reviewInitialTemplateName() { return this.review.reviewInitialTemplateName; }
  /**
   * Set flat alias: reviewInitialTemplateName.
   */
  set reviewInitialTemplateName(value) { this.review.reviewInitialTemplateName = value; }

  /**
   * Get flat alias: reviewInitialPromptText.
   */
  get reviewInitialPromptText() { return this.review.reviewInitialPromptText; }
  /**
   * Set flat alias: reviewInitialPromptText.
   */
  set reviewInitialPromptText(value) { this.review.reviewInitialPromptText = value; }

  /**
   * Get flat alias: reviewResumeConversationMode.
   */
  get reviewResumeConversationMode() { return this.review.reviewResumeConversationMode; }
  /**
   * Set flat alias: reviewResumeConversationMode.
   */
  set reviewResumeConversationMode(value) { this.review.reviewResumeConversationMode = value; }

  /**
   * Get flat alias: reviewResumeHydrationFailed.
   */
  get reviewResumeHydrationFailed() { return this.review.reviewResumeHydrationFailed; }
  /**
   * Set flat alias: reviewResumeHydrationFailed.
   */
  set reviewResumeHydrationFailed(value) { this.review.reviewResumeHydrationFailed = value; }

  /**
   * Get flat alias: preReviewSidebarCollapsed.
   */
  get preReviewSidebarCollapsed() { return this.review.preReviewSidebarCollapsed; }
  /**
   * Set flat alias: preReviewSidebarCollapsed.
   */
  set preReviewSidebarCollapsed(value) { this.review.preReviewSidebarCollapsed = value; }

  /**
   * Get flat alias: uiMode.
   */
  get uiMode() { return this.ui.uiMode; }
  /**
   * Set flat alias: uiMode.
   */
  set uiMode(value) { this.ui.uiMode = value; }

  /**
   * Get flat alias: hasManualContextOverride.
   */
  get hasManualContextOverride() { return this.ui.hasManualContextOverride; }
  /**
   * Set flat alias: hasManualContextOverride.
   */
  set hasManualContextOverride(value) { this.ui.hasManualContextOverride = value; }

  /**
   * Get flat alias: contextCollapsed.
   */
  get contextCollapsed() { return this.ui.contextCollapsed; }
  /**
   * Set flat alias: contextCollapsed.
   */
  set contextCollapsed(value) { this.ui.contextCollapsed = value; }

  /**
   * Get flat alias: attachOptionsOpen.
   */
  get attachOptionsOpen() { return this.ui.attachOptionsOpen; }
  /**
   * Set flat alias: attachOptionsOpen.
   */
  set attachOptionsOpen(value) { this.ui.attachOptionsOpen = value; }

  /**
   * Get flat alias: reasoningEffortOpen.
   */
  get reasoningEffortOpen() { return this.ui.reasoningEffortOpen; }
  /**
   * Set flat alias: reasoningEffortOpen.
   */
  set reasoningEffortOpen(value) { this.ui.reasoningEffortOpen = value; }
}
