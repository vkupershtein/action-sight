import {
  setCurrentSelectedText,
  getSelectedModel,
  setSelectedModel,
  setTemperature,
  setMaxTokens,
  getTemplateParams,
  setTemplateParams
} from '../state.js';
import { showNotification, hideNotification } from '../notifications.js';
import { setupTemplateModalListeners } from '../modals/template-modal.js';
import { setupSettingsModalListeners, openSettingsModal } from '../modals/settings-modal.js';
import { initCatalogModal } from '../modals/catalog-modal.js';
import {
  containsInputPlaceholder,
  formatHotkeyForDisplay,
  replaceInputPlaceholder,
  replaceParameters,
  extractParameters
} from '../utils.js';
import { setupDebugLogging } from '../debug-logging.js';
import {
  applyModelSelection,
  getModelSelectionUpdatedEventName,
  initModelSelector,
  resolveModelLabel
} from '../models.js';
import { applyThemeToDocument, loadAndApplyTheme, subscribeToThemeChanges } from '../theme.js';
import { renderMarkdownToSafeHtml } from '../markdown.js';

import { MainWindowState } from './main-window-state.js';
import { AttachmentService } from './attachment-service.js';
import { HistoryConversationService } from './history-conversation-service.js';
import { RequestSessionService } from './request-session-service.js';
import { StreamSessionService } from './stream-session-service.js';
import { UiModeController } from './ui-mode-controller.js';
import { MainWindowRenderer } from './main-window-renderer.js';
import { MainWindowEventBinder } from './main-window-event-binder.js';
import {
  toTemplateId,
  normalizeTemplate,
  getToolShortcutLabel,
  getSupportedToolFeatures,
  normalizeMessageContent,
  toRequestMessages,
  createConversationId,
  formatTimeLabel,
  getOrderedToolsForSidebar,
  isChatTool,
  getDefaultOrChatToolId
} from './pure-utils.js';

const MODAL_PARTIAL_NAMES = ['onboarding', 'settings-modal', 'template-modal', 'catalog-modal'];
const SESSION_KEYS = {
  sidebarCollapsed: 'main.sidebarCollapsed',
  contextCollapsed: 'main.contextCollapsed',
  contextManual: 'main.contextManual'
};
const SIDEBAR_SCROLLABLE_IDS = ['toolsList', 'railHistoryList'];
const TOOL_FEATURE_IDS = ['chat', 'screenshot', 'web_access', 'shortcut'];
const MODEL_PARAM_NAME = '__model__';
const REASONING_EFFORT_PARAM_NAME = '__reasoning_effort__';

/**
 * Main window runtime controller.
 */
export class MainWindowController {
  /**
   * Create one main-window controller instance.
   */
  constructor() {
    this.state = new MainWindowState();
    this.attachmentService = new AttachmentService({ electronAPI: window.electronAPI });
    this.historyConversationService = new HistoryConversationService({
      electronAPI: window.electronAPI,
      createChatMessageFactory: (role, content, timestampIso = '') => this.createChatMessage(role, content, timestampIso)
    });
    this.requestSessionService = new RequestSessionService();
    this.streamSessionService = new StreamSessionService();
    this.mainWindowRenderer = new MainWindowRenderer({
      documentRef: document,
      renderMarkdownToSafeHtml
    });
    this.eventBinder = new MainWindowEventBinder({
      windowRef: window,
      documentRef: document,
      electronAPI: window.electronAPI
    });
    this.uiModeController = new UiModeController({
      state: this.state,
      documentRef: document,
      windowRef: window,
      sessionStorageRef: sessionStorage,
      sessionKeys: SESSION_KEYS,
      sidebarScrollableIds: SIDEBAR_SCROLLABLE_IDS,
      onReviewReplaceStateChanged: () => {
        this.renderReviewReplaceBar();
      }
    });
    this.mediaRecorder = null;
    this.audioChunks = [];
    this.isRecordingVoice = false;
  }

  /**
   * Create one local message model.
   * @param {string} role
   * @param {string} content
   * @param {string} [timestampIso]
   * @returns {{id: string, role: string, content: string, timestampIso: string}}
   */
  createChatMessage(role, content, timestampIso = '') {
    return {
      id: `msg-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      role: role === 'assistant' ? 'assistant' : 'user',
      content: typeof content === 'string' ? content : '',
      timestampIso: timestampIso || new Date().toISOString()
    };
  }

  /**
   * Get active selected tool object.
   * @returns {object|null}
   */
  getSelectedTool() {
    if (this.state.reviewInlineTemplate) {
      return this.state.reviewInlineTemplate;
    }

    const id = toTemplateId(this.state.selectedToolId);
    if (!id) return null;
    return this.state.templates.find((template) => Number(template.id) === id) || null;
  }

  /**
   * Normalize one inline-review template payload.
   * @param {unknown} payload
   * @returns {object|null}
   */
  normalizeInlineReviewTemplate(payload) {
    if (!payload || typeof payload !== 'object') {
      return null;
    }

    const name = String(payload?.name || '').trim();
    const prompt = String(payload?.prompt || '').trim();
    if (!name || !prompt) {
      return null;
    }

    return {
      id: null,
      name,
      prompt,
      allowPreSendInput: Boolean(payload?.allowPreSendInput ?? payload?.allow_pre_send_input),
      allowScreenshotInput: Boolean(payload?.allowScreenshotInput ?? payload?.allow_screenshot_input),
      enableWebSearch: Boolean(payload?.enableWebSearch ?? payload?.enable_web_search),
      enableWebFetch: Boolean(payload?.enableWebFetch ?? payload?.enable_web_fetch)
    };
  }

  /**
   * Build feature chips for one tool context panel.
   * @param {object} tool
   * @returns {Array<{label: string, active: boolean}>}
   */
  buildToolFeatureTags(tool) {
    const supportedFeatures = getSupportedToolFeatures(tool);
    const shortcutLabel = getToolShortcutLabel(tool);
    const supportsCoreFeature = ['chat', 'screenshot', 'web_access']
      .some((featureId) => supportedFeatures.has(featureId));

    if (!supportsCoreFeature) {
      return [
        { label: 'Basic', active: true },
        ...(shortcutLabel ? [{ label: shortcutLabel, active: true }] : [])
      ];
    }

    return TOOL_FEATURE_IDS.map((id) => {
      if (id === 'chat') return { label: 'Chat', active: supportedFeatures.has('chat') };
      if (id === 'screenshot') return { label: 'Screenshot', active: supportedFeatures.has('screenshot') };
      if (id === 'web_access') return { label: 'Web Access', active: supportedFeatures.has('web_access') };
      return { label: shortcutLabel || 'Shortcut', active: supportedFeatures.has('shortcut') };
    });
  }

  /**
   * Build sidebar tool order with pinned tools first.
   * @returns {Array<object>}
   */
  getOrderedToolsForSidebar() {
    return getOrderedToolsForSidebar(this.state.templates, this.state.defaultTemplateId);
  }

  /**
   * Upsert one interaction row into local conversation history state.
   * @param {object} interaction
   * @returns {boolean}
   */
  upsertHistoryInteraction(interaction) {
    const upserted = this.historyConversationService.upsertInteraction(this.state.historyConversations, interaction);
    if (!upserted.updated) return false;
    this.state.historyConversations = upserted.conversations;
    return true;
  }

  /**
   * Load and inject modal partial HTML blocks.
   * @returns {Promise<void>}
   */
  async loadModalPartials() {
    const modalRoot = document.getElementById('modalRoot');
    if (!modalRoot || !window.electronAPI?.getRendererPartial) return;

    const fragments = await Promise.all(
      MODAL_PARTIAL_NAMES.map((name) => window.electronAPI.getRendererPartial(name))
    );
    modalRoot.innerHTML = fragments.join('\n');
  }

  /**
   * Check whether two dates share the same calendar day.
   * @param {Date} left
   * @param {Date} right
   * @returns {boolean}
   */
  isSameCalendarDay(left, right) {
    return (
      left.getFullYear() === right.getFullYear()
      && left.getMonth() === right.getMonth()
      && left.getDate() === right.getDate()
    );
  }

  /**
   * Format one history timestamp for compact rail metadata.
   * @param {string} value
   * @returns {string}
   */
  formatHistoryRailTimestamp(value) {
    const timestamp = Date.parse(value || '');
    if (!Number.isFinite(timestamp)) return '';

    const date = new Date(timestamp);
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    if (this.isSameCalendarDay(date, now)) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    if (this.isSameCalendarDay(date, yesterday)) return 'Yesterday';

    const ageInDays = Math.floor(
      (
        Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
        - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
      ) / 86400000
    );
    if (ageInDays >= 0 && ageInDays < 7) return date.toLocaleDateString([], { weekday: 'short' });
    if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  }

  /**
   * Build first-turn prompt from tool template.
   * @param {object} tool
   * @param {string} inputText
   * @returns {string}
   */
  buildInitialPrompt(tool, inputText) {
    let promptText = replaceInputPlaceholder(tool.prompt || '', inputText || '');
    promptText = replaceParameters(promptText, getTemplateParams(tool.id));
    return promptText;
  }

  /**
   * Build composed initial review input from captured and typed text.
   * @param {string} typedText
   * @returns {string}
   */
  buildReviewComposedInputText(typedText) {
    const typed = normalizeMessageContent(typedText);
    const captured = normalizeMessageContent(this.state.reviewCapturedText);

    if (this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) {
      return typed;
    }

    if (!captured) return typed;
    if (!typed) return captured;
    return `${captured}\n\n${typed}`;
  }

  /**
   * Validate review initial-send requirements.
   * @param {object|null} tool
   * @param {string} composedInputText
   * @returns {boolean}
   */
  canSendInitialReviewPrompt(tool, composedInputText) {
    if (!tool) return false;
    if (!containsInputPlaceholder(tool.prompt || '')) return true;
    if (normalizeMessageContent(composedInputText).length > 0) return true;
    return this.state.detailAttachments.length > 0;
  }

  /**
   * Reserve conversation id and next turn index.
   * @returns {{conversationId: string, turnIndex: number}}
   */
  reserveNextTurnPayload() {
    if (!this.state.detailConversationId) {
      this.state.detailConversationId = createConversationId(window);
    }
    const nextTurn = Number.isInteger(this.state.detailTurnIndex) && this.state.detailTurnIndex > 0 ? this.state.detailTurnIndex + 1 : 1;
    this.state.detailTurnIndex = nextTurn;
    return {
      conversationId: this.state.detailConversationId,
      turnIndex: nextTurn
    };
  }

  /**
   * Append normalized attachment entries from selected files.
   * @param {Array<File>} files
   * @returns {void}
   */
  appendComposerAttachments(files) {
    const selectedFiles = Array.isArray(files) ? files : [];
    selectedFiles.forEach((file) => {
      const normalized = this.attachmentService.normalizeLocalFile(file);
      if (normalized) this.state.detailAttachments.push(normalized);
    });
  }

  /**
   * Remove one attachment by index and refresh chips.
   * @param {number} index
   * @returns {void}
   */
  removeComposerAttachmentAt(index) {
    if (!Number.isInteger(index) || index < 0) return;
    this.state.detailAttachments = this.state.detailAttachments.filter((_, itemIndex) => itemIndex !== index);
    this.renderAttachmentList();
  }

  /**
   * Handle one model change from the params popover.
   * @param {string} value
   * @returns {Promise<void>}
   */
  async handleParamPopoverModelChange(value) {
    const modelId = String(value || '').trim();
    if (!modelId) return;

    await applyModelSelection(modelId, {
      persist: true,
      emitEvent: true,
      closeDropdown: false
    });

    if (this.isAnyStreaming()) return;
    if (this.state.isReviewSession && this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) return;
    if (this.state.detailMessages.length === 0) return;
    await this.rerunInitialPromptWithUpdatedParams();
  }

  /**
   * Handle parameter select changes from the params popover.
   * @param {string} paramName
   * @param {string} value
   * @returns {Promise<void>}
   */
  async handleParamPopoverSelectChange(paramName, value) {
    const tool = this.getSelectedTool();
    if (!tool) return;
    const name = String(paramName || '').trim();
    if (!name) return;
    if (name === MODEL_PARAM_NAME) {
      await this.handleParamPopoverModelChange(value);
      return;
    }
    if (name === REASONING_EFFORT_PARAM_NAME) {
      this.state.chatReasoningEffort = value || 'none';
      this.renderReasoningEffort();
      return;
    }

    const next = getTemplateParams(tool.id);
    next[name] = value;
    setTemplateParams(tool.id, next);
    if (this.isAnyStreaming()) return;
    if (this.state.isReviewSession && this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) return;
    if (this.state.detailMessages.length === 0) return;
    await this.rerunInitialPromptWithUpdatedParams();
  }

  /**
   * Resolve whether any active chat stream is in progress.
   * @returns {boolean}
   */
  isAnyStreaming() {
    return this.state.isMainStreaming || this.state.isReviewStreaming;
  }

  /**
   * Render context panel metadata and active chat header from current tool.
   * @returns {void}
   */
  renderContextPanel() {
    const tool = this.getSelectedTool();
    let displayName = tool ? String(tool.name || '') : 'Action';
    if (this.state.detailTemplateName && typeof this.state.detailTemplateName === 'string' && this.state.detailTemplateName.trim().length > 0) {
      displayName = this.state.detailTemplateName.trim();
    }
    const shortcutLabel = tool ? getToolShortcutLabel(tool) : '';

    this.mainWindowRenderer.renderContextPanel({
      name: displayName,
      prompt: tool ? String(tool.prompt || '').trim() : '',
      tags: tool ? this.buildToolFeatureTags(tool) : [],
      shortcutLabel
    });
    this.renderToolbarNewChatButton();
  }

  /**
   * Render toolbar new-chat button availability state.
   * @returns {void}
   */
  renderToolbarNewChatButton() {
    const selectedToolId = toTemplateId(this.state.selectedToolId);
    const canStartNewChat = Boolean(
      selectedToolId
      && this.state.templates.some((tool) => Number(tool.id) === selectedToolId)
    );
    this.mainWindowRenderer.renderToolbarNewChatButton({
      enabled: canStartNewChat
    });
    this.renderFloatingControls();
  }

  /**
   * Render floating workspace controls (New Chat & Action Parameters).
   * @returns {void}
   */
  renderFloatingControls() {
    const hasMessages = Array.isArray(this.state.detailMessages) && this.state.detailMessages.length > 0;
    const hasConversation = Boolean(this.state.activeConversationId);
    const composerInput = document.getElementById('detailComposerInput');
    const hasComposerText = Boolean(composerInput && composerInput.value && composerInput.value.trim());
    const canStartNewChat = hasMessages || hasConversation || hasComposerText;

    const tool = this.getSelectedTool();
    const params = extractParameters(tool?.prompt || '');
    const hasParams = params.length > 0;

    const popover = document.getElementById('paramsPopover');
    const isParamsOpen = Boolean(popover && popover.classList.contains('is-visible'));

    this.mainWindowRenderer.renderFloatingControls({
      canStartNewChat,
      hasParams,
      isParamsOpen
    });
  }

  /**
   * Render attachment chips.
   * @returns {void}
   */
  renderAttachmentList() {
    this.mainWindowRenderer.renderAttachmentList({
      attachments: this.state.detailAttachments
    });
  }

  /**
   * Render attach-options popover state.
   * @returns {void}
   */
  renderAttachOptionsPopover() {
    this.mainWindowRenderer.renderAttachOptionsPopover({
      visible: this.state.attachOptionsOpen
    });
  }

  /**
   * Toggle attach-options popover visibility.
   * @returns {void}
   */
  toggleAttachOptionsPopover() {
    this.state.attachOptionsOpen = !this.state.attachOptionsOpen;
    this.renderAttachOptionsPopover();
    this.closeParamsPopover();
    this.positionAttachOptionsPopover();
  }

  /**
   * Close attach-options popover when open.
   * @returns {void}
   */
  closeAttachOptionsPopover() {
    if (!this.state.attachOptionsOpen) return;
    this.state.attachOptionsOpen = false;
    this.renderAttachOptionsPopover();
  }

  /**
   * Position attach-options popover above and horizontally centered to its trigger button.
   * @returns {void}
   */
  positionAttachOptionsPopover() {
    const button = document.getElementById('detailAddAttachmentBtn');
    const popover = document.getElementById('attachOptionsPopover');
    if (!button || !popover || !this.state.attachOptionsOpen) return;

    const buttonRect = button.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    const margin = 8;
    const maxLeft = window.innerWidth - popoverRect.width - margin;
    const centeredLeft = buttonRect.left + (buttonRect.width / 2) - (popoverRect.width / 2);
    const nextLeft = Math.min(Math.max(centeredLeft, margin), Math.max(margin, maxLeft));
    const nextBottom = window.innerHeight - buttonRect.top + margin;

    popover.style.left = `${nextLeft}px`;
    popover.style.bottom = `${nextBottom}px`;
  }

  /**
   * Handle one attach-options action.
   * @param {string} action
   * @returns {Promise<void>}
   */
  async handleAttachAction(action) {
    const normalizedAction = String(action || '').trim().toLowerCase();
    if (!normalizedAction) return;
    this.closeAttachOptionsPopover();

    if (normalizedAction === 'file') {
      const attachmentInput = document.getElementById('detailAttachmentInput');
      if (attachmentInput instanceof HTMLInputElement) {
        attachmentInput.click();
      }
      return;
    }

    if (normalizedAction !== 'screenshot') return;

    try {
      const result = await this.attachmentService.captureScreenshotAttachment();
      if (result?.cancelled || !result?.entry) return;
      this.state.detailAttachments.push(result.entry);
      this.renderAttachmentList();
    } catch (error) {
      showNotification(error?.message || 'Failed to capture screenshot.', 'error');
    }
  }

  /**
   * Prevent default browser drag/drop behavior.
   * @param {DragEvent} event
   * @returns {void}
   */
  preventDefaultDragBehavior(event) {
    event.preventDefault();
    event.stopPropagation();
  }

  /**
   * Apply drag-active visual state for composer shell.
   * @param {boolean} isActive
   * @returns {void}
   */
  setComposerDragState(isActive) {
    const composer = document.querySelector('.panel-composer');
    if (!(composer instanceof HTMLElement)) return;
    composer.classList.toggle('is-drag-active', Boolean(isActive));
  }

  /**
   * Resolve latest assistant message text from transcript and pending stream buffer.
   * @returns {string}
   */
  getLatestAssistantMessageText() {
    if (normalizeMessageContent(this.state.pendingAssistantText)) {
      return String(this.state.pendingAssistantText || '');
    }
    for (let index = this.state.detailMessages.length - 1; index >= 0; index -= 1) {
      const message = this.state.detailMessages[index];
      if (message?.role === 'assistant') {
        return String(message.content || '');
      }
    }
    return '';
  }

  /**
   * Render review inline replace action visibility and state.
   * @returns {void}
   */
  renderReviewReplaceBar() {
    const replaceText = normalizeMessageContent(this.getLatestAssistantMessageText());
    this.mainWindowRenderer.renderReviewReplaceBar({
      show: this.state.isReviewSession && this.state.reviewAllowReplace,
      disabled: this.isAnyStreaming() || replaceText.length === 0
    });
  }

  /**
   * Render composer send/stop button state.
   * @returns {void}
   */
  renderComposerSendButton() {
    this.mainWindowRenderer.renderComposerSendButton({
      streaming: this.isAnyStreaming()
    });
    this.renderFloatingControls();
  }

  /**
   * Render tools list in sidebar tools tab.
   * @returns {void}
   */
  renderToolsList() {
    const allItems = this.getOrderedToolsForSidebar().map((tool) => {
      const toolId = Number(tool.id);
      return {
        id: toolId,
        name: String(tool.name || ''),
        isPinned: Number(this.state.defaultTemplateId) === toolId,
        isActive: Number(this.state.selectedToolId) === toolId,
        isChat: isChatTool(tool),
        shortcutLabel: getToolShortcutLabel(tool)
      };
    });

    const displayLimit = Number(this.state.actionDisplayLimit) || 7;
    const items = allItems.slice(0, displayLimit);

    this.mainWindowRenderer.renderToolsList({
      items,
      totalCount: allItems.length,
      displayLimit
    });
  }

  /**
   * Render history list in sidebar history tab.
   * @returns {void}
   */
  renderHistoryRail() {
    const allItems = this.state.historyConversations.map((conversation) => {
      const title = String(conversation?.latest?.title || conversation?.latest?.template_name || '').trim() || 'Untitled Chat';
      const date = conversation?.latest?.updated_at || conversation?.latest?.created_at || '';
      const dateText = this.formatHistoryRailTimestamp(date);
      const modelText = String(conversation?.latest?.model || '').trim() || 'Unknown model';
      const metaText = dateText ? `${modelText} | ${dateText}` : modelText;
      return {
        id: String(conversation.id || ''),
        title,
        meta: metaText,
        isActive: conversation.id === this.state.selectedHistoryConversationId
      };
    });

    const displayLimit = Number(this.state.chatDisplayLimit) || 10;
    const items = allItems.slice(0, displayLimit);
    const totalCount = Math.max(allItems.length, Number(this.state.historyConversationsTotalCount) || 0);

    this.mainWindowRenderer.renderHistoryRail({
      items,
      totalCount,
      displayLimit
    });
  }

  /**
   * Expand tools pagination by 10.
   * @returns {void}
   */
  handleToolsMore() {
    this.state.actionDisplayLimit = (Number(this.state.actionDisplayLimit) || 7) + 10;
    this.renderToolsList();
  }

  /**
   * Reset tools pagination to initial compact count.
   * @returns {void}
   */
  handleToolsLess() {
    this.state.actionDisplayLimit = 7;
    this.renderToolsList();
  }

  /**
   * Expand chat history pagination by 25.
   * @returns {Promise<void>}
   */
  async handleChatsMore() {
    const currentLimit = Number(this.state.chatDisplayLimit) || 10;
    const nextLimit = currentLimit + 25;
    this.state.chatDisplayLimit = nextLimit;
    if (this.state.historyConversations.length < nextLimit && this.state.historyHasMore) {
      await this.loadMoreHistory();
    }
    this.renderHistoryRail();
  }

  /**
   * Reset chat history pagination to initial compact count.
   * @returns {void}
   */
  handleChatsLess() {
    this.state.chatDisplayLimit = 10;
    this.renderHistoryRail();
  }

  /**
   * Open inline chat history search input.
   * @returns {void}
   */
  openInlineChatSearch() {
    this.mainWindowRenderer.setChatSearchInlineVisible(true);
  }

  /**
   * Close inline chat history search input and reset query if empty.
   * @returns {void}
   */
  closeInlineChatSearch() {
    const searchInput = document.getElementById('railHistorySearchInput');
    if (searchInput instanceof HTMLInputElement) {
      if (searchInput.value) {
        searchInput.value = '';
        this.searchHistory('');
      }
    }
    this.mainWindowRenderer.setChatSearchInlineVisible(false);
  }

  /**
   * Render web-search toggle state.
   * @returns {void}
   */
  renderWebSearchToggle() {
    this.mainWindowRenderer.renderWebSearchToggle({
      enabled: this.state.chatWebSearchEnabled
    });
    this.mainWindowRenderer.renderWebFetchToggle({
      enabled: this.state.chatWebFetchEnabled
    });
    this.renderReasoningEffort();
  }

  /**
   * Render reasoning effort popover and pill button.
   * @param {{visible?: boolean}} [options]
   * @returns {void}
   */
  renderReasoningEffort(options = {}) {
    const activeTool = this.getSelectedTool();
    const effort = (this.state.chatReasoningEffort !== null && this.state.chatReasoningEffort !== undefined)
      ? this.state.chatReasoningEffort
      : (activeTool?.reasoningEffort ?? activeTool?.reasoning_effort ?? 'none');
    const rawModelId = getSelectedModel() || '';
    const formattedModelName = resolveModelLabel(rawModelId);
    const visible = typeof options.visible === 'boolean' ? options.visible : Boolean(this.state.reasoningEffortOpen);
    this.mainWindowRenderer.renderReasoningEffort({
      effort,
      modelName: formattedModelName,
      rawModelId,
      visible
    });
  }

  /**
   * Toggle the reasoning model dropdown.
   * @returns {void}
   */
  toggleReasoningModelDropdown() {
    this.mainWindowRenderer.toggleReasoningModelDropdown();
  }

  /**
   * Close the reasoning model dropdown.
   * @returns {void}
   */
  closeReasoningModelDropdown() {
    this.mainWindowRenderer.closeReasoningModelDropdown();
  }

  /**
   * Toggle the reasoning effort popover.
   * @returns {void}
   */
  toggleReasoningPopover() {
    this.state.reasoningEffortOpen = !this.state.reasoningEffortOpen;
    if (!this.state.reasoningEffortOpen) {
      this.mainWindowRenderer.closeReasoningModelDropdown();
    }
    this.renderReasoningEffort({ visible: this.state.reasoningEffortOpen });
  }

  /**
   * Close the reasoning effort popover.
   * @returns {void}
   */
  closeReasoningPopover() {
    if (!this.state.reasoningEffortOpen) return;
    this.state.reasoningEffortOpen = false;
    this.mainWindowRenderer.closeReasoningModelDropdown();
    this.renderReasoningEffort({ visible: false });
  }

  /**
   * Set reasoning effort by discrete slider index (0: none, 1: low, 2: medium, 3: high).
   * @param {number} index
   * @returns {void}
   */
  setReasoningEffortIndex(index) {
    const levels = ['none', 'low', 'medium', 'high'];
    const nextEffort = levels[index] ?? 'none';
    this.state.chatReasoningEffort = nextEffort;
    this.renderReasoningEffort({ visible: true });
  }

  /**
   * Render status bar with tool/chat counts.
   * @returns {void}
   */
  renderStatusBar() {
    this.mainWindowRenderer.renderStatusBar({
      toolsCount: this.state.templates.length,
      chatsCount: this.state.historyConversationsTotalCount
    });
  }

  /**
   * Render footer app version from main process metadata.
   * @returns {Promise<void>}
   */
  async renderStatusBarVersion() {
    const versionEl = document.getElementById('statusbarVersion');
    if (!versionEl) return;
    if (!window.electronAPI?.getAppVersion) return;

    try {
      const version = String(await window.electronAPI.getAppVersion() || '').trim();
      versionEl.textContent = version ? `v${version}` : 'v-';
    } catch {
      versionEl.textContent = 'v-';
    }
  }

  /**
   * Scroll main chat viewport to the latest message.
   * @returns {void}
   */
  scrollMainChatToBottom() {
    const chatContainerEl = document.getElementById('chatContainer');
    const chatMessagesEl = document.getElementById('chatMessages');
    const scrollTarget = chatContainerEl || chatMessagesEl;
    if (!scrollTarget) return;
    scrollTarget.scrollTop = scrollTarget.scrollHeight;
  }

  /**
   * Render message stream or empty state.
   * @returns {void}
   */
  renderChatView() {
    const renderMessages = [...this.state.detailMessages];
    if (this.isAnyStreaming()) {
      if (this.state.pendingRequestMessages.length > 0) {
        const lastRequest = this.state.pendingRequestMessages[this.state.pendingRequestMessages.length - 1];
        const lastExisting = renderMessages[renderMessages.length - 1];
        if (!lastExisting || lastExisting.content !== lastRequest.content || lastExisting.role !== 'user') {
          renderMessages.push(this.createChatMessage('user', lastRequest.content));
        }
      }
      if (normalizeMessageContent(this.state.pendingStatusText)) {
        renderMessages.push({
          id: 'stream-status',
          role: 'status',
          content: String(this.state.pendingStatusText || ''),
          timestampIso: ''
        });
      }
      if (this.state.pendingRequestMessages.length > 0 || normalizeMessageContent(this.state.pendingAssistantText)) {
        renderMessages.push(this.createChatMessage('assistant', this.state.pendingAssistantText || '...'));
      }
    }

    this.mainWindowRenderer.renderChatView({
      messages: renderMessages,
      hasMessages: renderMessages.length > 0,
      activeMessageEditId: this.state.activeMessageEditId,
      formatTimeLabel
    });

    this.renderComposerSendButton();
    this.renderReviewReplaceBar();
  }

  /**
   * Save one edited message and switch it back to read mode.
   * @param {string} messageId
   * @returns {void}
   */
  commitMessageEdit(messageId) {
    if (!messageId) return;
    const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
    const nextContent = editor instanceof HTMLTextAreaElement ? editor.value : '';
    this.state.detailMessages = this.state.detailMessages.map((item) => {
      if (item.id !== messageId) return item;
      return { ...item, content: nextContent };
    });
    this.state.activeMessageEditId = '';
    this.renderChatView();
  }

  /**
   * Toggle message edit mode for one message.
   * @param {string} messageId
   * @returns {void}
   */
  toggleMessageEdit(messageId) {
    if (!messageId) return;
    if (this.state.activeMessageEditId === messageId) {
      this.commitMessageEdit(messageId);
      return;
    }
    this.state.activeMessageEditId = messageId;
    this.renderChatView();
    const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
    if (editor instanceof HTMLTextAreaElement) {
      this.autoResizeTextarea(editor);
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    }
  }

  /**
   * Copy one message content into clipboard.
   * @param {string} messageId
   * @returns {Promise<void>}
   */
  async copyMessage(messageId) {
    const message = this.state.detailMessages.find((item) => item.id === messageId);
    if (!message) return;

    const text = String(message.content || '');
    const result = await window.electronAPI.copyTextToClipboard(text);
    if (!result?.success) {
      showNotification(result?.error || 'Failed to copy message.', 'error');
      return;
    }
    showNotification('Message copied.', 'info');
  }

  /**
   * Render params popover content for active tool.
   * @returns {void}
   */
  renderParamsPopover() {
    const popover = document.getElementById('paramsPopover');
    const tool = this.getSelectedTool();
    if (!popover) return;

    if (!tool) {
      popover.innerHTML = '<div class="param-label">No parameters for this action.</div>';
      return;
    }

    const params = extractParameters(tool.prompt || '');
    const currentValues = getTemplateParams(tool.id);

    popover.innerHTML = '';

    if (!params.length) {
      popover.innerHTML = '<div class="param-label">No parameters for this action.</div>';
      return;
    }

    params.forEach((param) => {
      const row = document.createElement('div');
      row.className = 'param-row';

      const label = document.createElement('span');
      label.className = 'param-label';
      label.textContent = param.name;

      const dropdownWrap = document.createElement('div');
      dropdownWrap.className = 'param-dropdown-wrap';

      const existingValue = currentValues[param.name];
      const selectedValue = (existingValue && param.options.includes(existingValue))
        ? existingValue
        : param.options[0];

      if (currentValues[param.name] !== selectedValue) {
        currentValues[param.name] = selectedValue;
        setTemplateParams(tool.id, currentValues);
      }

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'param-dropdown-pill';
      pill.dataset.paramName = param.name;
      pill.setAttribute('aria-haspopup', 'listbox');
      pill.setAttribute('aria-expanded', 'false');

      const pillText = document.createElement('span');
      pillText.className = 'param-dropdown-value';
      pillText.textContent = selectedValue;

      const arrow = document.createElement('span');
      arrow.className = 'param-dropdown-arrow';
      arrow.innerHTML = '<svg width="11" height="10" viewBox="0 0 11 10" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5.5 8C6.08255 8.00001 6.66313 7.79473 7.1103 7.38584L7.15487 7.34569L10.6475 3.97972C11.1258 3.51897 11.1162 2.7822 10.6258 2.33254C10.1333 1.88113 9.34372 1.89055 8.86346 2.35316L5.5 5.59217L2.13654 2.35316C1.65628 1.89055 0.866701 1.88113 0.374235 2.33254C-0.116195 2.7822 -0.125802 3.51897 0.35252 3.97972L3.84627 7.3446C4.29906 7.78075 4.89849 7.99999 5.5 8Z" fill="currentColor"/></svg>';

      pill.appendChild(pillText);
      pill.appendChild(arrow);

      const menu = document.createElement('div');
      menu.className = 'param-dropdown-menu';
      menu.setAttribute('role', 'listbox');

      param.options.forEach((option) => {
        const item = document.createElement('div');
        item.className = 'param-dropdown-item';
        if (option === selectedValue) {
          item.classList.add('is-selected');
        }
        item.dataset.paramName = param.name;
        item.dataset.value = option;
        item.setAttribute('role', 'option');
        item.textContent = option;
        menu.appendChild(item);
      });

      dropdownWrap.appendChild(pill);
      dropdownWrap.appendChild(menu);

      row.appendChild(label);
      row.appendChild(dropdownWrap);
      popover.appendChild(row);
    });
  }

  /**
   * Synchronize params-popover model select with active selected model.
   * @param {string} modelId
   * @returns {void}
   */
  syncParamsPopoverModelSelection(modelId) {
    const popover = document.getElementById('paramsPopover');
    if (!popover || !popover.classList.contains('is-visible')) return;

    const modelSelect = popover.querySelector(`.param-select[data-param-name="${MODEL_PARAM_NAME}"]`);
    if (!(modelSelect instanceof HTMLSelectElement)) return;

    const normalizedModelId = String(modelId || '').trim();
    if (!normalizedModelId) return;

    const hasOption = Array.from(modelSelect.options).some((option) => option.value === normalizedModelId);
    if (!hasOption) {
      const option = document.createElement('option');
      option.value = normalizedModelId;
      option.textContent = `Custom: ${normalizedModelId}`;
      modelSelect.insertBefore(option, modelSelect.firstChild);
    }

    modelSelect.value = normalizedModelId;
  }

  /**
   * Rerun initial prompt with current parameter values.
   * @returns {Promise<void>}
   */
  async rerunInitialPromptWithUpdatedParams() {
    await this.requestSessionService.rerunInitialWithParams({
      state: this.state,
      getSelectedTool: () => this.getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      buildInitialPrompt: (tool, inputText) => this.buildInitialPrompt(tool, inputText),
      toRequestMessages: (msgs) => toRequestMessages(msgs),
      reserveNextTurnPayload: () => this.reserveNextTurnPayload(),
      attachmentService: this.attachmentService,
      supportsToolAttachments: (tool) => this.attachmentService.supportsToolAttachments(tool),
      getTemplateParams,
      replaceParameters,
      getSelectedModel,
      showNotification,
      renderChatView: () => this.renderChatView(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom()
    });
  }

  /**
   * Toggle params popover visibility.
   * @returns {void}
   */
  toggleParamsPopover() {
    const button = document.getElementById('floatingActionParamsBtn') || document.getElementById('paramsBtn');
    const popover = document.getElementById('paramsPopover');
    if (!button || !popover) return;
    this.closeAttachOptionsPopover();

    const tool = this.getSelectedTool();
    const params = extractParameters(tool?.prompt || '');
    if (!params.length) {
      popover.classList.remove('is-visible');
      this.renderFloatingControls();
      return;
    }

    const visible = popover.classList.contains('is-visible');
    if (visible) {
      popover.classList.remove('is-visible');
      this.renderFloatingControls();
      return;
    }

    this.renderParamsPopover();
    popover.classList.add('is-visible');
    this.positionParamsPopover();
    this.renderFloatingControls();
  }

  /**
   * Close params popover when open.
   * @returns {void}
   */
  closeParamsPopover() {
    const popover = document.getElementById('paramsPopover');
    if (!popover) return;
    popover.classList.remove('is-visible');
    popover.querySelectorAll('.param-dropdown-menu.is-open').forEach((menu) => {
      menu.classList.remove('is-open');
    });
    popover.querySelectorAll('.param-dropdown-pill[aria-expanded="true"]').forEach((pill) => {
      pill.setAttribute('aria-expanded', 'false');
    });
    this.renderFloatingControls();
  }

  /**
   * Position params popover anchored below the action parameters header button.
   * @returns {void}
   */
  positionParamsPopover() {
    const button = document.getElementById('floatingActionParamsBtn') || document.getElementById('paramsBtn');
    const popover = document.getElementById('paramsPopover');
    if (!button || !popover || !popover.classList.contains('is-visible')) return;

    const buttonRect = button.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    const margin = 8;
    const targetTop = buttonRect.bottom + margin;
    const maxTop = window.innerHeight - popoverRect.height - margin;
    const nextTop = Math.max(margin, Math.min(targetTop, maxTop));
    const targetLeft = buttonRect.left;
    const maxLeft = window.innerWidth - popoverRect.width - margin;
    const nextLeft = Math.max(margin, Math.min(targetLeft, maxLeft));

    popover.style.left = `${Math.round(nextLeft)}px`;
    popover.style.top = `${Math.round(nextTop)}px`;
    popover.style.bottom = 'auto';
    popover.style.right = 'auto';
  }

  /**
   * Auto-resize one textarea up to its CSS max-height and toggle vertical scrolling when capped.
   * @param {HTMLTextAreaElement|null} textarea
   * @returns {void}
   */
  autoResizeTextarea(textarea) {
    if (!(textarea instanceof HTMLTextAreaElement)) return;

    const styles = window.getComputedStyle(textarea);
    const minHeight = Number.parseFloat(styles.minHeight) || 0;
    const maxHeight = Number.parseFloat(styles.maxHeight) || Number.POSITIVE_INFINITY;

    textarea.style.height = 'auto';

    const nextHeight = Math.max(minHeight, Math.min(textarea.scrollHeight, maxHeight));
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }

  /**
   * Reset active chat to new empty state for one tool.
   * @param {number} toolId
   * @returns {void}
   */
  openToolAsNewChat(toolId) {
    const targetTool = this.state.templates.find((tool) => Number(tool.id) === Number(toolId));
    if (!targetTool) return;

    if (this.state.isReviewSession || this.state.uiMode !== 'main') {
      this.uiModeController.endReviewSession();
      this.uiModeController.setUiMode('main');
    }

    this.state.selectedToolId = Number(toolId);
    this.state.selectedHistoryConversationId = null;
    this.state.isInitialActionTurnPending = true;
    this.state.detailConversationId = '';
    this.state.detailTemplateName = '';
    this.state.detailTurnIndex = 0;
    this.state.detailMessages = [];
    this.state.pendingRequestMessages = [];
    this.state.pendingAssistantText = '';
    this.state.pendingStatusText = '';
    this.state.detailAttachments = [];
    this.state.detailInitialInputSeed = '';
    this.state.detailInitialAttachmentsSeed = [];
    this.state.reviewInlineTemplate = null;
    this.state.isMainStreaming = false;
    this.state.isReviewStreaming = false;
    this.state.activeMessageEditId = '';
    this.state.chatWebSearchEnabled = Boolean(targetTool.enableWebSearch);
    this.state.chatWebFetchEnabled = Boolean(targetTool.enableWebFetch);
    this.state.chatReasoningEffort = targetTool.reasoningEffort ?? targetTool.reasoning_effort ?? 'none';
    this.closeAttachOptionsPopover();
    this.closeParamsPopover();

    if (!this.state.hasManualContextOverride) {
      this.uiModeController.setContextCollapsed(false);
      this.uiModeController.setSessionBool(SESSION_KEYS.contextCollapsed, false);
    }

    this.uiModeController.setSidebarTab('tools');
    this.renderToolsList();
    this.renderHistoryRail();
    this.renderContextPanel();
    this.renderAttachmentList();
    this.renderWebSearchToggle();
    this.renderStatusBar();
    this.renderChatView();
    this.focusDetailComposerInput();
  }

  /**
   * Open one conversation from history list.
   * @param {string} conversationId
   * @param {{notifyOnError?: boolean, focusComposer?: boolean}} [options]
   * @returns {Promise<boolean>}
   */
  async openHistoryConversation(conversationId, options = {}) {
    if (!conversationId) return false;
    const notifyOnError = options.notifyOnError !== false;
    const focusComposer = options.focusComposer !== false;

    const restored = await this.historyConversationService.restoreDetailState(conversationId);
    if (!restored.success || !restored.state) {
      if (notifyOnError) {
        showNotification('Unable to open selected chat.', 'error');
      }
      return false;
    }

    const latest = restored.state.latest;
    const templateId = Number(latest?.template_id);
    let tool = Number.isFinite(templateId) && templateId > 0
      ? this.state.templates.find((item) => Number(item.id) === templateId)
      : null;
    if (!tool && latest?.template_name) {
      tool = this.state.templates.find((item) => item.name === latest.template_name);
    }
    if (!tool && (latest?.template_name === 'Inline Action' || !latest?.template_id)) {
      tool = {
        id: null,
        name: latest?.template_name || 'Inline Action',
        prompt: '',
        allow_pre_send_input: false,
        allow_screenshot_input: false,
        enableWebSearch: false,
        enable_web_search: false,
        enableWebFetch: false,
        enable_web_fetch: false,
        reasoningEffort: null
      };
    }
    if (!tool) {
      tool = this.state.templates.find((item) => String(item.name || '').trim().toLowerCase() === 'chat') || null;
    }
    if (!tool) {
      if (notifyOnError) {
        showNotification('The original action no longer exists for this chat.', 'error');
      }
      return false;
    }

    this.state.selectedToolId = tool.id ? Number(tool.id) : null;
    this.state.reviewInlineTemplate = !tool.id ? tool : null;
    this.state.selectedHistoryConversationId = conversationId;
    this.state.isInitialActionTurnPending = false;
    this.state.detailConversationId = restored.state.detailConversationId;
    const conversationTitle = restored.state.turns?.find((t) => t.title && String(t.title).trim())?.title
      || restored.state.latest?.title
      || restored.state.latest?.template_name
      || tool?.name
      || '';
    this.state.detailTemplateName = conversationTitle;
    this.state.detailTurnIndex = restored.state.detailTurnIndex;
    this.state.detailMessages = restored.state.detailMessages;
    this.state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
    this.state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
    this.state.pendingRequestMessages = [];
    this.state.pendingAssistantText = '';
    this.state.pendingStatusText = '';
    this.state.detailAttachments = [];
    this.state.isMainStreaming = false;
    this.state.isReviewStreaming = false;
    this.state.activeMessageEditId = '';
    this.state.chatWebSearchEnabled = Boolean(tool.enableWebSearch);
    this.state.chatWebFetchEnabled = Boolean(tool.enableWebFetch);
    this.state.chatReasoningEffort = tool.reasoningEffort ?? tool.reasoning_effort ?? 'none';

    this.uiModeController.maybeAutoCollapseContextPanel();
    this.uiModeController.setSidebarTab('history');
    this.renderToolsList();
    this.renderHistoryRail();
    this.renderContextPanel();
    this.renderAttachmentList();
    this.renderWebSearchToggle();
    this.renderChatView();
    if (focusComposer) {
      this.focusDetailComposerInput();
    }
    return true;
  }

  /**
   * Focus the main composer input when available.
   * @returns {void}
   */
  focusDetailComposerInput() {
    const inputEl = document.getElementById('detailComposerInput');
    if (!(inputEl instanceof HTMLTextAreaElement)) return;
    inputEl.focus();
    const length = inputEl.value.length;
    inputEl.setSelectionRange(length, length);
  }

  /**
   * Resolve fallback tool id for one main-window redirect payload.
   * @param {{templateId?: unknown, templateName?: unknown}} payload
   * @returns {number|null}
   */
  resolveRedirectToolId(payload) {
    const templateId = toTemplateId(payload?.templateId);
    if (templateId && this.state.templates.some((tool) => Number(tool.id) === templateId)) {
      return templateId;
    }

    const templateName = String(payload?.templateName || '').trim().toLowerCase();
    if (templateName) {
      const byName = this.state.templates.find((tool) => String(tool?.name || '').trim().toLowerCase() === templateName);
      if (byName) {
        return Number(byName.id);
      }
    }

    return toTemplateId(this.state.selectedToolId) || getDefaultOrChatToolId(this.state.templates, this.state.defaultTemplateId);
  }

  /**
   * Handle main-process request to open one conversation in the main chat surface.
   * @param {{conversationId?: unknown, templateId?: unknown, templateName?: unknown}} payload
   * @returns {Promise<void>}
   */
  async handleOpenConversationInMain(payload) {
    const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';

    if (conversationId) {
      const opened = await this.openHistoryConversation(conversationId, { notifyOnError: false, focusComposer: true });
      if (opened) {
        return;
      }
    }

    const fallbackToolId = this.resolveRedirectToolId(payload);
    if (fallbackToolId) {
      this.openToolAsNewChat(fallbackToolId);
      this.focusDetailComposerInput();
    }

    showNotification('Unable to open that chat. Opened the related action instead.', 'error');
  }

  /**
   * Delete one history conversation.
   * @param {string} conversationId
   * @param {string} title
   * @returns {Promise<void>}
   */
  async handleDeleteHistoryConversation(conversationId, title) {
    if (!conversationId) return;
    const confirmResult = await window.electronAPI.showConfirmDialog({
      title: 'Delete Chat',
      message: `Delete chat "${title}"?`,
      detail: 'This removes all turns in the selected chat from history.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel'
    });
    if (!confirmResult?.confirmed) return;

    const result = await window.electronAPI.deleteInteractionConversation(conversationId);
    if (!result?.success) {
      showNotification(result?.error || 'Failed to delete chat.', 'error');
      return;
    }

    const deletedActiveConversation = this.state.selectedHistoryConversationId === conversationId
      || this.state.detailConversationId === conversationId;
    if (this.state.selectedHistoryConversationId === conversationId) {
      this.state.selectedHistoryConversationId = null;
    }

    if (deletedActiveConversation) {
      const fallbackToolId = toTemplateId(this.state.selectedToolId) || getDefaultOrChatToolId(this.state.templates, this.state.defaultTemplateId);
      if (fallbackToolId) {
        this.openToolAsNewChat(fallbackToolId);
      }
    }

    await this.refreshHistoryList(this.state.activeHistoryQuery);
    showNotification('Chat deleted.', 'info');
  }

  /**
   * Delete one tool/action from the sidebar.
   * @param {number} toolId
   * @returns {Promise<void>}
   */
  async handleDeleteTool(toolId) {
    const numericToolId = Number(toolId);
    if (!Number.isInteger(numericToolId) || numericToolId <= 0) return;

    const tool = this.state.templates.find((item) => Number(item.id) === numericToolId);
    if (!tool) return;

    if (isChatTool(tool)) {
      showNotification('The Chat action is built-in and cannot be deleted.', 'warning');
      return;
    }

    const confirmResult = await window.electronAPI.showConfirmDialog({
      title: 'Delete Action',
      message: `Delete action "${String(tool.name || 'Untitled Action')}"?`,
      detail: 'This action will be permanently removed from your library.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel'
    });
    if (!confirmResult?.confirmed) return;

    if (Number(this.state.defaultTemplateId) === numericToolId) {
      const clearDefaultResult = await window.electronAPI.setDefaultTemplateId('');
      if (!clearDefaultResult?.success) {
        showNotification(clearDefaultResult?.error || 'Failed to clear default action before deletion.', 'error');
        return;
      }
      this.state.defaultTemplateId = null;
    }

    const deleted = await window.electronAPI.deleteTemplate(numericToolId);
    if (!deleted) {
      showNotification('Failed to delete action.', 'error');
      return;
    }

    await this.refreshTemplates();
    await this.refreshHistoryList(this.state.activeHistoryQuery);

    if (!this.state.templates.length) {
      this.state.selectedToolId = null;
      this.state.detailConversationId = '';
      this.state.detailTurnIndex = 0;
      this.state.detailMessages = [];
      this.state.detailAttachments = [];
      this.state.detailInitialInputSeed = '';
      this.state.detailInitialAttachmentsSeed = [];
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this.state.pendingStatusText = '';
      this.renderAttachmentList();
      this.renderWebSearchToggle();
      this.renderChatView();
    }

    showNotification('Action deleted.', 'info');
  }

  /**
   * Refresh templates and default pin status.
   * @returns {Promise<void>}
   */
  async refreshTemplates() {
    const rawTemplates = await window.electronAPI.getTemplates();
    this.state.templates = (Array.isArray(rawTemplates) ? rawTemplates : []).map((t) => normalizeTemplate(t));
    const rawDefault = await window.electronAPI.getDefaultTemplateId();
    this.state.defaultTemplateId = rawDefault ? Number(rawDefault) : null;

    const currentStillExists = this.state.selectedToolId && this.state.templates.some((tool) => Number(tool.id) === Number(this.state.selectedToolId));
    if (!currentStillExists) {
      this.state.selectedToolId = getDefaultOrChatToolId(this.state.templates, this.state.defaultTemplateId);
    }

    if (!currentStillExists && this.state.selectedToolId) {
      this.openToolAsNewChat(this.state.selectedToolId);
    } else {
      this.renderToolsList();
      this.renderContextPanel();
    }
    this.renderStatusBar();
  }

  /**
   * Toggle default template pin state.
   * @param {number} toolId
   * @returns {Promise<void>}
   */
  async toggleDefaultTemplate(toolId) {
    const nextId = Number(this.state.defaultTemplateId) === Number(toolId) ? '' : String(toolId);
    const result = await window.electronAPI.setDefaultTemplateId(nextId);
    if (!result?.success) {
      showNotification(result?.error || 'Failed to update default action.', 'error');
      return;
    }
    this.state.defaultTemplateId = result.id ? Number(result.id) : null;
    this.renderToolsList();
  }

  /**
   * Refresh history list from recent or search source.
   * @param {string} query
   * @returns {Promise<void>}
   */
  async refreshHistoryList(query = '') {
    this.state.activeHistoryQuery = query;
    const normalized = String(query || '').trim();
    const limit = this.state.historyPageLimit || 50;

    this.state.historyPageOffset = 0;
    this.state.historyHasMore = true;

    try {
      this.state.historyConversationsTotalCount = await window.electronAPI.getConversationsCount();
    } catch (error) {
      console.warn('[History] Failed to load conversation count:', error);
      this.state.historyConversationsTotalCount = 0;
    }

    if (normalized) {
      try {
        const result = await window.electronAPI.searchInteractions({ query: normalized, limit, offset: 0 });
        const interactions = Array.isArray(result?.interactions) ? result.interactions : [];
        this.state.historyConversations = this.historyConversationService.buildConversations(interactions);
        if (this.state.historyConversations.length < limit) {
          this.state.historyHasMore = false;
        }
      } catch (error) {
        console.warn('[History] Search failed:', error);
        this.state.historyConversations = [];
        this.state.historyHasMore = false;
      }
    } else {
      try {
        const metadata = await window.electronAPI.getConversationsMetadata(limit, 0);
        this.state.historyConversations = metadata.map((m) => ({
          id: m.id,
          turns: [],
          latest: {
            title: m.title,
            template_name: m.template_name,
            model: m.model,
            created_at: m.latest_time,
            updated_at: m.latest_time
          },
          latestTime: new Date(m.latest_time).getTime()
        }));
        if (metadata.length < limit) {
          this.state.historyHasMore = false;
        }
      } catch (error) {
        console.warn('[History] Failed to load history metadata:', error);
        this.state.historyConversations = [];
        this.state.historyHasMore = false;
      }
    }

    this.renderHistoryRail();
    this.renderStatusBar();
  }

  /**
   * Load the next page of conversations when scrolling to the bottom.
   * @returns {Promise<void>}
   */
  async loadMoreHistory() {
    if (this.state.historyLoading || !this.state.historyHasMore) return;

    this.state.historyLoading = true;
    const limit = this.state.historyPageLimit || 50;
    const nextOffset = this.state.historyPageOffset + limit;
    const query = String(this.state.activeHistoryQuery || '').trim();

    try {
      let newConversations = [];
      if (query) {
        const result = await window.electronAPI.searchInteractions({ query, limit, offset: nextOffset });
        const interactions = Array.isArray(result?.interactions) ? result.interactions : [];
        if (interactions.length === 0) {
          this.state.historyHasMore = false;
        } else {
          newConversations = this.historyConversationService.buildConversations(interactions);
          if (newConversations.length < limit) {
            this.state.historyHasMore = false;
          }
        }
      } else {
        const metadata = await window.electronAPI.getConversationsMetadata(limit, nextOffset);
        if (metadata.length === 0) {
          this.state.historyHasMore = false;
        } else {
          newConversations = metadata.map((m) => ({
            id: m.id,
            turns: [],
            latest: {
              title: m.title,
              template_name: m.template_name,
              model: m.model,
              created_at: m.latest_time,
              updated_at: m.latest_time
            },
            latestTime: new Date(m.latest_time).getTime()
          }));
          if (metadata.length < limit) {
            this.state.historyHasMore = false;
          }
        }
      }

      if (newConversations.length > 0) {
        const existingIds = new Set(this.state.historyConversations.map((c) => c.id));
        const filtered = newConversations.filter((c) => !existingIds.has(c.id));
        
        this.state.historyConversations = [...this.state.historyConversations, ...filtered];
        this.state.historyPageOffset = nextOffset;
        
        this.renderHistoryRail();
      }
    } catch (error) {
      console.warn('[History] Failed to load more history:', error?.message || error);
    } finally {
      this.state.historyLoading = false;
    }
  }

  /**
   * Handle one interaction-created event in main renderer history state.
   * @param {object} interaction
   * @returns {Promise<void>}
   */
  async handleInteractionCreated(interaction) {
    if (String(this.state.activeHistoryQuery || '').trim()) {
      await this.refreshHistoryList(this.state.activeHistoryQuery);
      return;
    }

    if (!this.upsertHistoryInteraction(interaction)) return;
    if (interaction?.conversation_id && this.state.detailConversationId === interaction.conversation_id && (interaction.title || interaction.template_name)) {
      this.state.detailTemplateName = interaction.title || interaction.template_name;
      this.renderContextPanel();
    }
    try {
      this.state.historyConversationsTotalCount = await window.electronAPI.getConversationsCount();
    } catch (error) {
      console.warn('[History] Failed to update count after creation:', error);
    }
    this.renderHistoryRail();
    this.renderStatusBar();
  }

  /**
   * Handle one interaction-updated event in main renderer history state.
   * @param {object} interaction
   * @returns {Promise<void>}
   */
  async handleInteractionUpdated(interaction) {
    if (String(this.state.activeHistoryQuery || '').trim()) {
      await this.refreshHistoryList(this.state.activeHistoryQuery);
      return;
    }

    if (!this.upsertHistoryInteraction(interaction)) return;
    if (interaction?.conversation_id && this.state.detailConversationId === interaction.conversation_id && (interaction.title || interaction.template_name)) {
      this.state.detailTemplateName = interaction.title || interaction.template_name;
      this.renderContextPanel();
    }
    try {
      this.state.historyConversationsTotalCount = await window.electronAPI.getConversationsCount();
    } catch (error) {
      console.warn('[History] Failed to update count after update:', error);
    }
    this.renderHistoryRail();
    this.renderStatusBar();
  }

  /**
   * Refresh connect status indicator text.
   * @returns {Promise<void>}
   */
  async refreshConnectStatus() {
    const statusPill = document.getElementById('connectStatusPill');
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    if (!statusPill || !statusDot || !statusText) return;
    try {
      const status = await window.electronAPI.getOpenRouterAuthStatus();
      const isConnected = status?.hasKey || false;
      statusDot.style.background = isConnected ? 'var(--green)' : 'var(--red)';
      statusText.textContent = isConnected ? 'Connected' : 'Not Connected';
      statusPill.style.background = isConnected ? 'var(--green-soft)' : 'var(--red-soft)';
      statusPill.style.color = isConnected ? 'var(--green)' : 'var(--red)';
    } catch {
      statusDot.style.background = 'var(--red)';
      statusText.textContent = 'Not Connected';
      statusPill.style.background = 'var(--red-soft)';
      statusPill.style.color = 'var(--red)';
    }
  }

  /**
   * Refresh sync status indicator text and colors.
   * @param {object} [status] - Optional pre-fetched or event-emitted status object.
   * @returns {Promise<void>}
   */
  async refreshSyncStatusPill(status = null) {
    const statusPill = document.getElementById('syncStatusPill');
    const statusDot = document.getElementById('syncStatusDot');
    const statusText = document.getElementById('syncStatusText');
    if (!statusPill || !statusDot || !statusText) return;

    try {
      if (!status) {
        status = await window.electronAPI.getSyncStatus();
      }

      statusDot.classList.remove('pulsing');

      if (!status?.configured || !status?.syncEnabled) {
        statusDot.style.background = 'var(--grey)';
        statusText.textContent = 'Sync Off';
        statusPill.style.background = 'var(--grey-soft)';
        statusPill.style.color = 'var(--grey)';
        statusPill.title = 'Google Drive sync is not configured or disabled. Click to open settings.';
      } else if (status?.syncing) {
        statusDot.style.background = 'var(--yellow)';
        statusDot.classList.add('pulsing');
        statusText.textContent = 'Syncing...';
        statusPill.style.background = 'var(--yellow-soft)';
        statusPill.style.color = 'var(--yellow)';
        statusPill.title = 'Syncing actions and history with Google Drive...';
      } else if (status?.lastError) {
        statusDot.style.background = 'var(--red)';
        statusText.textContent = 'Sync Error';
        statusPill.style.background = 'var(--red-soft)';
        statusPill.style.color = 'var(--red)';
        statusPill.title = `Sync error: ${status.lastError}. Click to open settings.`;
      } else if (status?.connected) {
        statusDot.style.background = 'var(--green)';
        statusText.textContent = 'Synced';
        statusPill.style.background = 'var(--green-soft)';
        statusPill.style.color = 'var(--green)';
        statusPill.title = status.lastSyncAt
          ? `Synced. Last sync: ${new Date(status.lastSyncAt).toLocaleString()}.`
          : 'Synced. Ready to sync.';
      } else {
        statusDot.style.background = 'var(--grey)';
        statusText.textContent = 'Sync Off';
        statusPill.style.background = 'var(--grey-soft)';
        statusPill.style.color = 'var(--grey)';
        statusPill.title = 'Google Drive is not connected. Click to open settings.';
      }
    } catch (error) {
      statusDot.style.background = 'var(--red)';
      statusDot.classList.remove('pulsing');
      statusText.textContent = 'Sync Error';
      statusPill.style.background = 'var(--red-soft)';
      statusPill.style.color = 'var(--red)';
      statusPill.title = error?.message || 'Failed to load sync status.';
    }
  }

  /**
   * Refresh licensing status toolbar pill indicator.
   * @returns {Promise<void>}
   */
  async refreshLicenseStatusPill() {
    const statusPill = document.getElementById('licenseStatusPill');
    const statusDot = document.getElementById('licenseStatusDot');
    const statusText = document.getElementById('licenseStatusText');
    if (!statusPill || !statusDot || !statusText) return;

    try {
      const status = await window.electronAPI.getLicensingStatus();
      const isLicensed = Boolean(status?.isLicensed);
      const isMatch = Boolean(status?.isMajorVersionMatch);
      const trial = status?.trialStatus || {};

      if (isLicensed) {
        statusDot.style.background = 'var(--green)';
        statusText.textContent = 'Licensed';
        statusPill.style.background = 'var(--green-soft)';
        statusPill.style.color = 'var(--green)';
        statusPill.title = 'Active License. Click to open License & Trial settings.';
      } else {
        if (status?.licenseStatus === 'subscription_expired') {
          statusDot.style.background = 'var(--red)';
          statusText.textContent = 'Expired';
          statusPill.style.background = 'var(--red-soft)';
          statusPill.style.color = 'var(--red)';
          statusPill.title = 'Subscription Expired. Click to renew subscription or enter key.';
        } else if (trial.isTrial) {
          statusDot.style.background = 'var(--accent)';
          statusText.textContent = `Trial: ${trial.daysRemaining}d`;
          statusPill.style.background = 'var(--accent-soft)';
          statusPill.style.color = 'var(--accent)';
          statusPill.title = `Free Trial Active: ${trial.daysRemaining} days remaining. Click to enter key.`;
        } else {
          statusDot.style.background = 'var(--red)';
          statusText.textContent = 'Trial Expired';
          statusPill.style.background = 'var(--red-soft)';
          statusPill.style.color = 'var(--red)';
          statusPill.title = 'Free Trial Expired. Click to activate key or purchase license.';
        }
      }
    } catch {
      statusDot.style.background = 'var(--grey)';
      statusText.textContent = 'License';
      statusPill.style.background = 'var(--grey-soft)';
      statusPill.style.color = 'var(--grey)';
    }
  }

  /**
   * Normalize one hotkey into display-ready label text.
   * @param {string} hotkey
   * @returns {string}
   */
  formatHotkeyLabel(hotkey) {
    const value = String(hotkey || '').trim();
    if (!value) return '';
    return formatHotkeyForDisplay(value).trim();
  }

  /**
   * Render one empty-state hotkey hint.
   * @param {string} formattedHotkey
   * @returns {void}
   */
  renderEmptyStateHotkeyHint(formattedHotkey) {
    const hintEl = document.getElementById('emptyStateHotkeyHint');
    if (!hintEl) return;

    const hotkey = String(formattedHotkey || '').trim();
    hintEl.innerHTML = '';

    if (!hotkey) {
      hintEl.textContent = 'your shortcut';
      return;
    }

    const parts = hotkey.split('+').map((part) => part.trim()).filter(Boolean);
    if (!parts.length) {
      hintEl.textContent = hotkey;
      return;
    }

    parts.forEach((part, index) => {
      if (index > 0) hintEl.appendChild(document.createTextNode('+'));
      const keyEl = document.createElement('kbd');
      keyEl.textContent = part;
      hintEl.appendChild(keyEl);
    });
  }

  /**
   * Refresh global hotkey badge text.
   * @param {string} [hotkeyOverride]
   * @returns {Promise<void>}
   */
  async refreshHotkeyChip(hotkeyOverride = '') {
    const chip = document.getElementById('hotkeyChip') || document.getElementById('hotkey_chip');
    const override = String(hotkeyOverride || '').trim();
    if (!chip) {
      this.renderEmptyStateHotkeyHint(this.formatHotkeyLabel(override));
      return;
    }

    try {
      const hotkey = override || await window.electronAPI.getHotkey();
      const formattedHotkey = this.formatHotkeyLabel(hotkey);
      const textEl = document.getElementById('hotkeyChipText');
      if (textEl) {
        textEl.textContent = formattedHotkey;
      } else {
        chip.textContent = formattedHotkey;
      }
      chip.hidden = !formattedHotkey;
      this.renderEmptyStateHotkeyHint(formattedHotkey);
    } catch {
      chip.hidden = true;
      this.renderEmptyStateHotkeyHint('');
    }
  }

  /**
   * Resolve current app theme from document state.
   * @returns {'light'|'dark'}
   */
  getCurrentAppTheme() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  /**
   * Render main-header theme toggle button state.
   * @returns {void}
   */
  renderThemeToggle() {
    this.mainWindowRenderer.renderThemeToggle({
      isDark: this.getCurrentAppTheme() === 'dark'
    });
  }

  /**
   * Toggle persisted app theme from main-header control.
   * @returns {Promise<void>}
   */
  async toggleHeaderTheme() {
    const nextTheme = this.getCurrentAppTheme() === 'dark' ? 'light' : 'dark';
    try {
      const result = await window.electronAPI.setAppTheme(nextTheme);
      if (!result?.success) {
        showNotification(result?.error || 'Failed to update app theme.', 'error');
        this.renderThemeToggle();
        return;
      }
      applyThemeToDocument(result.theme || nextTheme);
      this.renderThemeToggle();
    } catch (error) {
      showNotification(error?.message || 'Failed to update app theme.', 'error');
      this.renderThemeToggle();
    }
  }

  /**
   * Finalize one streamed assistant turn into transcript state.
   * @param {string} responseText
   * @returns {void}
   */
  finalizeStreamedTurn(responseText) {
    const timestampIso = new Date().toISOString();
    const nextMessages = [...this.state.detailMessages];

    if (this.state.pendingRequestMessages.length > 0) {
      if (nextMessages.length === 0) {
        this.state.pendingRequestMessages.forEach((item) => {
          nextMessages.push(this.createChatMessage(item.role, item.content, timestampIso));
        });
      } else {
        const lastPending = this.state.pendingRequestMessages[this.state.pendingRequestMessages.length - 1];
        const lastExisting = nextMessages[nextMessages.length - 1];
        if (
          !lastExisting
          || lastExisting.role !== lastPending.role
          || lastExisting.content !== lastPending.content
        ) {
          nextMessages.push(this.createChatMessage(lastPending.role, lastPending.content, timestampIso));
        }
      }
    }

    nextMessages.push(this.createChatMessage('assistant', responseText || '', timestampIso));
    this.state.detailMessages = nextMessages;
  }

  /**
   * Cancel active stream from composer stop button.
   * @returns {Promise<void>}
   */
  async cancelActiveStreamFromComposer() {
    if (!this.isAnyStreaming()) return;
    try {
      await window.electronAPI.cancelResponseStreaming();
    } catch (error) {
      showNotification(error?.message || 'Failed to stop streaming.', 'error');
    }
  }

  /**
   * Send one message for main-mode chat.
   * @returns {Promise<void>}
   */
  async sendMainDetailMessage() {
    const inputElement = document.getElementById('detailComposerInput');
    await this.requestSessionService.sendMainMessage({
      state: this.state,
      getSelectedTool: () => this.getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      buildInitialPrompt: (tool, inputText) => this.buildInitialPrompt(tool, inputText),
      toRequestMessages: (msgs) => toRequestMessages(msgs),
      createConversationId: () => createConversationId(window),
      attachmentService: this.attachmentService,
      historyConversationService: this.historyConversationService,
      getSelectedModel,
      showNotification,
      renderChatView: () => this.renderChatView(),
      autoResizeComposerInput: (textarea) => this.autoResizeTextarea(textarea),
      closeParamsPopover: () => this.closeParamsPopover(),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom(),
      inputElement
    });
  }

  /**
   * Send one deferred initial review prompt.
   * @returns {Promise<void>}
   */
  async sendReviewInitialMessage() {
    const inputElement = document.getElementById('detailComposerInput');
    await this.requestSessionService.sendReviewInitialMessage({
      state: this.state,
      getSelectedTool: () => this.getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      buildReviewComposedInputText: (typedText) => this.buildReviewComposedInputText(typedText),
      canSendInitialReviewPrompt: (tool, composedInputText) => this.canSendInitialReviewPrompt(tool, composedInputText),
      buildInitialPrompt: (tool, inputText) => this.buildInitialPrompt(tool, inputText),
      reserveNextTurnPayload: () => this.reserveNextTurnPayload(),
      attachmentService: this.attachmentService,
      getSelectedModel,
      showNotification,
      renderChatView: () => this.renderChatView(),
      autoResizeComposerInput: (textarea) => this.autoResizeTextarea(textarea),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom(),
      inputElement
    });
  }

  /**
   * Send one follow-up message during review session.
   * @returns {Promise<void>}
   */
  async sendReviewFollowupMessage() {
    const inputElement = document.getElementById('detailComposerInput');
    await this.requestSessionService.sendReviewFollowupMessage({
      state: this.state,
      getSelectedTool: () => this.getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      toRequestMessages: (msgs) => toRequestMessages(msgs),
      reserveNextTurnPayload: () => this.reserveNextTurnPayload(),
      attachmentService: this.attachmentService,
      historyConversationService: this.historyConversationService,
      getSelectedModel,
      showNotification,
      renderChatView: () => this.renderChatView(),
      autoResizeComposerInput: (textarea) => this.autoResizeTextarea(textarea),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom(),
      inputElement
    });
  }

  /**
   * Send one message from the shared composer.
   * @returns {Promise<void>}
   */
  async sendDetailMessage() {
    if (this.isAnyStreaming()) {
      await this.cancelActiveStreamFromComposer();
      return;
    }

    if (!this.state.isReviewSession) {
      await this.sendMainDetailMessage();
      return;
    }

    if (this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) {
      await this.sendReviewInitialMessage();
      return;
    }

    await this.sendReviewFollowupMessage();
  }

  /**
   * Handle main-target stream update event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  handleMainStreamUpdate(payload) {
    this.streamSessionService.handleUpdate({
      state: this.state,
      target: 'main',
      payload,
      renderChatView: () => this.renderChatView(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom()
    });
  }

  /**
   * Handle main-target stream completion event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  handleMainStreamComplete(payload) {
    void this.streamSessionService.handleComplete({
      state: this.state,
      target: 'main',
      payload,
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      finalizeStreamedTurn: (text) => this.finalizeStreamedTurn(text),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      renderAttachmentList: () => this.renderAttachmentList(),
      renderWebSearchToggle: () => this.renderWebSearchToggle(),
      renderChatView: () => this.renderChatView(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom(),
      refreshHistoryList: (query) => this.refreshHistoryList(query)
    });
  }

  /**
   * Resolve tool id from one review-mode payload.
   * @param {{templateId?: unknown, templateName?: unknown}} payload
   * @returns {number|null}
   */
  resolveReviewToolId(payload) {
    const executionMode = String(payload?.executionMode || '').trim().toLowerCase();
    if (executionMode === 'inline') {
      return null;
    }

    const directTemplateId = toTemplateId(payload?.templateId);
    if (directTemplateId && this.state.templates.some((tool) => Number(tool.id) === directTemplateId)) {
      return directTemplateId;
    }

    const templateName = String(payload?.templateName || '').trim().toLowerCase();
    if (templateName) {
      const byName = this.state.templates.find((tool) => String(tool?.name || '').trim().toLowerCase() === templateName);
      if (byName) return Number(byName.id);
    }

    return toTemplateId(this.state.selectedToolId) || getDefaultOrChatToolId(this.state.templates, this.state.defaultTemplateId);
  }

  /**
   * Hydrate one resumed review conversation from persisted history.
   * @param {string} conversationId
   * @returns {Promise<void>}
   */
  async hydrateReviewResumedConversation(conversationId) {
    this.state.reviewResumeHydrationFailed = false;
    const restored = await this.historyConversationService.restoreDetailState(conversationId);
    if (!restored.success || !restored.state) {
      this.state.reviewResumeHydrationFailed = true;
      this.state.isInitialActionTurnPending = false;
      this.state.detailInitialInputSeed = null;
      this.state.detailInitialAttachmentsSeed = null;
      this.state.detailMessages = [this.createChatMessage('assistant', 'Unable to restore this conversation. Select a different chat from history.')];
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this.state.pendingStatusText = '';
      return;
    }

    const templateId = toTemplateId(restored.state.latest?.template_id);
    let matchedTool = templateId ? this.state.templates.find((tool) => Number(tool.id) === templateId) : null;
    if (!matchedTool && restored.state.latest?.template_name) {
      matchedTool = this.state.templates.find((tool) => tool.name === restored.state.latest.template_name);
    }
    if (!matchedTool && (restored.state.latest?.template_name === 'Inline Action' || !restored.state.latest?.template_id)) {
      matchedTool = {
        id: null,
        name: restored.state.latest?.template_name || 'Inline Action',
        prompt: '',
        allow_pre_send_input: false,
        allow_screenshot_input: false,
        enableWebSearch: false,
        enable_web_search: false,
        enableWebFetch: false,
        enable_web_fetch: false,
        reasoningEffort: null
      };
    }
    if (!matchedTool) {
      matchedTool = this.state.templates.find((tool) => String(tool.name || '').trim().toLowerCase() === 'chat') || null;
    }
    if (matchedTool) {
      this.state.selectedToolId = matchedTool.id ? Number(matchedTool.id) : null;
      this.state.reviewInlineTemplate = !matchedTool.id ? matchedTool : null;
    }

    this.state.detailConversationId = restored.state.detailConversationId;
    this.state.detailTurnIndex = restored.state.detailTurnIndex;
    this.state.detailMessages = restored.state.detailMessages;
    this.state.isInitialActionTurnPending = false;
    this.state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
    this.state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
    this.state.pendingRequestMessages = [];
    this.state.pendingAssistantText = '';
    this.state.pendingStatusText = '';
    this.state.reviewHasStartedInitialRequest = true;
  }

  /**
   * Enter embedded review session mode from workflow payload.
   * @param {object} payload
   * @returns {Promise<void>}
   */
  async handleEnterReviewMode(payload) {
    if (!this.state.templates.length) {
      await this.refreshTemplates();
    }

    const preserveInFlightReviewRequest = Boolean(
      this.isAnyStreaming()
      && this.state.pendingRequestMessages.length > 0
      && !payload?.deferInitialLlmStart
      && !payload?.resumeConversation
    );
    const forceNewConversation = Boolean(payload?.forceNewConversation);
    const reuseCurrentChat = Boolean(payload?.reuseCurrentChat) && !forceNewConversation;
    this.uiModeController.beginReviewSession(payload);
    this.state.reviewInlineTemplate = this.normalizeInlineReviewTemplate(payload?.inlineTemplate);
    this.state.detailInitialInputSeed = normalizeMessageContent(this.state.reviewCapturedText);

    const toolId = this.resolveReviewToolId(payload);
    if (toolId && !this.state.reviewInlineTemplate) {
      this.state.selectedToolId = toolId;
    }
    if (forceNewConversation) {
      this.state.selectedHistoryConversationId = null;
      this.state.isInitialActionTurnPending = true;
      this.state.detailConversationId = '';
      this.state.detailTurnIndex = 0;
      this.state.detailMessages = [];
    } else if (!reuseCurrentChat) {
      this.state.selectedHistoryConversationId = null;
      this.state.isInitialActionTurnPending = Boolean(payload?.deferInitialLlmStart);
      this.state.detailConversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
      this.state.detailTurnIndex = Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0 ? payload.turnIndex : 0;
    } else {
      const payloadConversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
      if (payloadConversationId) {
        this.state.detailConversationId = payloadConversationId;
      }
      if (Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0) {
        this.state.detailTurnIndex = payload.turnIndex;
      }
      this.state.isInitialActionTurnPending = false;
    }
    if (payload?.templateName) {
      this.state.detailTemplateName = String(payload.templateName);
      this.renderContextPanel();
    }
    this.state.detailAttachments = (Array.isArray(payload?.initialSelectedAttachments) ? payload.initialSelectedAttachments : [])
      .map((item) => this.attachmentService.normalizeIncoming(item))
      .filter((item) => !!item);
    if (forceNewConversation || !reuseCurrentChat) {
      this.state.detailInitialAttachmentsSeed = this.attachmentService.cloneEntries(this.state.detailAttachments);
    }
    if (!preserveInFlightReviewRequest) {
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this.state.pendingStatusText = '';
      this.state.isMainStreaming = false;
      this.state.isReviewStreaming = false;
    }
    this.state.activeMessageEditId = '';
    this.closeAttachOptionsPopover();
    this.closeParamsPopover();

    const tool = this.getSelectedTool();
    this.state.chatWebSearchEnabled = Boolean(tool?.enableWebSearch ?? tool?.enable_web_search);
    this.state.chatWebFetchEnabled = Boolean(tool?.enableWebFetch ?? tool?.enable_web_fetch);
    this.state.chatReasoningEffort = tool?.reasoningEffort ?? tool?.reasoning_effort ?? 'none';

    if (!this.state.hasManualContextOverride) {
      this.uiModeController.setContextCollapsed(true);
      this.uiModeController.setSessionBool(SESSION_KEYS.contextCollapsed, true);
    }

    this.uiModeController.setUiMode('review-compact');
    const inputEl = document.getElementById('detailComposerInput');
    if (inputEl instanceof HTMLTextAreaElement) {
      inputEl.value = '';
      this.autoResizeTextarea(inputEl);
    }

    if (this.state.reviewResumeConversationMode && this.state.detailConversationId) {
      await this.hydrateReviewResumedConversation(this.state.detailConversationId);
    } else {
      if (forceNewConversation || !reuseCurrentChat) {
        this.state.detailMessages = [];
      }
      const initialResponseText = normalizeMessageContent(payload?.initialResponseText);
      if (initialResponseText) {
        this.state.detailMessages.push(this.createChatMessage('assistant', initialResponseText));
        this.state.reviewHasStartedInitialRequest = true;
        this.state.isInitialActionTurnPending = false;
      } else if (!this.state.reviewDeferInitialLlmStart) {
        this.state.isReviewStreaming = true;
        this.state.isInitialActionTurnPending = false;
      }
    }

    this.renderToolsList();
    this.renderHistoryRail();
    this.renderContextPanel();
    this.renderAttachmentList();
    this.renderWebSearchToggle();
    this.renderChatView();
    this.scrollMainChatToBottom();

    if (inputEl instanceof HTMLTextAreaElement && this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) {
      if (this.state.reviewCapturedText) {
        inputEl.value = this.state.reviewCapturedText;
        this.autoResizeTextarea(inputEl);
      }
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    }
  }

  /**
   * Exit embedded review session mode.
   * @param {{reason?: string, clearChat?: boolean}} payload
   * @returns {void}
   */
  handleExitReviewMode(payload) {
    this.uiModeController.endReviewSession();

    const clearChat = Boolean(payload?.clearChat);
    if (clearChat) {
      this.state.detailConversationId = '';
      this.state.detailTurnIndex = 0;
      this.state.detailMessages = [];
      this.state.detailAttachments = [];
      this.state.detailInitialAttachmentsSeed = [];
    }

    this.uiModeController.setUiMode('main');
    this.renderAttachmentList();
    this.renderWebSearchToggle();
    this.renderChatView();
  }

  /**
   * Toggle compact/expanded review layout.
   * @returns {Promise<void>}
   */
  async toggleReviewLayoutMode() {
    if (!this.state.isReviewSession) return;
    const nextMode = this.state.uiMode === 'review-compact' ? 'review-expanded' : 'review-compact';
    this.uiModeController.setUiMode(nextMode);

    const layout = nextMode === 'review-compact' ? 'compact' : 'expanded';
    await window.electronAPI.setReviewWindowLayout(layout);
  }

  /**
   * Handle review-target stream update event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  handleReviewStreamUpdate(payload) {
    this.streamSessionService.handleUpdate({
      state: this.state,
      target: 'review',
      payload,
      renderChatView: () => this.renderChatView(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom()
    });
  }

  /**
   * Handle review-target stream completion event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  handleReviewStreamComplete(payload) {
    void this.streamSessionService.handleComplete({
      state: this.state,
      target: 'review',
      payload,
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      finalizeStreamedTurn: (text) => this.finalizeStreamedTurn(text),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      renderAttachmentList: () => this.renderAttachmentList(),
      renderWebSearchToggle: () => this.renderWebSearchToggle(),
      renderChatView: () => this.renderChatView(),
      scrollMainChatToBottom: () => this.scrollMainChatToBottom()
    });
  }

  /**
   * Build prompt text for background workflow execution.
   * @param {object} template
   * @param {string} capturedText
   * @returns {string}
   */
  buildPromptText(template, capturedText) {
    let promptText = replaceInputPlaceholder(template.prompt, capturedText);
    promptText = replaceParameters(promptText, getTemplateParams(template.id));
    return promptText;
  }

  /**
   * Process one background template-run event.
   * @param {object} data
   * @returns {Promise<void>}
   */
  async handleProcessTemplateBackground(data) {
    const template = data?.template;
    const capturedText = data?.capturedText || '';
    const initialAttachments = Array.isArray(data?.initialAttachments) ? data.initialAttachments : [];
    const inlineTemplate = this.normalizeInlineReviewTemplate(data?.inlineTemplate);
    const isInlineExecution = String(data?.executionMode || '').trim().toLowerCase() === 'inline';
    const forceNewConversation = Boolean(data?.forceNewConversation);
    if (!template) return;

    const model = getSelectedModel();
    if (!model) {
      showNotification('Please select a model before sending a request.', 'error');
      return;
    }

    this.state.reviewInlineTemplate = inlineTemplate || (isInlineExecution ? this.normalizeInlineReviewTemplate(template) : null);
    this.state.selectedToolId = toTemplateId(template.id) || this.state.selectedToolId;
    this.state.chatReasoningEffort = template?.reasoningEffort ?? template?.reasoning_effort ?? 'none';
    this.state.chatWebSearchEnabled = Boolean(template?.enableWebSearch ?? template?.enable_web_search);
    this.state.chatWebFetchEnabled = Boolean(template?.enableWebFetch ?? template?.enable_web_fetch);
    this.state.isInitialActionTurnPending = false;
    if (forceNewConversation) {
      this.state.selectedHistoryConversationId = null;
      this.state.detailConversationId = '';
      this.state.detailTurnIndex = 0;
      this.state.detailMessages = [];
    }
    this.state.pendingRequestMessages = [{ role: 'user', content: this.buildPromptText(template, capturedText) }];
    this.state.detailInitialInputSeed = normalizeMessageContent(capturedText);
    this.state.pendingAssistantText = '';
    this.state.pendingStatusText = '';
    this.state.isReviewStreaming = true;
    this.state.isMainStreaming = false;
    this.state.reviewHasStartedInitialRequest = true;
    this.state.reviewInitialPromptText = this.state.pendingRequestMessages[0].content;
    this.state.detailAttachments = initialAttachments
      .map((item) => this.attachmentService.normalizeIncoming(item))
      .filter((item) => !!item);
    this.state.detailInitialAttachmentsSeed = this.attachmentService.cloneEntries(this.state.detailAttachments);
    this.renderAttachmentList();
    this.renderChatView();
    this.scrollMainChatToBottom();

    const settings = await window.electronAPI.getLlmSettings();
    let requestAttachments = [];
    try {
      requestAttachments = await this.attachmentService.buildRequestParts(this.state.detailAttachments);
    } catch (error) {
      this.state.isReviewStreaming = false;
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this.state.pendingStatusText = '';
      this.renderChatView();
      showNotification(error?.message || 'Failed to prepare attachments for background request.', 'error');
      return;
    }
    const nextTurn = this.reserveNextTurnPayload();
    try {
      await window.electronAPI.requestLlmResponse({
        templateId: template.id,
        templateName: template.name,
        promptText: this.state.pendingRequestMessages[0].content,
        messages: [...this.state.pendingRequestMessages],
        inputText: capturedText,
        model,
        conversationId: nextTurn.conversationId,
        turnIndex: nextTurn.turnIndex,
        attachments: requestAttachments,
        enableWebSearch: Boolean(template?.enableWebSearch ?? template?.enable_web_search),
        enableWebFetch: Boolean(template?.enableWebFetch ?? template?.enable_web_fetch),
        reasoningEffort: template?.reasoningEffort ?? template?.reasoning_effort ?? null,
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens,
        streamTarget: 'review'
      });
    } catch (error) {
      this.state.isReviewStreaming = false;
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this.state.pendingStatusText = '';
      this.renderChatView();
      showNotification(error?.message || 'Failed to send background review request.', 'error');
    }
  }

  /**
   * Setup composer button and input listeners.
   * @returns {void}
   */
  setupComposerListeners() {
    this.eventBinder.bindComposerListeners({
      state: this.state,
      sendDetailMessage: () => this.sendDetailMessage(),
      autoResizeComposerInput: (textarea) => this.autoResizeTextarea(textarea),
      appendAttachments: (files) => this.appendComposerAttachments(files),
      removeAttachmentAt: (index) => this.removeComposerAttachmentAt(index),
      renderAttachmentList: () => this.renderAttachmentList(),
      toggleAttachOptionsPopover: () => this.toggleAttachOptionsPopover(),
      closeAttachOptionsPopover: () => this.closeAttachOptionsPopover(),
      handleAttachAction: (action) => this.handleAttachAction(action),
      preventDefaultDragBehavior: (event) => this.preventDefaultDragBehavior(event),
      setComposerDragState: (isActive) => this.setComposerDragState(isActive),
      renderWebSearchToggle: () => this.renderWebSearchToggle(),
      toggleParamsPopover: () => this.toggleParamsPopover(),
      onFloatingNewChat: () => this.openToolAsNewChat(this.state.selectedToolId),
      toggleVoiceRecording: () => this.toggleVoiceRecording(),
      handleParamSelectChange: (paramName, value) => {
        void this.handleParamPopoverSelectChange(paramName, value);
      },
      commitMessageEdit: (messageId) => this.commitMessageEdit(messageId),
      isAnyStreaming: () => this.isAnyStreaming(),
      getLatestAssistantMessageText: () => this.getLatestAssistantMessageText(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      positionParamsPopover: () => this.positionParamsPopover(),
      positionAttachOptionsPopover: () => this.positionAttachOptionsPopover(),
      renderComposerSendButton: () => this.renderComposerSendButton(),
      renderReviewReplaceBar: () => this.renderReviewReplaceBar(),
      toggleReasoningPopover: () => this.toggleReasoningPopover(),
      closeReasoningPopover: () => this.closeReasoningPopover(),
      toggleReasoningModelDropdown: () => this.toggleReasoningModelDropdown(),
      closeReasoningModelDropdown: () => this.closeReasoningModelDropdown(),
      applyModelSelection: (modelId) => void applyModelSelection(modelId),
      setReasoningEffortIndex: (index) => void this.setReasoningEffortIndex(index)
    });
  }

  /**
   * Setup sidebar and header listeners.
   * @returns {void}
   */
  setupNavigationListeners() {
    this.eventBinder.bindNavigationListeners({
      setSidebarCollapsed: (collapsed) => this.uiModeController.setSidebarCollapsed(collapsed),
      setSidebarTab: (tab) => this.uiModeController.setSidebarTab(tab),
      refreshHistoryList: (query) => this.refreshHistoryList(query),
      openSettingsModal,
      toggleHeaderTheme: () => this.toggleHeaderTheme(),
      toggleReviewLayoutMode: () => this.toggleReviewLayoutMode(),
      toggleContextPanel: (manual) => this.uiModeController.toggleContextPanel(manual),
      closeParamsPopover: () => this.closeParamsPopover(),
      closeAttachOptionsPopover: () => this.closeAttachOptionsPopover(),
      closeReasoningPopover: () => this.closeReasoningPopover(),
      onToolSelect: (toolId) => {
        this.openToolAsNewChat(toolId);
      },
      onNewChatForActiveAction: () => {
        const selectedToolId = toTemplateId(this.state.selectedToolId);
        if (!selectedToolId) return;
        this.openToolAsNewChat(selectedToolId);
      },
      onToolPinToggle: (toolId) => {
        void this.toggleDefaultTemplate(toolId);
      },
      onToolNewChat: (toolId) => {
        this.openToolAsNewChat(toolId);
      },
      onToolsMore: () => {
        this.handleToolsMore();
      },
      onToolsLess: () => {
        this.handleToolsLess();
      },
      onChatsMore: () => {
        void this.handleChatsMore();
      },
      onChatsLess: () => {
        this.handleChatsLess();
      },
      onOpenInlineChatSearch: () => {
        this.openInlineChatSearch();
      },
      onCloseInlineChatSearch: () => {
        this.closeInlineChatSearch();
      },
      onToolEdit: (toolId) => {
        const tool = this.state.templates.find((item) => Number(item.id) === Number(toolId));
        if (!tool) return;
        window.dispatchEvent(new CustomEvent('openEditModal', { detail: tool }));
      },
      onToolDelete: (toolId) => {
        void this.handleDeleteTool(toolId);
      },
      onHistoryOpen: (conversationId) => {
        void this.openHistoryConversation(conversationId);
      },
      onHistoryDelete: (conversationId, title) => {
        void this.handleDeleteHistoryConversation(conversationId, title);
      },
      onHistoryScrollBottom: () => {
        void this.loadMoreHistory();
      }
    });
  }

  /**
   * Setup chat message action listeners via event delegation.
   * @returns {void}
   */
  setupChatActionListeners() {
    this.eventBinder.bindChatActionListeners({
      toggleMessageEdit: (messageId) => this.toggleMessageEdit(messageId),
      copyMessage: (messageId) => this.copyMessage(messageId),
      autoResizeTextarea: (textarea) => this.autoResizeTextarea(textarea)
    });
  }

  /**
   * Setup onboarding listeners.
   * @returns {void}
   */
  setupOnboardingListeners() {
    this.eventBinder.bindOnboardingListeners({
      formatHotkeyForDisplay,
      openSettingsModal,
      showNotification,
      refreshConnectStatus: () => this.refreshConnectStatus()
    });
  }

  /**
   * Setup external events from main process and shared modules.
   * @returns {void}
   */
  setupRuntimeEvents() {
    this.eventBinder.bindRuntimeEvents({
      setCurrentSelectedText,
      hideNotification,
      showNotification,
      handleProcessTemplateBackground: (data) => this.handleProcessTemplateBackground(data),
      handleMainStreamUpdate: (payload) => this.handleMainStreamUpdate(payload),
      handleMainStreamComplete: (payload) => this.handleMainStreamComplete(payload),
      handleEnterReviewMode: (payload) => this.handleEnterReviewMode(payload),
      handleExitReviewMode: (payload) => this.handleExitReviewMode(payload),
      handleReviewStreamUpdate: (payload) => this.handleReviewStreamUpdate(payload),
      handleReviewStreamComplete: (payload) => this.handleReviewStreamComplete(payload),
      handleReviewLayoutUpdated: (payload) => {
        const mode = payload?.mode === 'expanded' ? 'review-expanded' : 'review-compact';
        if (!this.state.isReviewSession) return;
        this.uiModeController.setUiMode(mode);
        this.renderChatView();
      },
      handleOpenConversationInMain: (payload) => this.handleOpenConversationInMain(payload),
      handleInteractionCreated: (interaction) => this.handleInteractionCreated(interaction),
      handleInteractionUpdated: (interaction) => this.handleInteractionUpdated(interaction),
      handleLlmError: (payload) => {
        this.streamSessionService.handleLlmError({
          state: this.state,
          payload,
          showNotification,
          renderChatView: () => this.renderChatView()
        });
      },
      refreshConnectStatus: () => this.refreshConnectStatus(),
      refreshSyncStatusPill: (status) => this.refreshSyncStatusPill(status),
      renderThemeToggle: () => this.renderThemeToggle(),
      getModelSelectionUpdatedEventName,
      handleModelSelectionUpdated: (modelId) => {
        this.syncParamsPopoverModelSelection(modelId);
        this.renderReasoningEffort();
      },
      refreshHistoryList: (query) => this.refreshHistoryList(query),
      getActiveHistoryQuery: () => this.state.activeHistoryQuery,
      refreshTemplates: () => this.refreshTemplates(),
      refreshHotkeyChip: (hotkeyOverride) => this.refreshHotkeyChip(hotkeyOverride)
    });

    window.addEventListener('licensing-status-changed', () => {
      void this.refreshLicenseStatusPill();
    });
  }

  /**
   * Initialize app runtime.
   * @returns {Promise<void>}
   */
  async init() {
    setupDebugLogging({ label: 'MainWindow' });
    await loadAndApplyTheme();
    subscribeToThemeChanges();
    await this.initCustomTitlebar();
    await this.loadModalPartials();

    setupTemplateModalListeners();
    setupSettingsModalListeners();
    initCatalogModal();
    this.setupNavigationListeners();
    this.setupComposerListeners();
    this.setupChatActionListeners();
    this.setupOnboardingListeners();

    try {
      const onboardingResult = await window.electronAPI.checkOnboarding();
      if (onboardingResult && !onboardingResult.onboardingShown) {
        await window.electronAPI.checkAccessibilityPermission();
      }
    } catch (err) {
      console.error('[MainWindow] Onboarding check failed:', err);
    }

    try {
      const settings = await window.electronAPI.getLlmSettings();
      if (settings?.selectedModel) setSelectedModel(settings.selectedModel);
      if (typeof settings?.temperature === 'number') setTemperature(settings.temperature);
      if (typeof settings?.maxTokens === 'number') setMaxTokens(settings.maxTokens);
    } catch { /* empty */ }

    this.uiModeController.loadSessionUiState();
    this.state.preReviewSidebarCollapsed = this.uiModeController.getSessionBool(SESSION_KEYS.sidebarCollapsed);
    this.uiModeController.setUiMode('main');
    await this.refreshTemplates();
    await this.refreshHistoryList('');
    await this.refreshConnectStatus();
    await this.refreshSyncStatusPill();
    await this.refreshLicenseStatusPill();
    await this.refreshHotkeyChip();
    await this.renderStatusBarVersion();
    this.renderThemeToggle();

    initModelSelector();
    this.renderAttachmentList();
    this.renderAttachOptionsPopover();
    this.renderWebSearchToggle();
    this.renderStatusBar();
    this.renderChatView();
    this.uiModeController.setSidebarTab('tools');

    if (this.state.selectedToolId) {
      this.openToolAsNewChat(this.state.selectedToolId);
    }

    this.setupRuntimeEvents();
  }

  /**
   * Toggle voice input recording state.
   * @returns {Promise<void>}
   */
  async toggleVoiceRecording() {
    if (this.isRecordingVoice) {
      await this.stopVoiceRecording();
    } else {
      await this.startVoiceRecording();
    }
  }

  /**
   * Start recording audio from the user's microphone.
   * @returns {Promise<void>}
   */
  async startVoiceRecording() {
    try {
      window.electronAPI.logToMain('info', 'Microphone capture starting. Requesting user permission...');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      window.electronAPI.logToMain('info', 'Microphone permission granted. Initializing MediaRecorder.');
      this.audioChunks = [];
      this.mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.audioChunks.push(event.data);
        }
      };
      this.mediaRecorder.onstop = async () => {
        window.electronAPI.logToMain('info', 'Voice recording stopped. Stopping audio tracks.');
        const tracks = stream.getTracks();
        for (const track of tracks) {
          track.stop();
        }
        await this.processVoiceRecording();
      };
      this.mediaRecorder.start();
      this.isRecordingVoice = true;
      this.mainWindowRenderer.renderMicButton({ recording: true });
    } catch (error) {
      window.electronAPI.logToMain('error', 'Failed to start voice recording:', { error: error?.message || 'Unknown error' });
      showNotification(`Could not start voice recording: ${error?.message || 'Unknown error'}`, 'error');
    }
  }

  /**
   * Stop recording audio.
   * @returns {Promise<void>}
   */
  async stopVoiceRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.isRecordingVoice = false;
    this.mainWindowRenderer.renderMicButton({ recording: false });
  }

  /**
   * Send the recorded audio chunks to the main process for transcription.
   * @returns {Promise<void>}
   */
  async processVoiceRecording() {
    if (this.audioChunks.length === 0) {
      window.electronAPI.logToMain('warn', 'Voice recording finished but no audio chunks were collected.');
      return;
    }

    const audioBlob = new Blob(this.audioChunks, { type: 'audio/webm' });
    this.audioChunks = [];
    window.electronAPI.logToMain('info', `Audio blob finalized. Size: ${audioBlob.size} bytes. Converting to ArrayBuffer...`);

    this.mainWindowRenderer.renderMicButton({ processing: true });

    try {
      const arrayBuffer = await audioBlob.arrayBuffer();
      window.electronAPI.logToMain('info', 'Invoking main process transcribe-audio IPC handler.');
      const response = await window.electronAPI.transcribeAudio(arrayBuffer);
      if (response && response.success && response.text) {
        window.electronAPI.logToMain('info', `Audio transcription returned successfully. Text length: ${response.text.length} characters.`);
        const inputEl = document.getElementById('detailComposerInput');
        if (inputEl) {
          const currentText = inputEl.value;
          const space = currentText && !currentText.endsWith(' ') ? ' ' : '';
          inputEl.value = currentText + space + response.text.trim();
          this.autoResizeTextarea(inputEl);
          inputEl.focus();
        }
      } else if (response && !response.success) {
        window.electronAPI.logToMain('error', `Audio transcription returned failure: ${response.error || 'Unknown error'}`);
        showNotification(`Transcription failed: ${response.error || 'Unknown error'}`, 'error');
      } else {
        window.electronAPI.logToMain('error', 'Audio transcription response is in an unexpected format.');
        showNotification('Transcription failed: Unexpected response format', 'error');
      }
    } catch (error) {
      window.electronAPI.logToMain('error', 'Transcription process failed with exception:', { error: error?.message || 'Unknown error' });
      showNotification(`Transcription process failed: ${error?.message || 'Unknown error'}`, 'error');
    } finally {
      this.mainWindowRenderer.renderMicButton({ processing: false });
    }
  }

  /**
   * Initialize custom window titlebar for Windows platform.
   * @returns {Promise<void>}
   */
  async initCustomTitlebar() {
    const platform = window.electronAPI?.platform;
    if (platform === 'win32') {
      document.body.classList.add('platform-win32');

      const minimizeBtn = document.getElementById('titlebarMinimizeBtn');
      const maximizeBtn = document.getElementById('titlebarMaximizeBtn');
      const closeBtn = document.getElementById('titlebarCloseBtn');

      if (minimizeBtn) {
        minimizeBtn.addEventListener('click', () => {
          window.electronAPI?.minimizeWindow?.();
        });
      }

      if (maximizeBtn) {
        maximizeBtn.addEventListener('click', () => {
          window.electronAPI?.maximizeWindow?.();
        });
      }

      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          window.electronAPI?.closeWindow?.();
        });
      }

      if (window.electronAPI?.onWindowMaximizeStateChanged) {
        window.electronAPI.onWindowMaximizeStateChanged((isMaximized) => {
          if (maximizeBtn) {
            maximizeBtn.title = isMaximized ? 'Restore' : 'Maximize';
            maximizeBtn.setAttribute('aria-label', isMaximized ? 'Restore' : 'Maximize');
          }
        });
      }

      try {
        const isMaximized = await window.electronAPI?.isWindowMaximized?.();
        if (maximizeBtn && typeof isMaximized === 'boolean') {
          maximizeBtn.title = isMaximized ? 'Restore' : 'Maximize';
          maximizeBtn.setAttribute('aria-label', isMaximized ? 'Restore' : 'Maximize');
        }
      } catch { /* empty */ }
    }
  }

  /**
   * Teardown registered main-window listeners.
   * @returns {void}
   */
  destroy() {
    this.eventBinder.teardown();
  }
}
