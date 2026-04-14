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
import { initModelSelector } from '../models.js';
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
  normalizeToolFeatureId,
  getSupportedToolFeatures,
  normalizeMessageContent,
  toRequestMessages,
  createConversationId,
  formatTimeLabel,
  getOrderedToolsForSidebar
} from './pure-utils.js';

const MODAL_PARTIAL_NAMES = ['onboarding', 'settings-modal', 'template-modal', 'catalog-modal'];
const SESSION_KEYS = {
  sidebarCollapsed: 'main.sidebarCollapsed',
  contextCollapsed: 'main.contextCollapsed',
  contextManual: 'main.contextManual'
};
const SIDEBAR_SCROLLABLE_IDS = ['toolsList', 'railHistoryList'];
const TOOL_FEATURE_IDS = ['chat', 'screenshot', 'web_search', 'shortcut'];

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
      createChatMessageFactory: (role, content, timestampIso = '') => this._createChatMessage(role, content, timestampIso)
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
        this._renderReviewReplaceBar();
      }
    });
  }

  /**
   * Create one local message model.
   * @param {string} role
   * @param {string} content
   * @param {string} [timestampIso]
   * @returns {{id: string, role: string, content: string, timestampIso: string}}
   */
  _createChatMessage(role, content, timestampIso = '') {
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
  _getSelectedTool() {
    const id = toTemplateId(this.state.selectedToolId);
    if (!id) return null;
    return this.state.templates.find((template) => Number(template.id) === id) || null;
  }

  /**
   * Build feature chips for one tool context panel.
   * @param {object} tool
   * @returns {Array<{label: string, active: boolean}>}
   */
  _buildToolFeatureTags(tool) {
    const supportedFeatures = getSupportedToolFeatures(tool);
    const shortcutLabel = getToolShortcutLabel(tool);
    const supportsCoreFeature = ['chat', 'screenshot', 'web_search']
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
      if (id === 'web_search') return { label: 'Web Search', active: supportedFeatures.has('web_search') };
      return { label: shortcutLabel || 'Shortcut', active: supportedFeatures.has('shortcut') };
    });
  }

  /**
   * Build sidebar tool order with pinned tools first.
   * @returns {Array<object>}
   */
  _getOrderedToolsForSidebar() {
    return getOrderedToolsForSidebar(this.state.templates, this.state.defaultTemplateId);
  }

  /**
   * Upsert one interaction row into local conversation history state.
   * @param {object} interaction
   * @returns {boolean}
   */
  _upsertHistoryInteraction(interaction) {
    const upserted = this.historyConversationService.upsertInteraction(this.state.historyConversations, interaction);
    if (!upserted.updated) return false;
    this.state.historyConversations = upserted.conversations;
    return true;
  }

  /**
   * Build sorted conversation groups from interaction rows.
   * @param {Array<object>} rows
   * @returns {Array<object>}
   */
  _buildConversations(rows) {
    return this.historyConversationService.buildConversations(rows);
  }

  /**
   * Load and inject modal partial HTML blocks.
   * @returns {Promise<void>}
   */
  async _loadModalPartials() {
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
  _isSameCalendarDay(left, right) {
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
  _formatHistoryRailTimestamp(value) {
    const timestamp = Date.parse(value || '');
    if (!Number.isFinite(timestamp)) return '';

    const date = new Date(timestamp);
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    if (this._isSameCalendarDay(date, now)) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    if (this._isSameCalendarDay(date, yesterday)) return 'Yesterday';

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
   * Normalize one template object from IPC.
   * @param {object} template
   * @returns {object}
   */
  _normalizeTemplate(template) {
    return normalizeTemplate(template);
  }

  /**
   * Extract display-ready shortcut label for one tool.
   * @param {object} tool
   * @returns {string}
   */
  _getToolShortcutLabel(tool) {
    return getToolShortcutLabel(tool);
  }

  /**
   * Normalize one raw feature key into canonical id.
   * @param {unknown} value
   * @returns {string}
   */
  _normalizeToolFeatureId(value) {
    return normalizeToolFeatureId(value);
  }

  /**
   * Resolve one normalized supported-feature id set from tool metadata.
   * @param {object} tool
   * @returns {Set<string>}
   */
  _getSupportedToolFeatures(tool) {
    return getSupportedToolFeatures(tool);
  }

  /**
   * Build first-turn prompt from tool template.
   * @param {object} tool
   * @param {string} inputText
   * @returns {string}
   */
  _buildInitialPrompt(tool, inputText) {
    let promptText = replaceInputPlaceholder(tool.prompt || '', inputText || '');
    promptText = replaceParameters(promptText, getTemplateParams(tool.id));
    return promptText;
  }

  /**
   * Build composed initial review input from captured and typed text.
   * @param {string} typedText
   * @returns {string}
   */
  _buildReviewComposedInputText(typedText) {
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
  _canSendInitialReviewPrompt(tool, composedInputText) {
    if (!tool) return false;
    if (!containsInputPlaceholder(tool.prompt || '')) return true;
    if (normalizeMessageContent(composedInputText).length > 0) return true;
    return this.state.detailAttachments.length > 0;
  }

  /**
   * Reserve conversation id and next turn index.
   * @returns {{conversationId: string, turnIndex: number}}
   */
  _reserveNextTurnPayload() {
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
  _appendComposerAttachments(files) {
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
  _removeComposerAttachmentAt(index) {
    if (!Number.isInteger(index) || index < 0) return;
    this.state.detailAttachments = this.state.detailAttachments.filter((_, itemIndex) => itemIndex !== index);
    this._renderAttachmentList();
  }

  /**
   * Handle parameter select changes from the params popover.
   * @param {string} paramName
   * @param {string} value
   * @returns {void}
   */
  _handleParamPopoverSelectChange(paramName, value) {
    const tool = this._getSelectedTool();
    if (!tool) return;
    const name = String(paramName || '').trim();
    if (!name) return;

    const next = getTemplateParams(tool.id);
    next[name] = value;
    setTemplateParams(tool.id, next);
    if (this._isAnyStreaming()) return;
    if (this.state.isReviewSession && this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) return;
    if (this.state.detailMessages.length === 0) return;
    void this._rerunInitialPromptWithUpdatedParams();
  }

  /**
   * Resolve whether any active chat stream is in progress.
   * @returns {boolean}
   */
  _isAnyStreaming() {
    return this.state.isMainStreaming || this.state.isReviewStreaming;
  }

  /**
   * Render context panel metadata from current tool.
   * @returns {void}
   */
  _renderContextPanel() {
    const tool = this._getSelectedTool();
    this.mainWindowRenderer.renderContextPanel({
      name: tool ? String(tool.name || '') : 'Action',
      prompt: tool ? String(tool.prompt || '').trim() : '',
      tags: tool ? this._buildToolFeatureTags(tool) : []
    });
  }

  /**
   * Render attachment chips.
   * @returns {void}
   */
  _renderAttachmentList() {
    this.mainWindowRenderer.renderAttachmentList({
      attachments: this.state.detailAttachments
    });
  }

  /**
   * Prevent default browser drag/drop behavior.
   * @param {DragEvent} event
   * @returns {void}
   */
  _preventDefaultDragBehavior(event) {
    event.preventDefault();
    event.stopPropagation();
  }

  /**
   * Apply drag-active visual state for composer shell.
   * @param {boolean} isActive
   * @returns {void}
   */
  _setComposerDragState(isActive) {
    const composer = document.querySelector('.panel-composer');
    if (!(composer instanceof HTMLElement)) return;
    composer.classList.toggle('is-drag-active', Boolean(isActive));
  }

  /**
   * Resolve latest assistant message text from transcript and pending stream buffer.
   * @returns {string}
   */
  _getLatestAssistantMessageText() {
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
  _renderReviewReplaceBar() {
    const replaceText = normalizeMessageContent(this._getLatestAssistantMessageText());
    this.mainWindowRenderer.renderReviewReplaceBar({
      show: this.state.isReviewSession && this.state.reviewAllowReplace,
      disabled: this._isAnyStreaming() || replaceText.length === 0
    });
  }

  /**
   * Render composer send/stop button state.
   * @returns {void}
   */
  _renderComposerSendButton() {
    this.mainWindowRenderer.renderComposerSendButton({
      streaming: this._isAnyStreaming()
    });
  }

  /**
   * Render tools list in sidebar tools tab.
   * @returns {void}
   */
  _renderToolsList() {
    const items = this._getOrderedToolsForSidebar().map((tool) => {
      const toolId = Number(tool.id);
      return {
        id: toolId,
        name: String(tool.name || ''),
        isPinned: Number(this.state.defaultTemplateId) === toolId,
        isActive: Number(this.state.selectedToolId) === toolId,
        shortcutLabel: this._getToolShortcutLabel(tool)
      };
    });

    this.mainWindowRenderer.renderToolsList({
      items
    });
  }

  /**
   * Render history list in sidebar history tab.
   * @returns {void}
   */
  _renderHistoryRail() {
    const items = this.state.historyConversations.map((conversation) => {
      const title = String(conversation?.latest?.template_name || '').trim() || 'Untitled Chat';
      const date = conversation?.latest?.updated_at || conversation?.latest?.created_at || '';
      const dateText = this._formatHistoryRailTimestamp(date);
      const modelText = String(conversation?.latest?.model || '').trim() || 'Unknown model';
      const metaText = dateText ? `${dateText} - ${modelText}` : modelText;
      return {
        id: String(conversation.id || ''),
        title,
        meta: metaText,
        isActive: conversation.id === this.state.selectedHistoryConversationId
      };
    });

    this.mainWindowRenderer.renderHistoryRail({
      items
    });
  }

  /**
   * Render web-search toggle state.
   * @returns {void}
   */
  _renderWebSearchToggle() {
    this.mainWindowRenderer.renderWebSearchToggle({
      enabled: this.state.chatWebSearchEnabled
    });
  }

  /**
   * Render status bar with tool/chat counts.
   * @returns {void}
   */
  _renderStatusBar() {
    this.mainWindowRenderer.renderStatusBar({
      toolsCount: this.state.templates.length,
      chatsCount: this.state.historyConversations.length
    });
  }

  /**
   * Render footer app version from main process metadata.
   * @returns {Promise<void>}
   */
  async _renderStatusBarVersion() {
    const versionEl = document.getElementById('statusbarVersion');
    if (!versionEl) return;
    if (!window.electronAPI?.getAppVersion) return;

    try {
      const version = String(await window.electronAPI.getAppVersion() || '').trim();
      versionEl.textContent = version ? `v${version}` : 'v-';
    } catch (_error) {
      versionEl.textContent = 'v-';
    }
  }

  /**
   * Scroll main chat viewport to the latest message.
   * @returns {void}
   */
  _scrollMainChatToBottom() {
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
  _renderChatView() {
    const renderMessages = [...this.state.detailMessages];
    if (this._isAnyStreaming()) {
      if (this.state.pendingRequestMessages.length > 0) {
        const lastRequest = this.state.pendingRequestMessages[this.state.pendingRequestMessages.length - 1];
        const lastExisting = renderMessages[renderMessages.length - 1];
        if (!lastExisting || lastExisting.content !== lastRequest.content || lastExisting.role !== 'user') {
          renderMessages.push(this._createChatMessage('user', lastRequest.content));
        }
      }
      if (this.state.pendingRequestMessages.length > 0 || normalizeMessageContent(this.state.pendingAssistantText)) {
        renderMessages.push(this._createChatMessage('assistant', this.state.pendingAssistantText || '...'));
      }
    }

    this.mainWindowRenderer.renderChatView({
      messages: renderMessages,
      hasMessages: renderMessages.length > 0,
      activeMessageEditId: this.state.activeMessageEditId,
      formatTimeLabel
    });

    this._renderComposerSendButton();
    this._renderReviewReplaceBar();
  }

  /**
   * Save one edited message and switch it back to read mode.
   * @param {string} messageId
   * @returns {void}
   */
  _commitMessageEdit(messageId) {
    if (!messageId) return;
    const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
    const nextContent = editor instanceof HTMLTextAreaElement ? editor.value : '';
    this.state.detailMessages = this.state.detailMessages.map((item) => {
      if (item.id !== messageId) return item;
      return { ...item, content: nextContent };
    });
    this.state.activeMessageEditId = '';
    this._renderChatView();
  }

  /**
   * Toggle message edit mode for one message.
   * @param {string} messageId
   * @returns {void}
   */
  _toggleMessageEdit(messageId) {
    if (!messageId) return;
    if (this.state.activeMessageEditId === messageId) {
      this._commitMessageEdit(messageId);
      return;
    }
    this.state.activeMessageEditId = messageId;
    this._renderChatView();
    const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
    if (editor instanceof HTMLTextAreaElement) {
      this._autoResizeTextarea(editor);
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    }
  }

  /**
   * Copy one message content into clipboard.
   * @param {string} messageId
   * @returns {Promise<void>}
   */
  async _copyMessage(messageId) {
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
  _renderParamsPopover() {
    const popover = document.getElementById('paramsPopover');
    const tool = this._getSelectedTool();
    if (!popover) return;

    const params = tool ? extractParameters(tool.prompt || '') : [];
    if (!tool || params.length === 0) {
      popover.innerHTML = '<div class="param-label">No parameters for this action.</div>';
      return;
    }

    const currentValues = getTemplateParams(tool.id);
    popover.innerHTML = '';

    params.forEach((param) => {
      const row = document.createElement('div');
      row.className = 'param-row';

      const label = document.createElement('span');
      label.className = 'param-label';
      label.textContent = param.name;

      const select = document.createElement('select');
      select.className = 'param-select';
      select.dataset.paramName = param.name;

      param.options.forEach((option) => {
        const opt = document.createElement('option');
        opt.value = option;
        opt.textContent = option;
        select.appendChild(opt);
      });

      const existingValue = currentValues[param.name];
      if (existingValue && param.options.includes(existingValue)) {
        select.value = existingValue;
      } else {
        select.value = param.options[0];
        currentValues[param.name] = param.options[0];
        setTemplateParams(tool.id, currentValues);
      }

      row.appendChild(label);
      row.appendChild(select);
      popover.appendChild(row);
    });
  }

  /**
   * Rerun initial prompt with current parameter values.
   * @returns {Promise<void>}
   */
  async _rerunInitialPromptWithUpdatedParams() {
    await this.requestSessionService.rerunInitialWithParams({
      state: this.state,
      getSelectedTool: () => this._getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      buildInitialPrompt: (tool, inputText) => this._buildInitialPrompt(tool, inputText),
      toRequestMessages: (msgs) => toRequestMessages(msgs),
      reserveNextTurnPayload: () => this._reserveNextTurnPayload(),
      attachmentService: this.attachmentService,
      supportsToolAttachments: (tool) => this.attachmentService.supportsToolAttachments(tool),
      getTemplateParams,
      replaceParameters,
      getSelectedModel,
      showNotification,
      renderChatView: () => this._renderChatView(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom()
    });
  }

  /**
   * Toggle params popover visibility.
   * @returns {void}
   */
  _toggleParamsPopover() {
    const button = document.getElementById('paramsBtn');
    const popover = document.getElementById('paramsPopover');
    if (!button || !popover) return;

    const visible = popover.classList.contains('is-visible');
    if (visible) {
      popover.classList.remove('is-visible');
      return;
    }

    this._renderParamsPopover();
    popover.classList.add('is-visible');
    this._positionParamsPopover();
  }

  /**
   * Close params popover when open.
   * @returns {void}
   */
  _closeParamsPopover() {
    const popover = document.getElementById('paramsPopover');
    if (!popover) return;
    popover.classList.remove('is-visible');
  }

  /**
   * Position params popover above and horizontally centered to its trigger button.
   * @returns {void}
   */
  _positionParamsPopover() {
    const button = document.getElementById('paramsBtn');
    const popover = document.getElementById('paramsPopover');
    if (!button || !popover || !popover.classList.contains('is-visible')) return;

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
   * Auto-resize one textarea up to its CSS max-height and toggle vertical scrolling when capped.
   * @param {HTMLTextAreaElement|null} textarea
   * @returns {void}
   */
  _autoResizeTextarea(textarea) {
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
  _openToolAsNewChat(toolId) {
    const targetTool = this.state.templates.find((tool) => Number(tool.id) === Number(toolId));
    if (!targetTool) return;

    this.state.selectedToolId = Number(toolId);
    this.state.selectedHistoryConversationId = null;
    this.state.detailConversationId = '';
    this.state.detailTurnIndex = 0;
    this.state.detailMessages = [];
    this.state.pendingRequestMessages = [];
    this.state.pendingAssistantText = '';
    this.state.detailAttachments = [];
    this.state.detailInitialInputSeed = '';
    this.state.detailInitialAttachmentsSeed = [];
    this.state.isMainStreaming = false;
    this.state.isReviewStreaming = false;
    this.state.activeMessageEditId = '';
    this.state.chatWebSearchEnabled = Boolean(targetTool.enableWebSearch);
    this._closeParamsPopover();

    if (!this.state.hasManualContextOverride) {
      this.uiModeController.setContextCollapsed(false);
      this.uiModeController.setSessionBool(SESSION_KEYS.contextCollapsed, false);
    }

    this.uiModeController.setSidebarTab('tools');
    this._renderToolsList();
    this._renderHistoryRail();
    this._renderContextPanel();
    this._renderAttachmentList();
    this._renderWebSearchToggle();
    this._renderStatusBar();
    this._renderChatView();
  }

  /**
   * Open one conversation from history list.
   * @param {string} conversationId
   * @param {{notifyOnError?: boolean, focusComposer?: boolean}} [options]
   * @returns {Promise<boolean>}
   */
  async _openHistoryConversation(conversationId, options = {}) {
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
    const tool = this.state.templates.find((item) => Number(item.id) === templateId);
    if (!tool) {
      if (notifyOnError) {
        showNotification('The original action no longer exists for this chat.', 'error');
      }
      return false;
    }

    this.state.selectedToolId = templateId;
    this.state.selectedHistoryConversationId = conversationId;
    this.state.detailConversationId = restored.state.detailConversationId;
    this.state.detailTurnIndex = restored.state.detailTurnIndex;
    this.state.detailMessages = restored.state.detailMessages;
    this.state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
    this.state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
    this.state.pendingRequestMessages = [];
    this.state.pendingAssistantText = '';
    this.state.detailAttachments = [];
    this.state.isMainStreaming = false;
    this.state.isReviewStreaming = false;
    this.state.activeMessageEditId = '';
    this.state.chatWebSearchEnabled = Boolean(tool.enableWebSearch);

    this.uiModeController.maybeAutoCollapseContextPanel();
    this.uiModeController.setSidebarTab('history');
    this._renderToolsList();
    this._renderHistoryRail();
    this._renderContextPanel();
    this._renderAttachmentList();
    this._renderWebSearchToggle();
    this._renderChatView();
    if (focusComposer) {
      this._focusDetailComposerInput();
    }
    return true;
  }

  /**
   * Focus the main composer input when available.
   * @returns {void}
   */
  _focusDetailComposerInput() {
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
  _resolveRedirectToolId(payload) {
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

    return toTemplateId(this.state.selectedToolId) || toTemplateId(this.state.templates[0]?.id);
  }

  /**
   * Handle main-process request to open one conversation in the main chat surface.
   * @param {{conversationId?: unknown, templateId?: unknown, templateName?: unknown}} payload
   * @returns {Promise<void>}
   */
  async _handleOpenConversationInMain(payload) {
    const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';

    if (conversationId) {
      const opened = await this._openHistoryConversation(conversationId, { notifyOnError: false, focusComposer: true });
      if (opened) {
        return;
      }
    }

    const fallbackToolId = this._resolveRedirectToolId(payload);
    if (fallbackToolId) {
      this._openToolAsNewChat(fallbackToolId);
      this._focusDetailComposerInput();
    }

    showNotification('Unable to open that chat. Opened the related action instead.', 'error');
  }

  /**
   * Delete one history conversation.
   * @param {string} conversationId
   * @param {string} title
   * @returns {Promise<void>}
   */
  async _handleDeleteHistoryConversation(conversationId, title) {
    if (!conversationId) return;
    if (!confirm(`Delete chat "${title}"?`)) return;

    const result = await window.electronAPI.deleteInteractionConversation(conversationId);
    if (!result?.success) {
      showNotification(result?.error || 'Failed to delete chat.', 'error');
      return;
    }

    if (this.state.selectedHistoryConversationId === conversationId) {
      const fallbackToolId = toTemplateId(this.state.selectedToolId) || toTemplateId(this.state.templates[0]?.id);
      if (fallbackToolId) {
        this._openToolAsNewChat(fallbackToolId);
      }
    }

    await this._refreshHistoryList(this.state.activeHistoryQuery);
    showNotification('Chat deleted.', 'info');
  }

  /**
   * Refresh templates and default pin status.
   * @returns {Promise<void>}
   */
  async _refreshTemplates() {
    const rawTemplates = await window.electronAPI.getTemplates();
    this.state.templates = (Array.isArray(rawTemplates) ? rawTemplates : []).map((t) => this._normalizeTemplate(t));
    const rawDefault = await window.electronAPI.getDefaultTemplateId();
    this.state.defaultTemplateId = rawDefault ? Number(rawDefault) : null;

    const currentStillExists = this.state.selectedToolId && this.state.templates.some((tool) => Number(tool.id) === Number(this.state.selectedToolId));
    if (!currentStillExists) {
      this.state.selectedToolId = toTemplateId(this.state.templates[0]?.id);
    }

    if (!currentStillExists && this.state.selectedToolId) {
      this._openToolAsNewChat(this.state.selectedToolId);
    } else {
      this._renderToolsList();
      this._renderContextPanel();
    }
    this._renderStatusBar();
  }

  /**
   * Toggle default template pin state.
   * @param {number} toolId
   * @returns {Promise<void>}
   */
  async _toggleDefaultTemplate(toolId) {
    const nextId = Number(this.state.defaultTemplateId) === Number(toolId) ? '' : String(toolId);
    const result = await window.electronAPI.setDefaultTemplateId(nextId);
    if (!result?.success) {
      showNotification(result?.error || 'Failed to update default action.', 'error');
      return;
    }
    this.state.defaultTemplateId = result.id ? Number(result.id) : null;
    this._renderToolsList();
  }

  /**
   * Refresh history list from recent or search source.
   * @param {string} query
   * @returns {Promise<void>}
   */
  async _refreshHistoryList(query = '') {
    this.state.activeHistoryQuery = query;
    const normalized = String(query || '').trim();

    if (normalized) {
      const result = await window.electronAPI.searchInteractions({ query: normalized, limit: 80, offset: 0 });
      this.state.historyConversations = this._buildConversations(Array.isArray(result?.interactions) ? result.interactions : []);
    } else {
      const rows = await window.electronAPI.getInteractions(220);
      this.state.historyConversations = this._buildConversations(rows);
    }

    this._renderHistoryRail();
    this._renderStatusBar();
  }

  /**
   * Handle one interaction-created event in main renderer history state.
   * @param {object} interaction
   * @returns {Promise<void>}
   */
  async _handleInteractionCreated(interaction) {
    if (String(this.state.activeHistoryQuery || '').trim()) {
      await this._refreshHistoryList(this.state.activeHistoryQuery);
      return;
    }

    if (!this._upsertHistoryInteraction(interaction)) return;
    this._renderHistoryRail();
    this._renderStatusBar();
  }

  /**
   * Handle one interaction-updated event in main renderer history state.
   * @param {object} interaction
   * @returns {Promise<void>}
   */
  async _handleInteractionUpdated(interaction) {
    if (String(this.state.activeHistoryQuery || '').trim()) {
      await this._refreshHistoryList(this.state.activeHistoryQuery);
      return;
    }

    if (!this._upsertHistoryInteraction(interaction)) return;
    this._renderHistoryRail();
    this._renderStatusBar();
  }

  /**
   * Refresh connect status indicator text.
   * @returns {Promise<void>}
   */
  async _refreshConnectStatus() {
    const statusPill = document.getElementById('connectStatusPill');
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    if (!statusPill || !statusDot || !statusText) return;
    try {
      const status = await window.electronAPI.getOpenRouterAuthStatus();
      const isConnected = status?.hasKey || false;
      statusDot.style.background = isConnected ? 'var(--green)' : 'var(--red)';
      statusText.textContent = isConnected ? 'Connected' : 'Not Connected';
      statusPill.style.background = isConnected ? 'var(--green-soft)' : 'rgba(243,139,168,0.12)';
      statusPill.style.color = isConnected ? 'var(--green)' : 'var(--red)';
    } catch (_error) {
      statusDot.style.background = 'var(--red)';
      statusText.textContent = 'Not Connected';
      statusPill.style.background = 'rgba(243,139,168,0.12)';
      statusPill.style.color = 'var(--red)';
    }
  }

  /**
   * Normalize one hotkey into display-ready label text.
   * @param {string} hotkey
   * @returns {string}
   */
  _formatHotkeyLabel(hotkey) {
    const value = String(hotkey || '').trim();
    if (!value) return '';
    return formatHotkeyForDisplay(value).trim();
  }

  /**
   * Render one empty-state hotkey hint.
   * @param {string} formattedHotkey
   * @returns {void}
   */
  _renderEmptyStateHotkeyHint(formattedHotkey) {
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
  async _refreshHotkeyChip(hotkeyOverride = '') {
    const chip = document.getElementById('hotkey_chip');
    const override = String(hotkeyOverride || '').trim();
    if (!chip) {
      this._renderEmptyStateHotkeyHint(this._formatHotkeyLabel(override));
      return;
    }

    try {
      const hotkey = override || await window.electronAPI.getHotkey();
      const formattedHotkey = this._formatHotkeyLabel(hotkey);
      chip.textContent = formattedHotkey;
      chip.hidden = !formattedHotkey;
      this._renderEmptyStateHotkeyHint(formattedHotkey);
    } catch (_error) {
      chip.hidden = true;
      this._renderEmptyStateHotkeyHint('');
    }
  }

  /**
   * Resolve current app theme from document state.
   * @returns {'light'|'dark'}
   */
  _getCurrentAppTheme() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  /**
   * Render main-header theme toggle button state.
   * @returns {void}
   */
  _renderThemeToggle() {
    this.mainWindowRenderer.renderThemeToggle({
      isDark: this._getCurrentAppTheme() === 'dark'
    });
  }

  /**
   * Toggle persisted app theme from main-header control.
   * @returns {Promise<void>}
   */
  async _toggleHeaderTheme() {
    const nextTheme = this._getCurrentAppTheme() === 'dark' ? 'light' : 'dark';
    try {
      const result = await window.electronAPI.setAppTheme(nextTheme);
      if (!result?.success) {
        showNotification(result?.error || 'Failed to update app theme.', 'error');
        this._renderThemeToggle();
        return;
      }
      applyThemeToDocument(result.theme || nextTheme);
      this._renderThemeToggle();
    } catch (error) {
      showNotification(error?.message || 'Failed to update app theme.', 'error');
      this._renderThemeToggle();
    }
  }

  /**
   * Finalize one streamed assistant turn into transcript state.
   * @param {string} responseText
   * @returns {void}
   */
  _finalizeStreamedTurn(responseText) {
    const timestampIso = new Date().toISOString();
    const nextMessages = [...this.state.detailMessages];

    if (this.state.pendingRequestMessages.length > 0) {
      if (nextMessages.length === 0) {
        this.state.pendingRequestMessages.forEach((item) => {
          nextMessages.push(this._createChatMessage(item.role, item.content, timestampIso));
        });
      } else {
        const lastPending = this.state.pendingRequestMessages[this.state.pendingRequestMessages.length - 1];
        const lastExisting = nextMessages[nextMessages.length - 1];
        if (
          !lastExisting
          || lastExisting.role !== lastPending.role
          || lastExisting.content !== lastPending.content
        ) {
          nextMessages.push(this._createChatMessage(lastPending.role, lastPending.content, timestampIso));
        }
      }
    }

    nextMessages.push(this._createChatMessage('assistant', responseText || '', timestampIso));
    this.state.detailMessages = nextMessages;
  }

  /**
   * Cancel active stream from composer stop button.
   * @returns {Promise<void>}
   */
  async _cancelActiveStreamFromComposer() {
    if (!this._isAnyStreaming()) return;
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
  async _sendMainDetailMessage() {
    const inputElement = document.getElementById('detailComposerInput');
    await this.requestSessionService.sendMainMessage({
      state: this.state,
      getSelectedTool: () => this._getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      buildInitialPrompt: (tool, inputText) => this._buildInitialPrompt(tool, inputText),
      toRequestMessages: (msgs) => toRequestMessages(msgs),
      createConversationId: () => createConversationId(window),
      attachmentService: this.attachmentService,
      historyConversationService: this.historyConversationService,
      getSelectedModel,
      showNotification,
      renderChatView: () => this._renderChatView(),
      autoResizeComposerInput: (textarea) => this._autoResizeTextarea(textarea),
      closeParamsPopover: () => this._closeParamsPopover(),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom(),
      inputElement
    });
  }

  /**
   * Send one deferred initial review prompt.
   * @returns {Promise<void>}
   */
  async _sendReviewInitialMessage() {
    const inputElement = document.getElementById('detailComposerInput');
    await this.requestSessionService.sendReviewInitialMessage({
      state: this.state,
      getSelectedTool: () => this._getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      buildReviewComposedInputText: (typedText) => this._buildReviewComposedInputText(typedText),
      canSendInitialReviewPrompt: (tool, composedInputText) => this._canSendInitialReviewPrompt(tool, composedInputText),
      buildInitialPrompt: (tool, inputText) => this._buildInitialPrompt(tool, inputText),
      reserveNextTurnPayload: () => this._reserveNextTurnPayload(),
      attachmentService: this.attachmentService,
      getSelectedModel,
      showNotification,
      renderChatView: () => this._renderChatView(),
      autoResizeComposerInput: (textarea) => this._autoResizeTextarea(textarea),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom(),
      inputElement
    });
  }

  /**
   * Send one follow-up message during review session.
   * @returns {Promise<void>}
   */
  async _sendReviewFollowupMessage() {
    const inputElement = document.getElementById('detailComposerInput');
    await this.requestSessionService.sendReviewFollowupMessage({
      state: this.state,
      getSelectedTool: () => this._getSelectedTool(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      toRequestMessages: (msgs) => toRequestMessages(msgs),
      reserveNextTurnPayload: () => this._reserveNextTurnPayload(),
      attachmentService: this.attachmentService,
      historyConversationService: this.historyConversationService,
      getSelectedModel,
      showNotification,
      renderChatView: () => this._renderChatView(),
      autoResizeComposerInput: (textarea) => this._autoResizeTextarea(textarea),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom(),
      inputElement
    });
  }

  /**
   * Send one message from the shared composer.
   * @returns {Promise<void>}
   */
  async _sendDetailMessage() {
    if (this._isAnyStreaming()) {
      await this._cancelActiveStreamFromComposer();
      return;
    }

    if (!this.state.isReviewSession) {
      await this._sendMainDetailMessage();
      return;
    }

    if (this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) {
      await this._sendReviewInitialMessage();
      return;
    }

    await this._sendReviewFollowupMessage();
  }

  /**
   * Handle main-target stream update event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  _handleMainStreamUpdate(payload) {
    this.streamSessionService.handleUpdate({
      state: this.state,
      target: 'main',
      payload,
      renderChatView: () => this._renderChatView(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom()
    });
  }

  /**
   * Handle main-target stream completion event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  _handleMainStreamComplete(payload) {
    void this.streamSessionService.handleComplete({
      state: this.state,
      target: 'main',
      payload,
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      finalizeStreamedTurn: (text) => this._finalizeStreamedTurn(text),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      renderAttachmentList: () => this._renderAttachmentList(),
      renderWebSearchToggle: () => this._renderWebSearchToggle(),
      renderChatView: () => this._renderChatView(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom(),
      refreshHistoryList: (query) => this._refreshHistoryList(query)
    });
  }

  /**
   * Resolve tool id from one review-mode payload.
   * @param {{templateId?: unknown, templateName?: unknown}} payload
   * @returns {number|null}
   */
  _resolveReviewToolId(payload) {
    const directTemplateId = toTemplateId(payload?.templateId);
    if (directTemplateId && this.state.templates.some((tool) => Number(tool.id) === directTemplateId)) {
      return directTemplateId;
    }

    const templateName = String(payload?.templateName || '').trim().toLowerCase();
    if (templateName) {
      const byName = this.state.templates.find((tool) => String(tool?.name || '').trim().toLowerCase() === templateName);
      if (byName) return Number(byName.id);
    }

    return toTemplateId(this.state.selectedToolId) || toTemplateId(this.state.templates[0]?.id);
  }

  /**
   * Hydrate one resumed review conversation from persisted history.
   * @param {string} conversationId
   * @returns {Promise<void>}
   */
  async _hydrateReviewResumedConversation(conversationId) {
    this.state.reviewResumeHydrationFailed = false;
    const restored = await this.historyConversationService.restoreDetailState(conversationId);
    if (!restored.success || !restored.state) {
      this.state.reviewResumeHydrationFailed = true;
      this.state.detailInitialInputSeed = null;
      this.state.detailInitialAttachmentsSeed = null;
      this.state.detailMessages = [this._createChatMessage('assistant', 'Unable to restore this conversation. Select a different chat from history.')];
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      return;
    }

    const templateId = toTemplateId(restored.state.latest?.template_id);
    if (templateId && this.state.templates.some((tool) => Number(tool.id) === templateId)) {
      this.state.selectedToolId = templateId;
    }

    this.state.detailConversationId = restored.state.detailConversationId;
    this.state.detailTurnIndex = restored.state.detailTurnIndex;
    this.state.detailMessages = restored.state.detailMessages;
    this.state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
    this.state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
    this.state.pendingRequestMessages = [];
    this.state.pendingAssistantText = '';
    this.state.reviewHasStartedInitialRequest = true;
  }

  /**
   * Enter embedded review session mode from workflow payload.
   * @param {object} payload
   * @returns {Promise<void>}
   */
  async _handleEnterReviewMode(payload) {
    if (!this.state.templates.length) {
      await this._refreshTemplates();
    }

    const preserveInFlightReviewRequest = Boolean(
      this._isAnyStreaming()
      && this.state.pendingRequestMessages.length > 0
      && !Boolean(payload?.deferInitialLlmStart)
      && !Boolean(payload?.resumeConversation)
    );
    const forceNewConversation = Boolean(payload?.forceNewConversation);
    const reuseCurrentChat = Boolean(payload?.reuseCurrentChat) && !forceNewConversation;
    this.uiModeController.beginReviewSession(payload);
    this.state.detailInitialInputSeed = normalizeMessageContent(this.state.reviewCapturedText);

    const toolId = this._resolveReviewToolId(payload);
    if (toolId) {
      this.state.selectedToolId = toolId;
    }
    if (forceNewConversation) {
      this.state.selectedHistoryConversationId = null;
      this.state.detailConversationId = '';
      this.state.detailTurnIndex = 0;
      this.state.detailMessages = [];
    } else if (!reuseCurrentChat) {
      this.state.selectedHistoryConversationId = null;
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
      this.state.isMainStreaming = false;
      this.state.isReviewStreaming = false;
    }
    this.state.activeMessageEditId = '';
    this._closeParamsPopover();

    const tool = this._getSelectedTool();
    this.state.chatWebSearchEnabled = Boolean(tool?.enableWebSearch ?? tool?.enable_web_search);

    if (!this.state.hasManualContextOverride) {
      this.uiModeController.setContextCollapsed(true);
      this.uiModeController.setSessionBool(SESSION_KEYS.contextCollapsed, true);
    }

    this.uiModeController.setUiMode('review-compact');
    const inputEl = document.getElementById('detailComposerInput');
    if (inputEl instanceof HTMLTextAreaElement) {
      inputEl.value = '';
      this._autoResizeTextarea(inputEl);
    }

    if (this.state.reviewResumeConversationMode && this.state.detailConversationId) {
      await this._hydrateReviewResumedConversation(this.state.detailConversationId);
    } else {
      if (forceNewConversation || !reuseCurrentChat) {
        this.state.detailMessages = [];
      }
      const initialResponseText = normalizeMessageContent(payload?.initialResponseText);
      if (initialResponseText) {
        this.state.detailMessages.push(this._createChatMessage('assistant', initialResponseText));
        this.state.reviewHasStartedInitialRequest = true;
      } else if (!this.state.reviewDeferInitialLlmStart) {
        this.state.isReviewStreaming = true;
      }
    }

    this._renderToolsList();
    this._renderHistoryRail();
    this._renderContextPanel();
    this._renderAttachmentList();
    this._renderWebSearchToggle();
    this._renderChatView();
    this._scrollMainChatToBottom();

    if (inputEl instanceof HTMLTextAreaElement && this.state.reviewDeferInitialLlmStart && !this.state.reviewHasStartedInitialRequest) {
      if (this.state.reviewCapturedText) {
        inputEl.value = this.state.reviewCapturedText;
        this._autoResizeTextarea(inputEl);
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
  _handleExitReviewMode(payload) {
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
    this._renderAttachmentList();
    this._renderWebSearchToggle();
    this._renderChatView();
  }

  /**
   * Toggle compact/expanded review layout.
   * @returns {Promise<void>}
   */
  async _toggleReviewLayoutMode() {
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
  _handleReviewStreamUpdate(payload) {
    this.streamSessionService.handleUpdate({
      state: this.state,
      target: 'review',
      payload,
      renderChatView: () => this._renderChatView(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom()
    });
  }

  /**
   * Handle review-target stream completion event.
   * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
   * @returns {void}
   */
  _handleReviewStreamComplete(payload) {
    void this.streamSessionService.handleComplete({
      state: this.state,
      target: 'review',
      payload,
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      finalizeStreamedTurn: (text) => this._finalizeStreamedTurn(text),
      maybeAutoCollapseContextPanel: () => this.uiModeController.maybeAutoCollapseContextPanel(),
      renderAttachmentList: () => this._renderAttachmentList(),
      renderWebSearchToggle: () => this._renderWebSearchToggle(),
      renderChatView: () => this._renderChatView(),
      scrollMainChatToBottom: () => this._scrollMainChatToBottom()
    });
  }

  /**
   * Build prompt text for background workflow execution.
   * @param {object} template
   * @param {string} capturedText
   * @returns {string}
   */
  _buildPromptText(template, capturedText) {
    let promptText = replaceInputPlaceholder(template.prompt, capturedText);
    promptText = replaceParameters(promptText, getTemplateParams(template.id));
    return promptText;
  }

  /**
   * Process one background template-run event.
   * @param {object} data
   * @returns {Promise<void>}
   */
  async _handleProcessTemplateBackground(data) {
    const template = data?.template;
    const capturedText = data?.capturedText || '';
    const initialAttachments = Array.isArray(data?.initialAttachments) ? data.initialAttachments : [];
    const forceNewConversation = Boolean(data?.forceNewConversation);
    if (!template) return;

    const model = getSelectedModel();
    if (!model) {
      showNotification('Please select a model before sending a request.', 'error');
      return;
    }

    this.state.selectedToolId = toTemplateId(template.id) || this.state.selectedToolId;
    if (forceNewConversation) {
      this.state.selectedHistoryConversationId = null;
      this.state.detailConversationId = '';
      this.state.detailTurnIndex = 0;
      this.state.detailMessages = [];
    }
    this.state.pendingRequestMessages = [{ role: 'user', content: this._buildPromptText(template, capturedText) }];
    this.state.detailInitialInputSeed = normalizeMessageContent(capturedText);
    this.state.pendingAssistantText = '';
    this.state.isReviewStreaming = true;
    this.state.isMainStreaming = false;
    this.state.reviewHasStartedInitialRequest = true;
    this.state.reviewInitialPromptText = this.state.pendingRequestMessages[0].content;
    this.state.detailAttachments = initialAttachments
      .map((item) => this.attachmentService.normalizeIncoming(item))
      .filter((item) => !!item);
    this.state.detailInitialAttachmentsSeed = this.attachmentService.cloneEntries(this.state.detailAttachments);
    this._renderAttachmentList();
    this._renderChatView();
    this._scrollMainChatToBottom();

    const settings = await window.electronAPI.getLlmSettings();
    let requestAttachments = [];
    try {
      requestAttachments = await this.attachmentService.buildRequestParts(this.state.detailAttachments);
    } catch (error) {
      this.state.isReviewStreaming = false;
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this._renderChatView();
      showNotification(error?.message || 'Failed to prepare attachments for background request.', 'error');
      return;
    }
    try {
      await window.electronAPI.requestLlmResponse({
        templateId: template.id,
        templateName: template.name,
        promptText: this.state.pendingRequestMessages[0].content,
        inputText: capturedText,
        model,
        conversationId: this.state.detailConversationId || undefined,
        turnIndex: this.state.detailTurnIndex > 0 ? this.state.detailTurnIndex + 1 : undefined,
        attachments: requestAttachments,
        enableWebSearch: Boolean(template?.enableWebSearch ?? template?.enable_web_search),
        temperature: settings?.temperature,
        maxTokens: settings?.maxTokens,
        streamTarget: 'review'
      });
    } catch (error) {
      this.state.isReviewStreaming = false;
      this.state.pendingRequestMessages = [];
      this.state.pendingAssistantText = '';
      this._renderChatView();
      showNotification(error?.message || 'Failed to send background review request.', 'error');
    }
  }

  /**
   * Setup composer button and input listeners.
   * @returns {void}
   */
  _setupComposerListeners() {
    this.eventBinder.bindComposerListeners({
      state: this.state,
      sendDetailMessage: () => this._sendDetailMessage(),
      autoResizeComposerInput: (textarea) => this._autoResizeTextarea(textarea),
      appendAttachments: (files) => this._appendComposerAttachments(files),
      removeAttachmentAt: (index) => this._removeComposerAttachmentAt(index),
      renderAttachmentList: () => this._renderAttachmentList(),
      preventDefaultDragBehavior: (event) => this._preventDefaultDragBehavior(event),
      setComposerDragState: (isActive) => this._setComposerDragState(isActive),
      renderWebSearchToggle: () => this._renderWebSearchToggle(),
      toggleParamsPopover: () => this._toggleParamsPopover(),
      handleParamSelectChange: (paramName, value) => this._handleParamPopoverSelectChange(paramName, value),
      commitMessageEdit: (messageId) => this._commitMessageEdit(messageId),
      isAnyStreaming: () => this._isAnyStreaming(),
      getLatestAssistantMessageText: () => this._getLatestAssistantMessageText(),
      normalizeMessageContent: (v) => normalizeMessageContent(v),
      positionParamsPopover: () => this._positionParamsPopover(),
      renderComposerSendButton: () => this._renderComposerSendButton(),
      renderReviewReplaceBar: () => this._renderReviewReplaceBar()
    });
  }

  /**
   * Setup sidebar and header listeners.
   * @returns {void}
   */
  _setupNavigationListeners() {
    this.eventBinder.bindNavigationListeners({
      setSidebarCollapsed: (collapsed) => this.uiModeController.setSidebarCollapsed(collapsed),
      setSidebarTab: (tab) => this.uiModeController.setSidebarTab(tab),
      refreshHistoryList: (query) => this._refreshHistoryList(query),
      openSettingsModal,
      toggleHeaderTheme: () => this._toggleHeaderTheme(),
      toggleReviewLayoutMode: () => this._toggleReviewLayoutMode(),
      toggleContextPanel: (manual) => this.uiModeController.toggleContextPanel(manual),
      closeParamsPopover: () => this._closeParamsPopover(),
      onToolSelect: (toolId) => {
        this._openToolAsNewChat(toolId);
      },
      onToolPinToggle: (toolId) => {
        void this._toggleDefaultTemplate(toolId);
      },
      onToolEdit: (toolId) => {
        const tool = this.state.templates.find((item) => Number(item.id) === Number(toolId));
        if (!tool) return;
        window.dispatchEvent(new CustomEvent('openEditModal', { detail: tool }));
      },
      onHistoryOpen: (conversationId) => {
        void this._openHistoryConversation(conversationId);
      },
      onHistoryDelete: (conversationId, title) => {
        void this._handleDeleteHistoryConversation(conversationId, title);
      }
    });
  }

  /**
   * Setup chat message action listeners via event delegation.
   * @returns {void}
   */
  _setupChatActionListeners() {
    this.eventBinder.bindChatActionListeners({
      toggleMessageEdit: (messageId) => this._toggleMessageEdit(messageId),
      copyMessage: (messageId) => this._copyMessage(messageId),
      autoResizeTextarea: (textarea) => this._autoResizeTextarea(textarea)
    });
  }

  /**
   * Setup onboarding listeners.
   * @returns {void}
   */
  _setupOnboardingListeners() {
    this.eventBinder.bindOnboardingListeners({
      formatHotkeyForDisplay,
      openSettingsModal,
      showNotification,
      refreshConnectStatus: () => this._refreshConnectStatus()
    });
  }

  /**
   * Setup external events from main process and shared modules.
   * @returns {void}
   */
  _setupRuntimeEvents() {
    this.eventBinder.bindRuntimeEvents({
      setCurrentSelectedText,
      hideNotification,
      showNotification,
      handleProcessTemplateBackground: (data) => this._handleProcessTemplateBackground(data),
      handleMainStreamUpdate: (payload) => this._handleMainStreamUpdate(payload),
      handleMainStreamComplete: (payload) => this._handleMainStreamComplete(payload),
      handleEnterReviewMode: (payload) => this._handleEnterReviewMode(payload),
      handleExitReviewMode: (payload) => this._handleExitReviewMode(payload),
      handleReviewStreamUpdate: (payload) => this._handleReviewStreamUpdate(payload),
      handleReviewStreamComplete: (payload) => this._handleReviewStreamComplete(payload),
      handleReviewLayoutUpdated: (payload) => {
        const mode = payload?.mode === 'expanded' ? 'review-expanded' : 'review-compact';
        if (!this.state.isReviewSession) return;
        this.uiModeController.setUiMode(mode);
        this._renderChatView();
      },
      handleOpenConversationInMain: (payload) => this._handleOpenConversationInMain(payload),
      handleInteractionCreated: (interaction) => this._handleInteractionCreated(interaction),
      handleInteractionUpdated: (interaction) => this._handleInteractionUpdated(interaction),
      handleLlmError: (payload) => {
        this.streamSessionService.handleLlmError({
          state: this.state,
          payload,
          showNotification,
          renderChatView: () => this._renderChatView()
        });
      },
      refreshConnectStatus: () => this._refreshConnectStatus(),
      renderThemeToggle: () => this._renderThemeToggle(),
      refreshHistoryList: (query) => this._refreshHistoryList(query),
      getActiveHistoryQuery: () => this.state.activeHistoryQuery,
      refreshTemplates: () => this._refreshTemplates(),
      refreshHotkeyChip: (hotkeyOverride) => this._refreshHotkeyChip(hotkeyOverride)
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
    await this._loadModalPartials();

    setupTemplateModalListeners();
    setupSettingsModalListeners();
    initCatalogModal();
    this._setupNavigationListeners();
    this._setupComposerListeners();
    this._setupChatActionListeners();
    this._setupOnboardingListeners();

    try {
      const settings = await window.electronAPI.getLlmSettings();
      if (settings?.selectedModel) setSelectedModel(settings.selectedModel);
      if (typeof settings?.temperature === 'number') setTemperature(settings.temperature);
      if (typeof settings?.maxTokens === 'number') setMaxTokens(settings.maxTokens);
    } catch (_error) {
    }

    this.uiModeController.loadSessionUiState();
    this.state.preReviewSidebarCollapsed = this.uiModeController.getSessionBool(SESSION_KEYS.sidebarCollapsed);
    this.uiModeController.setUiMode('main');
    await this._refreshTemplates();
    await this._refreshHistoryList('');
    await this._refreshConnectStatus();
    await this._refreshHotkeyChip();
    await this._renderStatusBarVersion();
    this._renderThemeToggle();

    initModelSelector();
    this._renderAttachmentList();
    this._renderWebSearchToggle();
    this._renderStatusBar();
    this._renderChatView();
    this.uiModeController.setSidebarTab('tools');

    if (this.state.selectedToolId) {
      this._openToolAsNewChat(this.state.selectedToolId);
    }

    this._setupRuntimeEvents();
  }

  /**
   * Teardown registered main-window listeners.
   * @returns {void}
   */
  destroy() {
    this.eventBinder.teardown();
  }
}
