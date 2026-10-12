/**
 * Manages main-window UI mode, session flags, and review-session lifecycle state.
 */
export class UiModeController {
  /**
   * Create one UI mode/session controller.
   * @param {{
   *   state: object,
   *   documentRef?: Document,
   *   windowRef?: Window,
   *   sessionStorageRef?: Storage,
   *   sessionKeys?: {sidebarCollapsed: string, contextCollapsed: string, contextManual: string},
   *   sidebarScrollableIds?: Array<string>,
   *   onReviewReplaceStateChanged?: Function
   * }} deps
   */
  constructor(deps = {}) {
    this.state = deps.state;
    this.documentRef = deps.documentRef || document;
    this.windowRef = deps.windowRef || window;
    this.sessionStorageRef = deps.sessionStorageRef || sessionStorage;
    this.sessionKeys = {
      sidebarCollapsed: deps.sessionKeys?.sidebarCollapsed || 'main.sidebarCollapsed',
      contextCollapsed: deps.sessionKeys?.contextCollapsed || 'main.contextCollapsed',
      contextManual: deps.sessionKeys?.contextManual || 'main.contextManual'
    };
    this.sidebarScrollableIds = Array.isArray(deps.sidebarScrollableIds)
      ? deps.sidebarScrollableIds
      : ['sidebarScrollArea', 'toolsList', 'railHistoryList'];
    this.onReviewReplaceStateChanged = deps.onReviewReplaceStateChanged || (() => {});
  }

  /**
   * Read one session storage boolean.
   * @param {string} key
   * @returns {boolean}
   */
  getSessionBool(key) {
    return this.sessionStorageRef.getItem(key) === 'true';
  }

  /**
   * Persist one session storage boolean.
   * @param {string} key
   * @param {boolean} value
   * @returns {void}
   */
  setSessionBool(key, value) {
    this.sessionStorageRef.setItem(key, value ? 'true' : 'false');
  }

  /**
   * Capture sidebar scroll positions for tracked containers.
   * @returns {Record<string, number>}
   */
  captureSidebarScrollPositions() {
    const positions = {};
    this.sidebarScrollableIds.forEach((id) => {
      const element = this.documentRef.getElementById(id);
      if (!element) return;
      positions[id] = element.scrollTop;
    });
    return positions;
  }

  /**
   * Restore sidebar scroll positions for tracked containers.
   * @param {Record<string, number>} positions
   * @returns {void}
   */
  restoreSidebarScrollPositions(positions) {
    this.sidebarScrollableIds.forEach((id) => {
      const element = this.documentRef.getElementById(id);
      if (!element) return;
      const top = Number(positions?.[id]);
      if (!Number.isFinite(top)) return;
      element.scrollTop = top;
    });
  }

  /**
   * Apply sidebar collapsed state and persist it for this session.
   * @param {boolean} collapsed
   * @returns {void}
   */
  setSidebarCollapsed(collapsed) {
    const sidebar = this.documentRef.getElementById('leftRail');
    if (!sidebar) return;

    const scrollPositions = this.captureSidebarScrollPositions();
    sidebar.dataset.collapsed = collapsed ? 'true' : 'false';
    this.setSessionBool(this.sessionKeys.sidebarCollapsed, collapsed);

    const toggleBtn = this.documentRef.getElementById('sidebarCollapseToggle');
    if (toggleBtn) {
      const title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
      toggleBtn.title = title;
      toggleBtn.setAttribute('aria-label', title);
      toggleBtn.textContent = collapsed ? '>' : '<';
    }

    this.windowRef.requestAnimationFrame(() => {
      this.restoreSidebarScrollPositions(scrollPositions);
    });

    this.windowRef.setTimeout(() => {
      this.restoreSidebarScrollPositions(scrollPositions);
    }, 260);
  }

  /**
   * Apply one sidebar tab selection.
   * @param {'tools'|'history'} tab
   * @returns {void}
   */
  setSidebarTab(tab) {
    this.state.selectedSidebarTab = tab === 'history' ? 'history' : 'tools';

    const toolsBtn = this.documentRef.getElementById('railToolsBtn');
    const historyBtn = this.documentRef.getElementById('railHistoryBtn');
    const toolsPanel = this.documentRef.getElementById('toolsTabPanel');
    const historyPanel = this.documentRef.getElementById('historyTabPanel');

    toolsBtn?.classList.toggle('is-active', this.state.selectedSidebarTab === 'tools');
    historyBtn?.classList.toggle('is-active', this.state.selectedSidebarTab === 'history');
    if (toolsPanel) toolsPanel.hidden = false;
    if (historyPanel) historyPanel.hidden = false;
    if (tab === 'history' && historyPanel) {
      historyPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (tab === 'tools' && toolsPanel) {
      toolsPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  /**
   * Apply one top-level UI mode.
   * @param {'main'|'review-compact'|'review-expanded'} mode
   * @returns {void}
   */
  setUiMode(mode) {
    const nextMode = mode === 'review-expanded' || mode === 'review-compact' ? mode : 'main';
    this.state.uiMode = nextMode;
    this.documentRef.body.dataset.uiMode = nextMode;

    const reviewToggleBtn = this.documentRef.getElementById('reviewModeToggleBtn');
    if (reviewToggleBtn) {
      const inReview = nextMode === 'review-compact' || nextMode === 'review-expanded';
      reviewToggleBtn.hidden = !inReview;
      reviewToggleBtn.textContent = nextMode === 'review-compact' ? 'Expand' : 'Compact';
    }

    if (nextMode === 'review-compact') {
      this.setSidebarCollapsed(true);
    } else if (nextMode === 'review-expanded') {
      this.setSidebarCollapsed(false);
    } else {
      this.setSidebarCollapsed(this.state.preReviewSidebarCollapsed);
    }

    this.onReviewReplaceStateChanged();
  }

  /**
   * Apply one context panel collapsed state.
   * @param {boolean} collapsed
   * @returns {void}
   */
  setContextCollapsed(collapsed) {
    this.state.contextCollapsed = Boolean(collapsed);
    const panel = this.documentRef.getElementById('templateContextPanel');
    if (!panel) return;

    panel.dataset.collapsed = this.state.contextCollapsed ? 'true' : 'false';
    const toggleBtn = this.documentRef.getElementById('templateContextToggleBtn');
    if (toggleBtn) {
      toggleBtn.textContent = this.state.contextCollapsed ? '\u25B8' : '\u25BE';
      const title = this.state.contextCollapsed ? 'Expand context' : 'Collapse context';
      toggleBtn.title = title;
      toggleBtn.setAttribute('aria-label', title);
    }
  }

  /**
   * Toggle context panel collapsed state and persist manual overrides.
   * @param {boolean} manual
   * @returns {void}
   */
  toggleContextPanel(manual) {
    const next = !this.state.contextCollapsed;
    this.setContextCollapsed(next);
    if (!manual) return;

    this.state.hasManualContextOverride = true;
    this.setSessionBool(this.sessionKeys.contextManual, true);
    this.setSessionBool(this.sessionKeys.contextCollapsed, next);
  }

  /**
   * Auto-collapse context panel after first send when no manual override exists.
   * @returns {void}
   */
  maybeAutoCollapseContextPanel() {
    if (this.state.hasManualContextOverride) return;
    this.setContextCollapsed(true);
    this.setSessionBool(this.sessionKeys.contextCollapsed, true);
  }

  /**
   * Load UI session state from session storage.
   * @returns {void}
   */
  loadSessionUiState() {
    const sidebarCollapsed = this.getSessionBool(this.sessionKeys.sidebarCollapsed);
    this.state.hasManualContextOverride = this.getSessionBool(this.sessionKeys.contextManual);
    const storedContextCollapsed = this.getSessionBool(this.sessionKeys.contextCollapsed);
    this.setSidebarCollapsed(sidebarCollapsed);
    this.setContextCollapsed(this.state.hasManualContextOverride ? storedContextCollapsed : false);
  }

  /**
   * Initialize review session flags from one review entry payload.
   * @param {object} payload
   * @returns {void}
   */
  beginReviewSession(payload) {
    this.state.isReviewSession = true;
    this.state.reviewDeferInitialLlmStart = Boolean(payload?.deferInitialLlmStart);
    this.state.reviewAllowReplace = Boolean(payload?.allowReplace);
    this.state.reviewResumeConversationMode = Boolean(payload?.resumeConversation);
    this.state.reviewCapturedText = String(payload?.capturedText || '');
    this.state.reviewInitialTemplateName = String(payload?.templateName || 'Unknown Action');
    this.state.reviewInitialPromptText = '';
    this.state.reviewHasStartedInitialRequest = !this.state.reviewDeferInitialLlmStart;
    this.state.reviewResumeHydrationFailed = false;
    this.state.preReviewSidebarCollapsed = this.getSessionBool(this.sessionKeys.sidebarCollapsed);
  }

  /**
   * Reset review session flags and clear review stream buffers.
   * @returns {void}
   */
  endReviewSession() {
    this.state.resetReviewFlags();
    this.state.detailInitialInputSeed = '';
    this.state.isReviewStreaming = false;
    this.state.pendingAssistantText = '';
    this.state.pendingStatusText = '';
    this.state.pendingRequestMessages = [];
  }
}
