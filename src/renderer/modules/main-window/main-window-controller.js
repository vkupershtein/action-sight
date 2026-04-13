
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
      electronAPI: window.electronAPI
    });
    this.requestSessionService = new RequestSessionService();
    this.streamSessionService = new StreamSessionService();
    this._bindRuntime();
  }

  /**
   * Bind runtime-local functions and expose init handler.
   * @returns {void}
   */
  _bindRuntime() {
    const state = this.state;
    const attachmentService = this.attachmentService;
    const historyConversationService = this.historyConversationService;
    const requestSessionService = this.requestSessionService;
    const streamSessionService = this.streamSessionService;
    const MODAL_PARTIAL_NAMES = ['onboarding', 'settings-modal', 'template-modal', 'catalog-modal'];
    const SESSION_KEY_SIDEBAR_COLLAPSED = 'main.sidebarCollapsed';
    const SESSION_KEY_CONTEXT_COLLAPSED = 'main.contextCollapsed';
    const SESSION_KEY_CONTEXT_MANUAL = 'main.contextManual';
    const SIDEBAR_SCROLLABLE_IDS = ['toolsList', 'railHistoryList'];
    const TOOL_FEATURE_IDS = ['chat', 'screenshot', 'web_search', 'shortcut'];
    
    /**
     * Load and inject modal partial HTML blocks.
     * @returns {Promise<void>}
     */
    async function loadModalPartials() {
      const modalRoot = document.getElementById('modalRoot');
      if (!modalRoot || !window.electronAPI?.getRendererPartial) return;
    
      const fragments = await Promise.all(
        MODAL_PARTIAL_NAMES.map((name) => window.electronAPI.getRendererPartial(name))
      );
      modalRoot.innerHTML = fragments.join('\n');
    }
    
    /**
     * Resolve one template id to a number.
     * @param {unknown} value
     * @returns {number|null}
     */
    function toTemplateId(value) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric <= 0) return null;
      return numeric;
    }
    
    /**
     * Get active selected tool object.
     * @returns {object|null}
     */
    function getSelectedTool() {
      const id = toTemplateId(state.selectedToolId);
      if (!id) return null;
      return state.templates.find((template) => Number(template.id) === id) || null;
    }
    
    /**
     * Normalize one conversation id from interaction row.
     * @param {object} interaction
     * @returns {string}
     */
    function getConversationId(interaction) {
      return historyConversationService.getConversationId(interaction);
    }
    
    /**
     * Normalize turn index from one interaction row.
     * @param {object} interaction
     * @returns {number}
     */
    function getTurnIndex(interaction) {
      return historyConversationService.getTurnIndex(interaction);
    }
    
    /**
     * Compare two interaction rows in one deterministic turn order.
     * @param {object} left
     * @param {object} right
     * @returns {number}
     */
    function compareInteractionTurns(left, right) {
      return historyConversationService.compareInteractionTurns(left, right);
    }
    
    /**
     * Resolve one conversation latest activity timestamp.
     * @param {object|null} latest
     * @returns {number}
     */
    function getConversationLatestTime(latest) {
      return historyConversationService.getConversationLatestTime(latest);
    }
    
    /**
     * Normalize one interaction row for local history upserts.
     * @param {object} interaction
     * @returns {object|null}
     */
    function normalizeHistoryInteraction(interaction) {
      return historyConversationService.normalizeHistoryInteraction(interaction);
    }
    
    /**
     * Sort history conversations by latest activity descending.
     * @returns {void}
     */
    function sortHistoryConversations() {
      state.historyConversations = historyConversationService.buildConversations(
        state.historyConversations.flatMap((conversation) => Array.isArray(conversation?.turns) ? conversation.turns : [])
      );
    }
    
    /**
     * Upsert one interaction row into local conversation history state.
     * @param {object} interaction
     * @returns {boolean}
     */
    function upsertHistoryInteraction(interaction) {
      const upserted = historyConversationService.upsertInteraction(state.historyConversations, interaction);
      if (!upserted.updated) return false;
      state.historyConversations = upserted.conversations;
      return true;
    }
    
    /**
     * Build sorted conversation groups from interaction rows.
     * @param {Array<object>} rows
     * @returns {Array<object>}
     */
    function buildConversations(rows) {
      return historyConversationService.buildConversations(rows);
    }
    
    /**
     * Check whether two dates share the same calendar day.
     * @param {Date} left
     * @param {Date} right
     * @returns {boolean}
     */
    function isSameCalendarDay(left, right) {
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
    function formatHistoryRailTimestamp(value) {
      const timestamp = Date.parse(value || '');
      if (!Number.isFinite(timestamp)) return '';
    
      const date = new Date(timestamp);
      const now = new Date();
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
    
      if (isSameCalendarDay(date, now)) {
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
      if (isSameCalendarDay(date, yesterday)) return 'Yesterday';
    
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
    function normalizeTemplate(template) {
      return {
        ...template,
        id: Number(template.id),
        allowPreSendInput: Boolean(template.allowPreSendInput ?? template.allow_pre_send_input),
        allowScreenshotInput: Boolean(template.allowScreenshotInput ?? template.allow_screenshot_input),
        enableWebSearch: Boolean(template.enableWebSearch ?? template.enable_web_search)
      };
    }
    
    /**
     * Build sidebar tool order with pinned tools first.
     * @returns {Array<object>}
     */
    function getOrderedToolsForSidebar() {
      const pinnedId = Number(state.defaultTemplateId);
      if (!Number.isFinite(pinnedId) || pinnedId <= 0) return [...state.templates];
      const pinnedTools = state.templates.filter((tool) => Number(tool.id) === pinnedId);
      const unpinnedTools = state.templates.filter((tool) => Number(tool.id) !== pinnedId);
      return [...pinnedTools, ...unpinnedTools];
    }
    
    /**
     * Extract display-ready shortcut label for one tool.
     * @param {object} tool
     * @returns {string}
     */
    function getToolShortcutLabel(tool) {
      const hotkey = String(tool?.templateHotkey ?? tool?.template_hotkey ?? '').trim();
      if (!hotkey) return '';
      const formatted = formatHotkeyForDisplay(hotkey).trim();
      if (!formatted) return '';
      const isValid = /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/.test(formatted);
      return isValid ? formatted : '';
    }
    
    /**
     * Normalize one raw feature key into canonical id.
     * @param {unknown} value
     * @returns {string}
     */
    function normalizeToolFeatureId(value) {
      const raw = String(value || '').trim().toLowerCase();
      if (!raw) return '';
      if (raw === 'chat' || raw === 'allowpresendinput' || raw === 'allow_pre_send_input') return 'chat';
      if (raw === 'screenshot' || raw === 'allowscreenshotinput' || raw === 'allow_screenshot_input') return 'screenshot';
      if (raw === 'websearch' || raw === 'web_search' || raw === 'enablewebsearch' || raw === 'enable_web_search') return 'web_search';
      if (raw === 'shortcut' || raw === 'hotkey' || raw === 'templatehotkey' || raw === 'template_hotkey') return 'shortcut';
      return '';
    }
    
    /**
     * Resolve one normalized supported-feature id set from tool metadata.
     * @param {object} tool
     * @returns {Set<string>}
     */
    function getSupportedToolFeatures(tool) {
      const features = new Set();
      if (!tool || typeof tool !== 'object') return features;
    
      const explicitFeatures = Array.isArray(tool.supportedFeatures)
        ? tool.supportedFeatures
        : (Array.isArray(tool.supported_features) ? tool.supported_features : []);
      explicitFeatures.forEach((feature) => {
        const normalized = normalizeToolFeatureId(feature);
        if (normalized) features.add(normalized);
      });
    
      if (Boolean(tool.allowPreSendInput ?? tool.allow_pre_send_input)) features.add('chat');
      if (Boolean(tool.allowScreenshotInput ?? tool.allow_screenshot_input)) features.add('screenshot');
      if (Boolean(tool.enableWebSearch ?? tool.enable_web_search)) features.add('web_search');
      if (getToolShortcutLabel(tool)) features.add('shortcut');
    
      return features;
    }
    
    /**
     * Build feature chips for one tool context panel.
     * @param {object} tool
     * @returns {Array<{label: string, active: boolean}>}
     */
    function buildToolFeatureTags(tool) {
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
     * Create one local message model.
     * @param {string} role
     * @param {string} content
     * @param {string} [timestampIso]
     * @returns {{id: string, role: string, content: string, timestampIso: string}}
     */
    function createChatMessage(role, content, timestampIso = '') {
      return {
        id: `msg-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        role: role === 'assistant' ? 'assistant' : 'user',
        content: typeof content === 'string' ? content : '',
        timestampIso: timestampIso || new Date().toISOString()
      };
    }
    historyConversationService.createChatMessage = createChatMessage;
    
    /**
     * Convert message models into LLM request messages.
     * @param {Array<{role: string, content: string}>} messages
     * @returns {Array<{role: string, content: string}>}
     */
    function toRequestMessages(messages) {
      return (Array.isArray(messages) ? messages : []).map((item) => ({
        role: item?.role === 'assistant' ? 'assistant' : 'user',
        content: String(item?.content || '')
      }));
    }
    
    /**
     * Create random conversation id.
     * @returns {string}
     */
    function createConversationId() {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
      return `conversation-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }
    
    /**
     * Build first-turn prompt from tool template.
     * @param {object} tool
     * @param {string} inputText
     * @returns {string}
     */
    function buildInitialPrompt(tool, inputText) {
      let promptText = replaceInputPlaceholder(tool.prompt || '', inputText || '');
      promptText = replaceParameters(promptText, getTemplateParams(tool.id));
      return promptText;
    }
    
    /**
     * Normalize one message input value.
     * @param {unknown} value
     * @returns {string}
     */
    function normalizeMessageContent(value) {
      return typeof value === 'string' ? value.trim() : '';
    }
    
    /**
     * Build composed initial review input from captured and typed text.
     * @param {string} typedText
     * @returns {string}
     */
    function buildReviewComposedInputText(typedText) {
      const typed = normalizeMessageContent(typedText);
      const captured = normalizeMessageContent(state.reviewCapturedText);
    
      if (state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest) {
        return typed;
      }
    
      if (!captured) return typed;
      if (!typed) return captured;
      return `${captured}\n\n${typed}`;
    }
    
    /**
     * Resolve initial input seed from one persisted turn list.
     * @param {Array<object>} turns
     * @returns {string|null}
     */
    function resolveInitialInputSeedFromTurns(turns) {
      return historyConversationService.resolveInitialInputSeed(turns);
    }
    
    /**
     * Validate review initial-send requirements.
     * @param {object|null} tool
     * @param {string} composedInputText
     * @returns {boolean}
     */
    function canSendInitialReviewPrompt(tool, composedInputText) {
      if (!tool) return false;
      if (!containsInputPlaceholder(tool.prompt || '')) return true;
      if (normalizeMessageContent(composedInputText).length > 0) return true;
      return state.detailAttachments.length > 0;
    }
    
    /**
     * Check whether one tool supports attachment input modes.
     * @param {object|null} tool
     * @returns {boolean}
     */
    function supportsToolAttachments(tool) {
      return attachmentService.supportsToolAttachments(tool);
    }
    
    /**
     * Reserve conversation id and next turn index.
     * @returns {{conversationId: string, turnIndex: number}}
     */
    function reserveNextTurnPayload() {
      if (!state.detailConversationId) {
        state.detailConversationId = createConversationId();
      }
      const nextTurn = Number.isInteger(state.detailTurnIndex) && state.detailTurnIndex > 0 ? state.detailTurnIndex + 1 : 1;
      state.detailTurnIndex = nextTurn;
      return {
        conversationId: state.detailConversationId,
        turnIndex: nextTurn
      };
    }
    
    /**
     * Clone attachment entry models.
     * @param {Array<object>|null} entries
     * @returns {Array<object>}
     */
    function cloneAttachmentEntries(entries) {
      return attachmentService.cloneEntries(entries);
    }
    
    /**
     * Resolve one attachment entry into request payload part.
     * @param {object} entry
     * @returns {Promise<{type: 'image'|'pdf', dataUrl: string, name: string}|null>}
     */
    async function resolveAttachmentEntryToPart(entry) {
      return attachmentService.resolveEntryToPart(entry);
    }
    
    /**
     * Build request attachments from attachment entries.
     * @param {Array<object>} entries
     * @returns {Promise<Array<{type: 'image'|'pdf', dataUrl: string, name: string}>>}
     */
    async function buildAttachmentParts(entries) {
      return attachmentService.buildRequestParts(entries);
    }
    
    /**
     * Convert one selected local file to attachment reference entry.
     * @param {File} file
     * @returns {object|null}
     */
    function readAttachmentFile(file) {
      return attachmentService.normalizeLocalFile(file);
    }
    
    /**
     * Format one timestamp into short time label.
     * @param {string} iso
     * @returns {string}
     */
    function formatTimeLabel(iso) {
      const date = iso ? new Date(iso) : new Date();
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    /**
     * Read one session-storage boolean.
     * @param {string} key
     * @returns {boolean}
     */
    function getSessionBool(key) {
      return sessionStorage.getItem(key) === 'true';
    }
    
    /**
     * Persist one session-storage boolean.
     * @param {string} key
     * @param {boolean} value
     * @returns {void}
     */
    function setSessionBool(key, value) {
      sessionStorage.setItem(key, value ? 'true' : 'false');
    }
    
    /**
     * Capture sidebar list scroll positions by container id.
     * @returns {Record<string, number>}
     */
    function captureSidebarScrollPositions() {
      const positions = {};
      SIDEBAR_SCROLLABLE_IDS.forEach((id) => {
        const element = document.getElementById(id);
        if (!element) return;
        positions[id] = element.scrollTop;
      });
      return positions;
    }
    
    /**
     * Restore sidebar list scroll positions by container id.
     * @param {Record<string, number>} positions
     * @returns {void}
     */
    function restoreSidebarScrollPositions(positions) {
      SIDEBAR_SCROLLABLE_IDS.forEach((id) => {
        const element = document.getElementById(id);
        if (!element) return;
        const top = Number(positions?.[id]);
        if (!Number.isFinite(top)) return;
        element.scrollTop = top;
      });
    }
    
    /**
     * Apply sidebar collapsed state and persist in session.
     * @param {boolean} collapsed
     * @returns {void}
     */
    function setSidebarCollapsed(collapsed) {
      const sidebar = document.getElementById('leftRail');
      if (!sidebar) return;
      const scrollPositions = captureSidebarScrollPositions();
      sidebar.dataset.collapsed = collapsed ? 'true' : 'false';
      setSessionBool(SESSION_KEY_SIDEBAR_COLLAPSED, collapsed);
      const toggleBtn = document.getElementById('sidebarCollapseToggle');
      if (toggleBtn) {
        toggleBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
        toggleBtn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
      }
      requestAnimationFrame(() => {
        restoreSidebarScrollPositions(scrollPositions);
      });
      window.setTimeout(() => {
        restoreSidebarScrollPositions(scrollPositions);
      }, 260);
    }
    
    /**
     * Apply one sidebar tab selection state.
     * @param {'tools'|'history'} tab
     * @returns {void}
     */
    function setSidebarTab(tab) {
      state.selectedSidebarTab = tab === 'history' ? 'history' : 'tools';
    
      const toolsBtn = document.getElementById('railToolsBtn');
      const historyBtn = document.getElementById('railHistoryBtn');
      const toolsPanel = document.getElementById('toolsTabPanel');
      const historyPanel = document.getElementById('historyTabPanel');
    
      toolsBtn?.classList.toggle('is-active', state.selectedSidebarTab === 'tools');
      historyBtn?.classList.toggle('is-active', state.selectedSidebarTab === 'history');
      if (toolsPanel) toolsPanel.hidden = state.selectedSidebarTab !== 'tools';
      if (historyPanel) historyPanel.hidden = state.selectedSidebarTab !== 'history';
    }
    
    /**
     * Resolve whether any active chat stream is in progress.
     * @returns {boolean}
     */
    function isAnyStreaming() {
      return state.isMainStreaming || state.isReviewStreaming;
    }
    
    /**
     * Apply one top-level UI mode.
     * @param {'main'|'review-compact'|'review-expanded'} mode
     * @returns {void}
     */
    function setUiMode(mode) {
      const nextMode = mode === 'review-expanded' || mode === 'review-compact' ? mode : 'main';
      state.uiMode = nextMode;
      document.body.dataset.uiMode = nextMode;
    
      const reviewToggleBtn = document.getElementById('reviewModeToggleBtn');
      if (reviewToggleBtn) {
        const inReview = nextMode === 'review-compact' || nextMode === 'review-expanded';
        reviewToggleBtn.hidden = !inReview;
        reviewToggleBtn.textContent = nextMode === 'review-compact' ? 'Expand' : 'Compact';
      }
    
      if (nextMode === 'review-compact') {
        setSidebarCollapsed(true);
      } else if (nextMode === 'review-expanded') {
        setSidebarCollapsed(false);
      } else {
        setSidebarCollapsed(state.preReviewSidebarCollapsed);
      }
    
      renderReviewReplaceBar();
    }
    
    /**
     * Apply context panel collapsed state.
     * @param {boolean} collapsed
     * @returns {void}
     */
    function setContextCollapsed(collapsed) {
      state.contextCollapsed = Boolean(collapsed);
      const panel = document.getElementById('templateContextPanel');
      if (!panel) return;
      panel.dataset.collapsed = state.contextCollapsed ? 'true' : 'false';
      const toggleBtn = document.getElementById('templateContextToggleBtn');
      if (toggleBtn) {
        toggleBtn.textContent = state.contextCollapsed ? '▸' : '▾';
        toggleBtn.title = state.contextCollapsed ? 'Expand context' : 'Collapse context';
        toggleBtn.setAttribute('aria-label', state.contextCollapsed ? 'Expand context' : 'Collapse context');
      }
    }
    
    /**
     * Toggle context panel collapsed state.
     * @param {boolean} manual
     * @returns {void}
     */
    function toggleContextPanel(manual) {
      const next = !state.contextCollapsed;
      setContextCollapsed(next);
      if (manual) {
        state.hasManualContextOverride = true;
        setSessionBool(SESSION_KEY_CONTEXT_MANUAL, true);
        setSessionBool(SESSION_KEY_CONTEXT_COLLAPSED, next);
      }
    }
    
    /**
     * Auto-collapse context panel after first message when no manual override exists.
     * @returns {void}
     */
    function maybeAutoCollapseContextPanel() {
      if (state.hasManualContextOverride) return;
      setContextCollapsed(true);
      setSessionBool(SESSION_KEY_CONTEXT_COLLAPSED, true);
    }
    
    /**
     * Load persisted UI session states.
     * @returns {void}
     */
    function loadSessionUiState() {
      const sidebarCollapsed = getSessionBool(SESSION_KEY_SIDEBAR_COLLAPSED);
      state.hasManualContextOverride = getSessionBool(SESSION_KEY_CONTEXT_MANUAL);
      const storedContextCollapsed = getSessionBool(SESSION_KEY_CONTEXT_COLLAPSED);
      setSidebarCollapsed(sidebarCollapsed);
      setContextCollapsed(state.hasManualContextOverride ? storedContextCollapsed : false);
    }
    
    /**
     * Render context panel metadata from current tool.
     * @returns {void}
     */
    function renderContextPanel() {
      const tool = getSelectedTool();
      const nameEl = document.getElementById('contextToolName');
      const promptEl = document.getElementById('contextPromptPreview');
      const tagsEl = document.getElementById('contextMetaTags');
      const chipsEl = document.getElementById('contextCollapsedChips');
      if (!nameEl || !promptEl || !tagsEl || !chipsEl) return;
    
      if (!tool) {
        nameEl.textContent = 'Action';
        promptEl.textContent = '';
        tagsEl.innerHTML = '';
        chipsEl.innerHTML = '';
        return;
      }
    
      nameEl.textContent = tool.name;
      promptEl.textContent = String(tool.prompt || '').trim();
      const tags = buildToolFeatureTags(tool);
    
      const renderTag = (tag) => `<span class="template-tag${tag.active ? ' is-active' : ''}">${tag.label}</span>`;
      tagsEl.innerHTML = tags.map(renderTag).join('');
      chipsEl.innerHTML = tags.map(renderTag).join('');
    }
    
    /**
     * Render attachment chips.
     * @returns {void}
     */
    function renderAttachmentList() {
      const listEl = document.getElementById('detailAttachmentList');
      if (!listEl) return;
      listEl.innerHTML = '';
    
      state.detailAttachments.forEach((attachment, index) => {
        const chip = document.createElement('div');
        chip.className = 'attachment-chip';
        chip.innerHTML = `<span>${attachment.type.toUpperCase()}: ${attachment.name}</span><button type="button" aria-label="Remove attachment">×</button>`;
        const removeBtn = chip.querySelector('button');
        removeBtn?.addEventListener('click', () => {
          state.detailAttachments = state.detailAttachments.filter((_, itemIndex) => itemIndex !== index);
          renderAttachmentList();
        });
        listEl.appendChild(chip);
      });
    }
    
    /**
     * Prevent default browser drag/drop behavior.
     * @param {DragEvent} event
     * @returns {void}
     */
    function preventDefaultDragBehavior(event) {
      event.preventDefault();
      event.stopPropagation();
    }
    
    /**
     * Apply drag-active visual state for composer shell.
     * @param {boolean} isActive
     * @returns {void}
     */
    function setComposerDragState(isActive) {
      const composer = document.querySelector('.panel-composer');
      if (!(composer instanceof HTMLElement)) return;
      composer.classList.toggle('is-drag-active', Boolean(isActive));
    }
    
    /**
     * Resolve latest assistant message text from transcript and pending stream buffer.
     * @returns {string}
     */
    function getLatestAssistantMessageText() {
      if (normalizeMessageContent(state.pendingAssistantText)) {
        return String(state.pendingAssistantText || '');
      }
      for (let index = state.detailMessages.length - 1; index >= 0; index -= 1) {
        const message = state.detailMessages[index];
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
    function renderReviewReplaceBar() {
      const button = document.getElementById('reviewReplaceBtn');
      if (!button) return;
    
      const shouldShow = state.isReviewSession && state.reviewAllowReplace;
      button.hidden = !shouldShow;
      if (!shouldShow) return;
    
      const replaceText = normalizeMessageContent(getLatestAssistantMessageText());
      button.disabled = isAnyStreaming() || replaceText.length === 0;
    }
    
    /**
     * Render composer send/stop button state.
     * @returns {void}
     */
    function renderComposerSendButton() {
      const sendBtn = document.getElementById('detailSendBtn');
      if (!sendBtn) return;
    
      const streaming = isAnyStreaming();
      sendBtn.classList.toggle('is-stop', streaming);
      sendBtn.textContent = streaming ? '■' : '↑';
      sendBtn.setAttribute('aria-label', streaming ? 'Stop streaming' : 'Send');
      sendBtn.title = streaming ? 'Stop streaming' : 'Send';
    }
    
    /**
     * Render tools list in sidebar tools tab.
     * @returns {void}
     */
    function renderToolsList() {
      const listEl = document.getElementById('toolsList');
      if (!listEl) return;
    
      if (!state.templates.length) {
        listEl.innerHTML = '<div class="history-item-meta" style="padding:10px 12px;">No actions yet.</div>';
        return;
      }
    
      listEl.innerHTML = '';
      getOrderedToolsForSidebar().forEach((tool) => {
        const toolId = Number(tool.id);
        const isPinned = Number(state.defaultTemplateId) === toolId;
        const isActive = Number(state.selectedToolId) === toolId;
        const shortcutLabel = getToolShortcutLabel(tool);
    
        const item = document.createElement('div');
        item.className = `tool-item${isActive ? ' is-active' : ''}${isPinned ? ' is-pinned' : ''}`;
    
        const left = document.createElement('div');
        left.className = 'tool-item-left';
        const nameEl = document.createElement('div');
        nameEl.className = 'tool-item-name';
        nameEl.textContent = String(tool.name || '');
        left.appendChild(nameEl);
    
        const right = document.createElement('div');
        right.className = 'tool-item-right';
    
        const actionsEl = document.createElement('span');
        actionsEl.className = 'tool-item-actions';
    
        const pinBtn = document.createElement('button');
        pinBtn.className = `tool-item-icon-btn tool-pin-btn ${isPinned ? 'is-pinned' : ''}`.trim();
        pinBtn.type = 'button';
        pinBtn.title = isPinned ? 'Unpin default' : 'Pin as default';
        pinBtn.setAttribute('aria-label', isPinned ? 'Unpin default' : 'Pin as default');
        pinBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 22 12 18.27 5.82 22 7 14.14l-5-4.87 6.91-1.01z"/></svg>';
        actionsEl.appendChild(pinBtn);
    
        const editBtn = document.createElement('button');
        editBtn.className = 'tool-item-icon-btn tool-edit-btn';
        editBtn.type = 'button';
        editBtn.title = 'Edit action';
        editBtn.setAttribute('aria-label', 'Edit action');
        editBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
        actionsEl.appendChild(editBtn);
    
        right.appendChild(actionsEl);
    
        if (shortcutLabel) {
          const shortcutEl = document.createElement('span');
          shortcutEl.className = 'tool-item-shortcut';
          shortcutEl.textContent = shortcutLabel;
          right.appendChild(shortcutEl);
        }
    
        item.appendChild(left);
        item.appendChild(right);
    
        item.addEventListener('click', () => {
          openToolAsNewChat(toolId);
        });
    
        pinBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          void toggleDefaultTemplate(toolId);
        });
    
        editBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          window.dispatchEvent(new CustomEvent('openEditModal', { detail: tool }));
        });
    
        listEl.appendChild(item);
      });
    }
    /**
     * Render history list in sidebar history tab.
     * @returns {void}
     */
    function renderHistoryRail() {
      const listEl = document.getElementById('railHistoryList');
      if (!listEl) return;
    
      if (!state.historyConversations.length) {
        listEl.innerHTML = '<div class="history-item-meta" style="padding:10px 12px;">No chats found.</div>';
        return;
      }
    
      listEl.innerHTML = '';
      state.historyConversations.forEach((conversation) => {
        const item = document.createElement('div');
        item.className = `history-item${conversation.id === state.selectedHistoryConversationId ? ' is-active' : ''}`;
    
        const title = String(conversation?.latest?.template_name || 'Untitled Chat');
        const date = conversation?.latest?.updated_at || conversation?.latest?.created_at || '';
        const dateText = formatHistoryRailTimestamp(date);
        const modelText = String(conversation?.latest?.model || '').trim() || 'Unknown model';
        const metaText = dateText ? `${dateText} · ${modelText}` : modelText;
    
        const infoEl = document.createElement('div');
        infoEl.className = 'history-item-info';
    
        const titleEl = document.createElement('div');
        titleEl.className = 'history-item-title';
        titleEl.textContent = title;
        infoEl.appendChild(titleEl);
    
        const metaEl = document.createElement('div');
        metaEl.className = 'history-item-meta';
        metaEl.textContent = metaText;
        infoEl.appendChild(metaEl);
    
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'history-item-dismiss history-delete-btn';
        deleteBtn.type = 'button';
        deleteBtn.title = 'Delete chat';
        deleteBtn.setAttribute('aria-label', 'Delete chat');
        deleteBtn.textContent = '✕';
    
        item.appendChild(infoEl);
        item.appendChild(deleteBtn);
    
        item.addEventListener('click', () => {
          void openHistoryConversation(conversation.id);
        });
    
        deleteBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          void handleDeleteHistoryConversation(conversation.id, title);
        });
    
        listEl.appendChild(item);
      });
    }
    /**
     * Render web-search toggle state.
     * @returns {void}
     */
    function renderWebSearchToggle() {
      const webBtn = document.getElementById('webSearchToggleBtn');
      if (!webBtn) return;
      webBtn.classList.toggle('is-active', state.chatWebSearchEnabled);
    }
    
    /**
     * Render status bar with tool/chat counts.
     * @returns {void}
     */
    function renderStatusBar() {
      const toolsEl = document.getElementById('statusbarToolsCount');
      const chatsEl = document.getElementById('statusbarChatsCount');
      if (toolsEl) toolsEl.textContent = String(state.templates.length);
      if (chatsEl) chatsEl.textContent = String(state.historyConversations.length);
    }
    
    /**
     * Render footer app version from main process metadata.
     * @returns {Promise<void>}
     */
    async function renderStatusBarVersion() {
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
    function scrollMainChatToBottom() {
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
    function renderChatView() {
      const emptyEl = document.getElementById('emptyState');
      const messagesEl = document.getElementById('chatMessages');
      if (!emptyEl || !messagesEl) return;
    
      const renderMessages = [...state.detailMessages];
      if (isAnyStreaming()) {
        if (state.pendingRequestMessages.length > 0) {
          const lastRequest = state.pendingRequestMessages[state.pendingRequestMessages.length - 1];
          const lastExisting = renderMessages[renderMessages.length - 1];
          if (!lastExisting || lastExisting.content !== lastRequest.content || lastExisting.role !== 'user') {
            renderMessages.push(createChatMessage('user', lastRequest.content));
          }
        }
        if (state.pendingRequestMessages.length > 0 || normalizeMessageContent(state.pendingAssistantText)) {
          renderMessages.push(createChatMessage('assistant', state.pendingAssistantText || '...'));
        }
      }
    
      const hasMessages = renderMessages.length > 0;
      emptyEl.hidden = hasMessages;
      messagesEl.hidden = !hasMessages;
    
      if (!hasMessages) {
        messagesEl.innerHTML = '';
        renderComposerSendButton();
        renderReviewReplaceBar();
        return;
      }
    
      messagesEl.innerHTML = '';
      renderMessages.forEach((message, index) => {
        // Add separator between assistant and user messages
        if (index > 0) {
          const prevMessage = renderMessages[index - 1];
          if (prevMessage?.role === 'assistant' && message.role === 'user') {
            const separator = document.createElement('div');
            separator.className = 'chat-turn-separator';
            messagesEl.appendChild(separator);
          }
        }
        const isEditing = state.activeMessageEditId === message.id;
        const wrapper = document.createElement('div');
        wrapper.className = `chat-msg ${message.role === 'assistant' ? 'assistant' : 'user'}`;
    
        const body = document.createElement('div');
        body.className = 'chat-msg-body';
        if (isEditing) {
          const editor = document.createElement('textarea');
          editor.className = 'chat-msg-editor';
          editor.value = message.content;
          editor.rows = 3;
          editor.dataset.messageId = message.id;
          configureMessageEditor(editor);
          body.appendChild(editor);
        } else {
          const content = document.createElement('div');
          content.className = 'chat-msg-content';
          content.innerHTML = renderMarkdownToSafeHtml(message.content || '');
          body.appendChild(content);
        }
    
        const toolbar = document.createElement('div');
        toolbar.className = 'chat-msg-toolbar';
        toolbar.innerHTML = `
          <button class="msg-toolbar-btn msg-edit-btn" type="button" data-message-id="${message.id}" title="${isEditing ? 'Read mode' : 'Edit mode'}" aria-label="${isEditing ? 'Read mode' : 'Edit mode'}">${isEditing ? '✓' : '✎'}</button>
          <button class="msg-toolbar-btn msg-copy-btn" type="button" data-message-id="${message.id}" title="Copy message" aria-label="Copy message">⧉</button>
          <span class="msg-toolbar-time">${formatTimeLabel(message.timestampIso)}</span>
        `;
    
        wrapper.appendChild(body);
        wrapper.appendChild(toolbar);
        messagesEl.appendChild(wrapper);
      });
    
      renderComposerSendButton();
      renderReviewReplaceBar();
    }
    
    /**
     * Configure one chat message editor for bounded autosize behavior.
     * @param {HTMLTextAreaElement} editor
     * @returns {void}
     */
    function configureMessageEditor(editor) {
      if (!(editor instanceof HTMLTextAreaElement)) return;
      editor.addEventListener('input', () => {
        autoResizeTextarea(editor);
      });
      autoResizeTextarea(editor);
    }
    
    /**
     * Save one edited message and switch it back to read mode.
     * @param {string} messageId
     * @returns {void}
     */
    function commitMessageEdit(messageId) {
      if (!messageId) return;
      const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
      const nextContent = editor instanceof HTMLTextAreaElement ? editor.value : '';
      state.detailMessages = state.detailMessages.map((item) => {
        if (item.id !== messageId) return item;
        return { ...item, content: nextContent };
      });
      state.activeMessageEditId = '';
      renderChatView();
    }
    
    /**
     * Toggle message edit mode for one message.
     * @param {string} messageId
     * @returns {void}
     */
    function toggleMessageEdit(messageId) {
      if (!messageId) return;
      if (state.activeMessageEditId === messageId) {
        commitMessageEdit(messageId);
        return;
      }
      state.activeMessageEditId = messageId;
      renderChatView();
      const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
      if (editor instanceof HTMLTextAreaElement) {
        autoResizeTextarea(editor);
        editor.focus();
        editor.setSelectionRange(editor.value.length, editor.value.length);
      }
    }
    
    /**
     * Copy one message content into clipboard.
     * @param {string} messageId
     * @returns {Promise<void>}
     */
    async function copyMessage(messageId) {
      const message = state.detailMessages.find((item) => item.id === messageId);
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
    function renderParamsPopover() {
      const popover = document.getElementById('paramsPopover');
      const tool = getSelectedTool();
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
    
        select.addEventListener('change', () => {
          const next = getTemplateParams(tool.id);
          next[param.name] = select.value;
          setTemplateParams(tool.id, next);
          if (isAnyStreaming()) return;
          if (state.isReviewSession && state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest) return;
          if (state.detailMessages.length === 0) return;
          void rerunInitialPromptWithUpdatedParams();
        });
    
        row.appendChild(label);
        row.appendChild(select);
        popover.appendChild(row);
      });
    }
    
    /**
     * Rerun initial prompt with current parameter values.
     * @returns {Promise<void>}
     */
    async function rerunInitialPromptWithUpdatedParams() {
      await requestSessionService.rerunInitialWithParams({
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
      });
    }
    
    /**
     * Toggle params popover visibility.
     * @returns {void}
     */
    function toggleParamsPopover() {
      const button = document.getElementById('paramsBtn');
      const popover = document.getElementById('paramsPopover');
      if (!button || !popover) return;
    
      const visible = popover.classList.contains('is-visible');
      if (visible) {
        popover.classList.remove('is-visible');
        return;
      }
    
      renderParamsPopover();
      popover.classList.add('is-visible');
      positionParamsPopover();
    }
    
    /**
     * Close params popover when open.
     * @returns {void}
     */
    function closeParamsPopover() {
      const popover = document.getElementById('paramsPopover');
      if (!popover) return;
      popover.classList.remove('is-visible');
    }
    
    /**
     * Position params popover above and horizontally centered to its trigger button.
     * @returns {void}
     */
    function positionParamsPopover() {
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
    function autoResizeTextarea(textarea) {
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
     * Auto-resize main composer textarea.
     * @param {HTMLTextAreaElement|null} textarea
     * @returns {void}
     */
    function autoResizeComposerInput(textarea) {
      autoResizeTextarea(textarea);
    }
    /**
     * Build messages from persisted turns.
     * @param {Array<object>} turns
     * @returns {Array<object>}
     */
    function buildMessagesFromTurns(turns) {
      return historyConversationService.buildMessagesFromTurns(turns);
    }
    
    /**
     * Reset active chat to new empty state for one tool.
     * @param {number} toolId
     * @returns {void}
     */
    function openToolAsNewChat(toolId) {
      const targetTool = state.templates.find((tool) => Number(tool.id) === Number(toolId));
      if (!targetTool) return;
    
      state.selectedToolId = Number(toolId);
      state.selectedHistoryConversationId = null;
      state.detailConversationId = '';
      state.detailTurnIndex = 0;
      state.detailMessages = [];
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.detailAttachments = [];
      state.detailInitialInputSeed = '';
      state.detailInitialAttachmentsSeed = [];
      state.isMainStreaming = false;
      state.isReviewStreaming = false;
      state.activeMessageEditId = '';
      state.chatWebSearchEnabled = Boolean(targetTool.enableWebSearch);
      closeParamsPopover();
    
      if (!state.hasManualContextOverride) {
        setContextCollapsed(false);
        setSessionBool(SESSION_KEY_CONTEXT_COLLAPSED, false);
      }
    
      setSidebarTab('tools');
      renderToolsList();
      renderHistoryRail();
      renderContextPanel();
      renderAttachmentList();
      renderWebSearchToggle();
      renderStatusBar();
      renderChatView();
    }
    
    /**
     * Open one conversation from history list.
     * @param {string} conversationId
     * @param {{notifyOnError?: boolean, focusComposer?: boolean}} [options]
     * @returns {Promise<boolean>}
     */
    async function openHistoryConversation(conversationId, options = {}) {
      if (!conversationId) return false;
      const notifyOnError = options.notifyOnError !== false;
      const focusComposer = options.focusComposer !== false;
    
      const restored = await historyConversationService.restoreDetailState(conversationId);
      if (!restored.success || !restored.state) {
        if (notifyOnError) {
          showNotification('Unable to open selected chat.', 'error');
        }
        return false;
      }

      const latest = restored.state.latest;
      const templateId = Number(latest?.template_id);
      const tool = state.templates.find((item) => Number(item.id) === templateId);
      if (!tool) {
        if (notifyOnError) {
          showNotification('The original action no longer exists for this chat.', 'error');
        }
        return false;
      }

      state.selectedToolId = templateId;
      state.selectedHistoryConversationId = conversationId;
      state.detailConversationId = restored.state.detailConversationId;
      state.detailTurnIndex = restored.state.detailTurnIndex;
      state.detailMessages = restored.state.detailMessages;
      state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
      state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.detailAttachments = [];
      state.isMainStreaming = false;
      state.isReviewStreaming = false;
      state.activeMessageEditId = '';
      state.chatWebSearchEnabled = Boolean(tool.enableWebSearch);

      maybeAutoCollapseContextPanel();
      setSidebarTab('history');
      renderToolsList();
      renderHistoryRail();
      renderContextPanel();
      renderAttachmentList();
      renderWebSearchToggle();
      renderChatView();
      if (focusComposer) {
        focusDetailComposerInput();
      }
      return true;
    }
    
    /**
     * Restore active detail messages from one persisted conversation when available.
     * @param {string} conversationId
     * @returns {Promise<boolean>}
     */
    async function restoreDetailMessagesFromConversation(conversationId) {
      const id = String(conversationId || '').trim();
      if (!id) return false;
    
      const restored = await historyConversationService.restoreDetailState(id);
      if (!restored.success || !restored.state) {
        return false;
      }

      state.detailConversationId = restored.state.detailConversationId;
      state.detailTurnIndex = restored.state.detailTurnIndex;
      state.detailMessages = restored.state.detailMessages;
      state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
      state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
      return state.detailMessages.length > 0;
    }
    
    /**
     * Focus the main composer input when available.
     * @returns {void}
     */
    function focusDetailComposerInput() {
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
    function resolveRedirectToolId(payload) {
      const templateId = toTemplateId(payload?.templateId);
      if (templateId && state.templates.some((tool) => Number(tool.id) === templateId)) {
        return templateId;
      }
    
      const templateName = String(payload?.templateName || '').trim().toLowerCase();
      if (templateName) {
        const byName = state.templates.find((tool) => String(tool?.name || '').trim().toLowerCase() === templateName);
        if (byName) {
          return Number(byName.id);
        }
      }
    
      return toTemplateId(state.selectedToolId) || toTemplateId(state.templates[0]?.id);
    }
    
    /**
     * Handle main-process request to open one conversation in the main chat surface.
     * @param {{conversationId?: unknown, templateId?: unknown, templateName?: unknown}} payload
     * @returns {Promise<void>}
     */
    async function handleOpenConversationInMain(payload) {
      const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
    
      if (conversationId) {
        const opened = await openHistoryConversation(conversationId, { notifyOnError: false, focusComposer: true });
        if (opened) {
          return;
        }
      }
    
      const fallbackToolId = resolveRedirectToolId(payload);
      if (fallbackToolId) {
        openToolAsNewChat(fallbackToolId);
        focusDetailComposerInput();
      }
    
      showNotification('Unable to open that chat. Opened the related action instead.', 'error');
    }
    
    /**
     * Delete one history conversation.
     * @param {string} conversationId
     * @param {string} title
     * @returns {Promise<void>}
     */
    async function handleDeleteHistoryConversation(conversationId, title) {
      if (!conversationId) return;
      if (!confirm(`Delete chat "${title}"?`)) return;
    
      const result = await window.electronAPI.deleteInteractionConversation(conversationId);
      if (!result?.success) {
        showNotification(result?.error || 'Failed to delete chat.', 'error');
        return;
      }
    
      if (state.selectedHistoryConversationId === conversationId) {
        const fallbackToolId = toTemplateId(state.selectedToolId) || toTemplateId(state.templates[0]?.id);
        if (fallbackToolId) {
          openToolAsNewChat(fallbackToolId);
        }
      }
    
      await refreshHistoryList(state.activeHistoryQuery);
      showNotification('Chat deleted.', 'info');
    }
    
    /**
     * Refresh templates and default pin status.
     * @returns {Promise<void>}
     */
    async function refreshTemplates() {
      const rawTemplates = await window.electronAPI.getTemplates();
      state.templates = (Array.isArray(rawTemplates) ? rawTemplates : []).map(normalizeTemplate);
      const rawDefault = await window.electronAPI.getDefaultTemplateId();
      state.defaultTemplateId = rawDefault ? Number(rawDefault) : null;
    
      const currentStillExists = state.selectedToolId && state.templates.some((tool) => Number(tool.id) === Number(state.selectedToolId));
      if (!currentStillExists) {
        state.selectedToolId = toTemplateId(state.templates[0]?.id);
      }
    
      if (!currentStillExists && state.selectedToolId) {
        openToolAsNewChat(state.selectedToolId);
      } else {
        renderToolsList();
        renderContextPanel();
      }
      renderStatusBar();
    }
    
    /**
     * Toggle default template pin state.
     * @param {number} toolId
     * @returns {Promise<void>}
     */
    async function toggleDefaultTemplate(toolId) {
      const nextId = Number(state.defaultTemplateId) === Number(toolId) ? '' : String(toolId);
      const result = await window.electronAPI.setDefaultTemplateId(nextId);
      if (!result?.success) {
        showNotification(result?.error || 'Failed to update default action.', 'error');
        return;
      }
      state.defaultTemplateId = result.id ? Number(result.id) : null;
      renderToolsList();
    }
    
    /**
     * Refresh history list from recent or search source.
     * @param {string} query
     * @returns {Promise<void>}
     */
    async function refreshHistoryList(query = '') {
      state.activeHistoryQuery = query;
      const normalized = String(query || '').trim();
    
      if (normalized) {
        const result = await window.electronAPI.searchInteractions({ query: normalized, limit: 80, offset: 0 });
        state.historyConversations = buildConversations(Array.isArray(result?.interactions) ? result.interactions : []);
      } else {
        const rows = await window.electronAPI.getInteractions(220);
        state.historyConversations = buildConversations(rows);
      }
    
      renderHistoryRail();
      renderStatusBar();
    }
    
    /**
     * Handle one interaction-created event in main renderer history state.
     * @param {object} interaction
     * @returns {Promise<void>}
     */
    async function handleInteractionCreated(interaction) {
      if (String(state.activeHistoryQuery || '').trim()) {
        await refreshHistoryList(state.activeHistoryQuery);
        return;
      }
    
      if (!upsertHistoryInteraction(interaction)) return;
      renderHistoryRail();
      renderStatusBar();
    }
    
    /**
     * Handle one interaction-updated event in main renderer history state.
     * @param {object} interaction
     * @returns {Promise<void>}
     */
    async function handleInteractionUpdated(interaction) {
      if (String(state.activeHistoryQuery || '').trim()) {
        await refreshHistoryList(state.activeHistoryQuery);
        return;
      }
    
      if (!upsertHistoryInteraction(interaction)) return;
      renderHistoryRail();
      renderStatusBar();
    }
    
    /**
     * Refresh connect status indicator text.
     * @returns {Promise<void>}
     */
    async function refreshConnectStatus() {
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
    function formatHotkeyLabel(hotkey) {
      const value = String(hotkey || '').trim();
      if (!value) return '';
      return formatHotkeyForDisplay(value).trim();
    }
    
    /**
     * Render one empty-state hotkey hint.
     * @param {string} formattedHotkey
     * @returns {void}
     */
    function renderEmptyStateHotkeyHint(formattedHotkey) {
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
    async function refreshHotkeyChip(hotkeyOverride = '') {
      const chip = document.getElementById('hotkeyChip');
      const override = String(hotkeyOverride || '').trim();
      if (!chip) {
        renderEmptyStateHotkeyHint(formatHotkeyLabel(override));
        return;
      }
    
      try {
        const hotkey = override || await window.electronAPI.getHotkey();
        const formattedHotkey = formatHotkeyLabel(hotkey);
        chip.textContent = formattedHotkey;
        chip.hidden = !formattedHotkey;
        renderEmptyStateHotkeyHint(formattedHotkey);
      } catch (_error) {
        chip.hidden = true;
        renderEmptyStateHotkeyHint('');
      }
    }
    
    /**
     * Resolve current app theme from document state.
     * @returns {'light'|'dark'}
     */
    function getCurrentAppTheme() {
      return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    }
    
    /**
     * Render main-header theme toggle button state.
     * @returns {void}
     */
    function renderThemeToggle() {
      const themeToggleBtn = document.getElementById('themeToggleBtn');
      if (!themeToggleBtn) return;
      const currentTheme = getCurrentAppTheme();
      const isDark = currentTheme === 'dark';
      const nextThemeLabel = isDark ? 'light' : 'dark';
      themeToggleBtn.innerHTML = '&#9680;';
      themeToggleBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      themeToggleBtn.title = `Switch to ${nextThemeLabel} mode`;
      themeToggleBtn.setAttribute('aria-label', `Switch to ${nextThemeLabel} mode`);
    }
    
    /**
     * Toggle persisted app theme from main-header control.
     * @returns {Promise<void>}
     */
    async function toggleHeaderTheme() {
      const nextTheme = getCurrentAppTheme() === 'dark' ? 'light' : 'dark';
      try {
        const result = await window.electronAPI.setAppTheme(nextTheme);
        if (!result?.success) {
          showNotification(result?.error || 'Failed to update app theme.', 'error');
          renderThemeToggle();
          return;
        }
        applyThemeToDocument(result.theme || nextTheme);
        renderThemeToggle();
      } catch (error) {
        showNotification(error?.message || 'Failed to update app theme.', 'error');
        renderThemeToggle();
      }
    }
    /**
     * Finalize one streamed assistant turn into transcript state.
     * @param {string} responseText
     * @returns {void}
     */
    function finalizeStreamedTurn(responseText) {
      const timestampIso = new Date().toISOString();
      const nextMessages = [...state.detailMessages];
    
      if (state.pendingRequestMessages.length > 0) {
        if (nextMessages.length === 0) {
          state.pendingRequestMessages.forEach((item) => {
            nextMessages.push(createChatMessage(item.role, item.content, timestampIso));
          });
        } else {
          const lastPending = state.pendingRequestMessages[state.pendingRequestMessages.length - 1];
          const lastExisting = nextMessages[nextMessages.length - 1];
          if (
            !lastExisting
            || lastExisting.role !== lastPending.role
            || lastExisting.content !== lastPending.content
          ) {
            nextMessages.push(createChatMessage(lastPending.role, lastPending.content, timestampIso));
          }
        }
      }
    
      nextMessages.push(createChatMessage('assistant', responseText || '', timestampIso));
      state.detailMessages = nextMessages;
    }
    
    /**
     * Cancel active stream from composer stop button.
     * @returns {Promise<void>}
     */
    async function cancelActiveStreamFromComposer() {
      if (!isAnyStreaming()) return;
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
    async function sendMainDetailMessage() {
      const inputElement = document.getElementById('detailComposerInput');
      await requestSessionService.sendMainMessage({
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
      });
    }
    
    /**
     * Send one deferred initial review prompt.
     * @returns {Promise<void>}
     */
    async function sendReviewInitialMessage() {
      const inputElement = document.getElementById('detailComposerInput');
      await requestSessionService.sendReviewInitialMessage({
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
      });
    }
    
    /**
     * Send one follow-up message during review session.
     * @returns {Promise<void>}
     */
    async function sendReviewFollowupMessage() {
      const inputElement = document.getElementById('detailComposerInput');
      await requestSessionService.sendReviewFollowupMessage({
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
      });
    }
    
    /**
     * Send one message from the shared composer.
     * @returns {Promise<void>}
     */
    async function sendDetailMessage() {
      if (isAnyStreaming()) {
        await cancelActiveStreamFromComposer();
        return;
      }
    
      if (!state.isReviewSession) {
        await sendMainDetailMessage();
        return;
      }
    
      if (state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest) {
        await sendReviewInitialMessage();
        return;
      }
    
      await sendReviewFollowupMessage();
    }
    
    /**
     * Handle main-target stream update event.
     * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
     * @returns {void}
     */
    function handleMainStreamUpdate(payload) {
      streamSessionService.handleUpdate({
        state,
        target: 'main',
        payload,
        renderChatView,
        scrollMainChatToBottom
      });
    }
    
    /**
     * Handle main-target stream completion event.
     * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
     * @returns {void}
     */
    function handleMainStreamComplete(payload) {
      void streamSessionService.handleComplete({
        state,
        target: 'main',
        payload,
        normalizeMessageContent,
        finalizeStreamedTurn,
        maybeAutoCollapseContextPanel,
        renderAttachmentList,
        renderWebSearchToggle,
        renderChatView,
        scrollMainChatToBottom,
        refreshHistoryList
      });
    }
    
    /**
     * Validate one incoming review attachment item.
     * @param {unknown} item
     * @returns {{kind: 'inline', name: string, type: 'image'|'pdf', dataUrl: string}|null}
     */
    function normalizeIncomingReviewAttachment(item) {
      return attachmentService.normalizeIncoming(item);
    }
    
    /**
     * Resolve tool id from one review-mode payload.
     * @param {{templateId?: unknown, templateName?: unknown}} payload
     * @returns {number|null}
     */
    function resolveReviewToolId(payload) {
      const directTemplateId = toTemplateId(payload?.templateId);
      if (directTemplateId && state.templates.some((tool) => Number(tool.id) === directTemplateId)) {
        return directTemplateId;
      }
    
      const templateName = String(payload?.templateName || '').trim().toLowerCase();
      if (templateName) {
        const byName = state.templates.find((tool) => String(tool?.name || '').trim().toLowerCase() === templateName);
        if (byName) return Number(byName.id);
      }
    
      return toTemplateId(state.selectedToolId) || toTemplateId(state.templates[0]?.id);
    }
    
    /**
     * Hydrate one resumed review conversation from persisted history.
     * @param {string} conversationId
     * @returns {Promise<void>}
     */
    async function hydrateReviewResumedConversation(conversationId) {
      state.reviewResumeHydrationFailed = false;
      const restored = await historyConversationService.restoreDetailState(conversationId);
      if (!restored.success || !restored.state) {
        state.reviewResumeHydrationFailed = true;
        state.detailInitialInputSeed = null;
        state.detailInitialAttachmentsSeed = null;
        state.detailMessages = [createChatMessage('assistant', 'Unable to restore this conversation. Select a different chat from history.')];
        state.pendingRequestMessages = [];
        state.pendingAssistantText = '';
        return;
      }

      const templateId = toTemplateId(restored.state.latest?.template_id);
      if (templateId && state.templates.some((tool) => Number(tool.id) === templateId)) {
        state.selectedToolId = templateId;
      }

      state.detailConversationId = restored.state.detailConversationId;
      state.detailTurnIndex = restored.state.detailTurnIndex;
      state.detailMessages = restored.state.detailMessages;
      state.detailInitialInputSeed = restored.state.detailInitialInputSeed;
      state.detailInitialAttachmentsSeed = restored.state.detailInitialAttachmentsSeed;
      state.pendingRequestMessages = [];
      state.pendingAssistantText = '';
      state.reviewHasStartedInitialRequest = true;
    }
    
    /**
     * Enter embedded review session mode from workflow payload.
     * @param {object} payload
     * @returns {Promise<void>}
     */
    async function handleEnterReviewMode(payload) {
      if (!state.templates.length) {
        await refreshTemplates();
      }
    
      const preserveInFlightReviewRequest = Boolean(
        state.isReviewStreaming
        && state.pendingRequestMessages.length > 0
        && !Boolean(payload?.deferInitialLlmStart)
        && !Boolean(payload?.resumeConversation)
      );
      const forceNewConversation = Boolean(payload?.forceNewConversation);
      const reuseCurrentChat = Boolean(payload?.reuseCurrentChat) && !forceNewConversation;
      state.isReviewSession = true;
      state.reviewDeferInitialLlmStart = Boolean(payload?.deferInitialLlmStart);
      state.reviewAllowReplace = Boolean(payload?.allowReplace);
      state.reviewResumeConversationMode = Boolean(payload?.resumeConversation);
      state.reviewCapturedText = String(payload?.capturedText || '');
      state.reviewInitialTemplateName = String(payload?.templateName || 'Unknown Action');
      state.reviewInitialPromptText = '';
      state.reviewHasStartedInitialRequest = !state.reviewDeferInitialLlmStart;
      state.reviewResumeHydrationFailed = false;
      state.detailInitialInputSeed = normalizeMessageContent(state.reviewCapturedText);
      state.preReviewSidebarCollapsed = getSessionBool(SESSION_KEY_SIDEBAR_COLLAPSED);
    
      const toolId = resolveReviewToolId(payload);
      if (toolId) {
        state.selectedToolId = toolId;
      }
      if (forceNewConversation) {
        state.selectedHistoryConversationId = null;
        state.detailConversationId = '';
        state.detailTurnIndex = 0;
        state.detailMessages = [];
      } else if (!reuseCurrentChat) {
        state.selectedHistoryConversationId = null;
        state.detailConversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
        state.detailTurnIndex = Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0 ? payload.turnIndex : 0;
      } else {
        const payloadConversationId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
        if (payloadConversationId) {
          state.detailConversationId = payloadConversationId;
        }
        if (Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0) {
          state.detailTurnIndex = payload.turnIndex;
        }
      }
      state.detailAttachments = (Array.isArray(payload?.initialSelectedAttachments) ? payload.initialSelectedAttachments : [])
        .map((item) => normalizeIncomingReviewAttachment(item))
        .filter((item) => !!item);
      if (forceNewConversation || !reuseCurrentChat) {
        state.detailInitialAttachmentsSeed = cloneAttachmentEntries(state.detailAttachments);
      }
      if (!preserveInFlightReviewRequest) {
        state.pendingRequestMessages = [];
        state.pendingAssistantText = '';
        state.isMainStreaming = false;
        state.isReviewStreaming = false;
      }
      state.activeMessageEditId = '';
      closeParamsPopover();
    
      const tool = getSelectedTool();
      state.chatWebSearchEnabled = Boolean(tool?.enableWebSearch ?? tool?.enable_web_search);
    
      if (!state.hasManualContextOverride) {
        setContextCollapsed(true);
        setSessionBool(SESSION_KEY_CONTEXT_COLLAPSED, true);
      }
    
      setUiMode('review-compact');
      const inputEl = document.getElementById('detailComposerInput');
      if (inputEl instanceof HTMLTextAreaElement) {
        inputEl.value = '';
        autoResizeComposerInput(inputEl);
      }
    
      if (state.reviewResumeConversationMode && state.detailConversationId) {
        await hydrateReviewResumedConversation(state.detailConversationId);
      } else {
        if (forceNewConversation || !reuseCurrentChat) {
          state.detailMessages = [];
        }
        const initialResponseText = normalizeMessageContent(payload?.initialResponseText);
        if (initialResponseText) {
          state.detailMessages.push(createChatMessage('assistant', initialResponseText));
          state.reviewHasStartedInitialRequest = true;
        } else if (!state.reviewDeferInitialLlmStart) {
          state.isReviewStreaming = true;
        }
      }
    
      renderToolsList();
      renderHistoryRail();
      renderContextPanel();
      renderAttachmentList();
      renderWebSearchToggle();
      renderChatView();
      scrollMainChatToBottom();
    
      if (inputEl instanceof HTMLTextAreaElement && state.reviewDeferInitialLlmStart && !state.reviewHasStartedInitialRequest) {
        if (state.reviewCapturedText) {
          inputEl.value = state.reviewCapturedText;
          autoResizeComposerInput(inputEl);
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
    function handleExitReviewMode(payload) {
      state.isReviewSession = false;
      state.reviewDeferInitialLlmStart = false;
      state.reviewHasStartedInitialRequest = false;
      state.reviewAllowReplace = false;
      state.reviewCapturedText = '';
      state.reviewInitialTemplateName = 'Unknown Action';
      state.reviewInitialPromptText = '';
      state.reviewResumeConversationMode = false;
      state.reviewResumeHydrationFailed = false;
      state.detailInitialInputSeed = '';
      state.isReviewStreaming = false;
      state.pendingAssistantText = '';
      state.pendingRequestMessages = [];
    
      const clearChat = Boolean(payload?.clearChat);
      if (clearChat) {
        state.detailConversationId = '';
        state.detailTurnIndex = 0;
        state.detailMessages = [];
        state.detailAttachments = [];
        state.detailInitialAttachmentsSeed = [];
      }
    
      setUiMode('main');
      renderAttachmentList();
      renderWebSearchToggle();
      renderChatView();
    }
    
    /**
     * Toggle compact/expanded review layout.
     * @returns {Promise<void>}
     */
    async function toggleReviewLayoutMode() {
      if (!state.isReviewSession) return;
      const nextMode = state.uiMode === 'review-compact' ? 'review-expanded' : 'review-compact';
      setUiMode(nextMode);
    
      const layout = nextMode === 'review-compact' ? 'compact' : 'expanded';
      await window.electronAPI.setReviewWindowLayout(layout);
    }
    
    /**
     * Handle review-target stream update event.
     * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
     * @returns {void}
     */
    function handleReviewStreamUpdate(payload) {
      streamSessionService.handleUpdate({
        state,
        target: 'review',
        payload,
        renderChatView,
        scrollMainChatToBottom
      });
    }
    
    /**
     * Handle review-target stream completion event.
     * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
     * @returns {void}
     */
    function handleReviewStreamComplete(payload) {
      void streamSessionService.handleComplete({
        state,
        target: 'review',
        payload,
        normalizeMessageContent,
        finalizeStreamedTurn,
        maybeAutoCollapseContextPanel,
        renderAttachmentList,
        renderWebSearchToggle,
        renderChatView,
        scrollMainChatToBottom
      });
    }
    
    /**
     * Build prompt text for background workflow execution.
     * @param {object} template
     * @param {string} capturedText
     * @returns {string}
     */
    function buildPromptText(template, capturedText) {
      let promptText = replaceInputPlaceholder(template.prompt, capturedText);
      promptText = replaceParameters(promptText, getTemplateParams(template.id));
      return promptText;
    }
    
    /**
     * Process one background template-run event.
     * @param {object} data
     * @returns {Promise<void>}
     */
    async function handleProcessTemplateBackground(data) {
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
    
      state.selectedToolId = toTemplateId(template.id) || state.selectedToolId;
      if (forceNewConversation) {
        state.selectedHistoryConversationId = null;
        state.detailConversationId = '';
        state.detailTurnIndex = 0;
        state.detailMessages = [];
      }
      state.pendingRequestMessages = [{ role: 'user', content: buildPromptText(template, capturedText) }];
      state.detailInitialInputSeed = normalizeMessageContent(capturedText);
      state.pendingAssistantText = '';
      state.isReviewStreaming = true;
      state.isMainStreaming = false;
      state.reviewHasStartedInitialRequest = true;
      state.reviewInitialPromptText = state.pendingRequestMessages[0].content;
      state.detailAttachments = initialAttachments
        .map((item) => normalizeIncomingReviewAttachment(item))
        .filter((item) => !!item);
      state.detailInitialAttachmentsSeed = cloneAttachmentEntries(state.detailAttachments);
      renderAttachmentList();
      renderChatView();
      scrollMainChatToBottom();
    
      const settings = await window.electronAPI.getLlmSettings();
      let requestAttachments = [];
      try {
        requestAttachments = await buildAttachmentParts(state.detailAttachments);
      } catch (error) {
        state.isReviewStreaming = false;
        state.pendingRequestMessages = [];
        state.pendingAssistantText = '';
        renderChatView();
        showNotification(error?.message || 'Failed to prepare attachments for background request.', 'error');
        return;
      }
      try {
        await window.electronAPI.requestLlmResponse({
          templateId: template.id,
          templateName: template.name,
          promptText: state.pendingRequestMessages[0].content,
          inputText: capturedText,
          model,
          conversationId: state.detailConversationId || undefined,
          turnIndex: state.detailTurnIndex > 0 ? state.detailTurnIndex + 1 : undefined,
          attachments: requestAttachments,
          enableWebSearch: Boolean(template?.enableWebSearch ?? template?.enable_web_search),
          temperature: settings?.temperature,
          maxTokens: settings?.maxTokens,
          streamTarget: 'review'
        });
      } catch (error) {
        state.isReviewStreaming = false;
        state.pendingRequestMessages = [];
        state.pendingAssistantText = '';
        renderChatView();
        showNotification(error?.message || 'Failed to send background review request.', 'error');
      }
    }
    
    /**
     * Setup composer button and input listeners.
     * @returns {void}
     */
    function setupComposerListeners() {
      const sendBtn = document.getElementById('detailSendBtn');
      const inputEl = document.getElementById('detailComposerInput');
      const addAttachmentBtn = document.getElementById('detailAddAttachmentBtn');
      const attachmentInput = document.getElementById('detailAttachmentInput');
      const webBtn = document.getElementById('webSearchToggleBtn');
      const paramsBtn = document.getElementById('paramsBtn');
      const replaceBtn = document.getElementById('reviewReplaceBtn');
    
      sendBtn?.addEventListener('click', () => {
        void sendDetailMessage();
      });
    
      inputEl?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        void sendDetailMessage();
      });
      inputEl?.addEventListener('input', () => {
        autoResizeComposerInput(inputEl);
      });
    
      addAttachmentBtn?.addEventListener('click', () => {
        if (attachmentInput instanceof HTMLInputElement) attachmentInput.click();
      });
    
      attachmentInput?.addEventListener('change', async (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;
    
        const files = Array.from(input.files || []);
        for (const file of files) {
          const normalized = readAttachmentFile(file);
          if (normalized) state.detailAttachments.push(normalized);
        }
    
        input.value = '';
        renderAttachmentList();
      });
    
      const composer = document.querySelector('.panel-composer');
      composer?.addEventListener('dragenter', (event) => {
        preventDefaultDragBehavior(event);
        state.composerDragDepth += 1;
        setComposerDragState(true);
      });
      composer?.addEventListener('dragover', (event) => {
        preventDefaultDragBehavior(event);
        setComposerDragState(true);
      });
      composer?.addEventListener('dragleave', (event) => {
        preventDefaultDragBehavior(event);
        state.composerDragDepth = Math.max(0, state.composerDragDepth - 1);
        if (state.composerDragDepth === 0) {
          setComposerDragState(false);
        }
      });
      composer?.addEventListener('drop', async (event) => {
        preventDefaultDragBehavior(event);
        state.composerDragDepth = 0;
        setComposerDragState(false);
    
        const files = Array.from(event.dataTransfer?.files || []);
        for (const file of files) {
          const normalized = readAttachmentFile(file);
          if (normalized) state.detailAttachments.push(normalized);
        }
        renderAttachmentList();
      });
    
      webBtn?.addEventListener('click', () => {
        state.chatWebSearchEnabled = !state.chatWebSearchEnabled;
        renderWebSearchToggle();
      });
    
      paramsBtn?.addEventListener('click', () => {
        toggleParamsPopover();
      });
    
      replaceBtn?.addEventListener('click', () => {
        if (!state.isReviewSession || !state.reviewAllowReplace || isAnyStreaming()) return;
        if (state.activeMessageEditId) {
          commitMessageEdit(state.activeMessageEditId);
        }
        const replaceText = getLatestAssistantMessageText();
        if (!normalizeMessageContent(replaceText)) return;
        void window.electronAPI.replaceTextAndClose(replaceText);
      });
    
      autoResizeComposerInput(inputEl);
      renderComposerSendButton();
      renderReviewReplaceBar();
    
      window.addEventListener('resize', () => {
        positionParamsPopover();
      });
    }
    
    /**
     * Setup sidebar and header listeners.
     * @returns {void}
     */
    function setupNavigationListeners() {
      const sidebarCollapseToggle = document.getElementById('sidebarCollapseToggle');
      const railToolsBtn = document.getElementById('railToolsBtn');
      const railHistoryBtn = document.getElementById('railHistoryBtn');
      const historySearchInput = document.getElementById('railHistorySearchInput');
      const settingsBtn = document.getElementById('settingsBtn');
      const connectStatusPill = document.getElementById('connectStatusPill');
      const themeToggleBtn = document.getElementById('themeToggleBtn');
      const reviewModeToggleBtn = document.getElementById('reviewModeToggleBtn');
      const contextToggleBtn = document.getElementById('templateContextToggleBtn');
      const modelPill = document.getElementById('modelPill');
      const modelDropdown = document.getElementById('modelDropdown');
    
      sidebarCollapseToggle?.addEventListener('click', () => {
        const sidebar = document.getElementById('leftRail');
        if (!sidebar) return;
        const collapsed = sidebar.dataset.collapsed === 'true';
        setSidebarCollapsed(!collapsed);
      });
    
      railToolsBtn?.addEventListener('click', () => {
        setSidebarTab('tools');
      });
    
      railHistoryBtn?.addEventListener('click', () => {
        setSidebarTab('history');
      });
    
      historySearchInput?.addEventListener('input', (event) => {
        const value = event.target instanceof HTMLInputElement ? event.target.value : '';
        void refreshHistoryList(value);
      });
    
      settingsBtn?.addEventListener('click', () => {
        void openSettingsModal();
      });
    
      connectStatusPill?.addEventListener('click', () => {
        void openSettingsModal({ section: 'openrouter' });
      });
    
      themeToggleBtn?.addEventListener('click', () => {
        void toggleHeaderTheme();
      });
    
      reviewModeToggleBtn?.addEventListener('click', () => {
        void toggleReviewLayoutMode();
      });
    
      contextToggleBtn?.addEventListener('click', () => {
        toggleContextPanel(true);
      });
    
      // Model Dropdown Toggle
      modelPill?.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!modelDropdown) return;
        const isVisible = modelDropdown.classList.contains('visible');
        modelDropdown.classList.toggle('visible', !isVisible);
      });
    
      // Close model dropdown on outside click
      document.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#modelDropdown') || target.closest('#modelPill')) return;
        const dropdown = document.getElementById('modelDropdown');
        if (dropdown) dropdown.classList.remove('visible');
      });
    
      document.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#paramsPopover') || target.closest('#paramsBtn')) return;
        closeParamsPopover();
      });
    }
    /**
     * Setup chat message action listeners via event delegation.
     * @returns {void}
     */
    function setupChatActionListeners() {
      const chatMessages = document.getElementById('chatMessages');
      if (!chatMessages) return;
    
      chatMessages.addEventListener('click', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
    
        const editBtn = target.closest('.msg-edit-btn');
        if (editBtn instanceof HTMLElement) {
          const messageId = String(editBtn.dataset.messageId || '').trim();
          toggleMessageEdit(messageId);
          return;
        }
    
        const copyBtn = target.closest('.msg-copy-btn');
        if (copyBtn instanceof HTMLElement) {
          const messageId = String(copyBtn.dataset.messageId || '').trim();
          void copyMessage(messageId);
        }
      });
    }
    
    /**
     * Setup onboarding listeners.
     * @returns {void}
     */
    function setupOnboardingListeners() {
      const gotItBtn = document.getElementById('onboardingGotItBtn');
      const closeBtn = document.getElementById('closeOnboardingBtn');
      const openSettingsBtn = document.getElementById('onboardingOpenSettingsBtn');
      const connectBtn = document.getElementById('onboardingConnectOpenRouterBtn');
      const overlay = document.getElementById('onboardingOverlay');
    
      const hideOnboardingOverlay = async () => {
        const dontShow = document.getElementById('dontShowOnboardingAgain');
        if (dontShow instanceof HTMLInputElement && dontShow.checked) {
          await window.electronAPI.setOnboardingSeen(true);
        }
        overlay?.classList.remove('active');
        overlay?.setAttribute('aria-hidden', 'true');
      };
    
      const showOnboardingOverlay = (hotkey) => {
        const hotkeyEl = document.getElementById('onboardingHotkey');
        if (hotkeyEl) hotkeyEl.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : 'your hotkey';
        overlay?.classList.add('active');
        overlay?.setAttribute('aria-hidden', 'false');
      };
    
      gotItBtn?.addEventListener('click', () => { void hideOnboardingOverlay(); });
      closeBtn?.addEventListener('click', () => { void hideOnboardingOverlay(); });
      openSettingsBtn?.addEventListener('click', () => {
        void hideOnboardingOverlay();
        void openSettingsModal({ section: 'openrouter' });
      });
      connectBtn?.addEventListener('click', async () => {
        await hideOnboardingOverlay();
        const result = await window.electronAPI.startOpenRouterOAuth();
        if (!result?.success) showNotification(result?.error || 'OpenRouter login failed.', 'error');
        else showNotification('OpenRouter connected.', 'success');
        await refreshConnectStatus();
      });
    
      overlay?.addEventListener('click', (event) => {
        if (event.target === overlay) void hideOnboardingOverlay();
      });
    
      window.electronAPI.onShowOnboarding(async (payload) => {
        const fallbackHotkey = await window.electronAPI.getHotkey().catch(() => null);
        showOnboardingOverlay(payload?.hotkey || fallbackHotkey);
      });
    }
    
    /**
     * Setup external events from main process and shared modules.
     * @returns {void}
     */
    function setupRuntimeEvents() {
      window.electronAPI.onSelectedTextCaptured((text) => {
        setCurrentSelectedText(text);
        hideNotification();
      });
    
      window.electronAPI.onTextCaptureFailed(() => {
        showNotification('Could not capture selected text. Please try the global hotkey again.', 'error');
      });
    
      window.electronAPI.onProcessTemplateBackground((payload) => {
        void handleProcessTemplateBackground(payload);
      });
    
      window.electronAPI.onMainResponseUpdate?.((payload) => {
        handleMainStreamUpdate(payload);
      });
    
      window.electronAPI.onMainResponseComplete?.((payload) => {
        handleMainStreamComplete(payload);
      });
    
      window.electronAPI.onEnterReviewMode?.((payload) => {
        void handleEnterReviewMode(payload);
      });
    
      window.electronAPI.onExitReviewMode?.((payload) => {
        handleExitReviewMode(payload);
      });
    
      window.electronAPI.onReviewResponseUpdate?.((payload) => {
        handleReviewStreamUpdate(payload);
      });
    
      window.electronAPI.onReviewResponseComplete?.((payload) => {
        handleReviewStreamComplete(payload);
      });
    
      window.electronAPI.onReviewLayoutUpdated?.((payload) => {
        const mode = payload?.mode === 'expanded' ? 'review-expanded' : 'review-compact';
        if (state.isReviewSession) {
          setUiMode(mode);
          renderChatView();
        }
      });
    
      window.electronAPI.onOpenConversationInMain?.((payload) => {
        void handleOpenConversationInMain(payload);
      });
    
      window.electronAPI.onInteractionCreated?.((interaction) => {
        void handleInteractionCreated(interaction);
      });
    
      window.electronAPI.onInteractionUpdated?.((interaction) => {
        void handleInteractionUpdated(interaction);
      });
    
      window.electronAPI.onLlmError((payload) => {
        streamSessionService.handleLlmError({
          state,
          payload,
          showNotification,
          renderChatView
        });
      });
    
      window.electronAPI.onOpenRouterAuthChanged(() => {
        void refreshConnectStatus();
      });
    
      window.electronAPI.onAppThemeChanged?.(() => {
        renderThemeToggle();
      });
    
      window.addEventListener('history-bulk-deleted', () => {
        void refreshHistoryList(state.activeHistoryQuery);
      });
    
      window.addEventListener('history-imported', () => {
        void refreshHistoryList(state.activeHistoryQuery);
      });
    
      window.addEventListener('templates-changed', () => {
        void refreshTemplates();
      });
    
      window.addEventListener('hotkey-updated', (event) => {
        const hotkey = String(event?.detail?.hotkey || '').trim();
        void refreshHotkeyChip(hotkey);
      });
    }
    
    /**
     * Initialize app runtime.
     * @returns {Promise<void>}
     */
    async function init() {
      setupDebugLogging({ label: 'MainWindow' });
      await loadAndApplyTheme();
      subscribeToThemeChanges();
      await loadModalPartials();
    
      setupTemplateModalListeners();
      setupSettingsModalListeners();
      initCatalogModal();
      setupNavigationListeners();
      setupComposerListeners();
      setupChatActionListeners();
      setupOnboardingListeners();
    
      try {
        const settings = await window.electronAPI.getLlmSettings();
        if (settings?.selectedModel) setSelectedModel(settings.selectedModel);
        if (typeof settings?.temperature === 'number') setTemperature(settings.temperature);
        if (typeof settings?.maxTokens === 'number') setMaxTokens(settings.maxTokens);
      } catch (_error) {
      }
    
      loadSessionUiState();
      state.preReviewSidebarCollapsed = getSessionBool(SESSION_KEY_SIDEBAR_COLLAPSED);
      setUiMode('main');
      await refreshTemplates();
      await refreshHistoryList('');
      await refreshConnectStatus();
      await refreshHotkeyChip();
      await renderStatusBarVersion();
      renderThemeToggle();
    
      initModelSelector();
      renderAttachmentList();
      renderWebSearchToggle();
      renderStatusBar();
      renderChatView();
      setSidebarTab('tools');
    
      if (state.selectedToolId) {
        openToolAsNewChat(state.selectedToolId);
      }
    
      setupRuntimeEvents();
    }
    
    
    this.init = init;
  }
}
