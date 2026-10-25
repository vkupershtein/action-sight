/**
 * WorkflowManager - coordinates the new modal-based workflow
 * 
 * Flow:
 * 1. User presses hotkey → show template selector
 * 2. User selects template → process in background
 * 3. Response ready → enter review mode in the main window
 * 4. User chooses action → replace text OR continue in expanded main layout
 */
const { randomUUID } = require('crypto');
const { hasToolCall, stepCountIs } = require('ai');
const { createWebSearchOrchestrator } = require('./web-search-orchestrator');
const { streamChatCompletion, generateChatCompletion } = require('./ai-provider-client');
const { getGlobalTaskModel } = require('./global-settings-manager');
const { createWebPageExtractor } = require('./web-page-extractor');
const { createWebFetchTools } = require('./web-fetch-tool');
const { WebFetchCache } = require('./web-fetch-cache');
const { InteractiveWebCaptureManager } = require('./interactive-web-capture-manager');
const { getOpenRouterApiKey } = require('./openrouter-settings');

class WorkflowManager {
  constructor(mainWindow, db, clipboardManager, screenshotCaptureService = null) {
    this.mainWindow = mainWindow;
    this.db = db;
    this.clipboardManager = clipboardManager;
    this.screenshotCaptureService = screenshotCaptureService;
    this.currentSourceHwnd = null; // Add source window handle tracking
    
    // Modal windows
    this.templateSelectorWindow = null;
    // Loading modal removed (streaming response review covers progress)
    // NOTE: kept as null for legacy references; no window is created.
    this.loadingWindow = null;
    this.reviewModeActive = false;
    this.reviewWindowLayout = 'main';
    this.mainWindowBoundsBeforeReview = null;
    
    // Current workflow state
    this.currentTemplate = null;
    this.currentExecutionMode = 'template';
    this.currentInlineInstruction = '';
    this.currentCapturedText = '';
    this.currentResponse = '';
    this.currentStatusText = '';

    this.currentAbortController = null;
    this.currentResponseCompleted = false;
    this.currentInteractionId = null;
    this.currentConversationId = null;
    this.currentTurnIndex = 0;
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;
    this.deferInitialLlmStart = false;
    this.currentAllowReplace = true;
    this.keepMainWindowVisibleOnClose = false;
    this.currentInitialSelectedAttachments = [];
    this.currentInitialAttachmentParts = [];
    this.responseReviewBootstrap = {};
    this.currentStreamTarget = 'review';
    this.pendingHotkeyInvocationOptions = this.buildInvocationOptions();
    this.currentInvocationOptions = this.buildInvocationOptions();
    this.webSearchOrchestrator = createWebSearchOrchestrator({
      db: this.db
    });
    this.webPageExtractor = createWebPageExtractor();
    this.interactiveWebCaptureManager = new InteractiveWebCaptureManager(this.mainWindow);
    this.webFetchCache = new WebFetchCache();
  }

  /**
   * Set source window handler
   * @param {number} capturedSourceHnwd - Captured source window handler
   */  
  setSourceWindowHandler(capturedSourceHnwd) {
    this.currentSourceHwnd = capturedSourceHnwd;
  }

  /**
   * Retrieve decrypted OpenRouter API key using attached database.
   * @returns {string|null}
   */
  getOpenRouterKey() {
    return getOpenRouterApiKey(this.db);
  }
  
  /**
   * Start the workflow - show template selector
   * @param {string} capturedText - Text captured from clipboard
   * @param {{forceNewConversation?: boolean, reuseCurrentChat?: boolean}} [options]
   */
  startWorkflow(capturedText, options = {}) {
    console.log('[Workflow] Starting workflow with captured text');
    this.currentCapturedText = capturedText;
    this.pendingHotkeyInvocationOptions = this.buildInvocationOptions(options);
    
    // Close any existing modals
    this.closeAllModals();
    
    // Show template selector with captured text
    this.showTemplateSelector(capturedText);
  }
  
  /**
   * Show template selector modal
   * @param {string} capturedText - Captured text to pass to selector
   */
  showTemplateSelector(capturedText) {
    const { BrowserWindow, screen } = require('electron');
    const path = require('path');
    
    if (this.templateSelectorWindow) {
      this.templateSelectorWindow.focus();
      return;
    }
    
    // Get primary display dimensions
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    
    // Window dimensions
    const windowWidth = 700;
    const windowHeight = 520;
    
    this.templateSelectorWindow = new BrowserWindow({
      width: windowWidth,
      height: windowHeight,
      x: Math.floor((width - windowWidth) / 2),
      y: Math.floor((height - windowHeight) / 2),
      frame: false,
      transparent: true,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      icon: process.platform === 'win32' ? path.join(__dirname, '../assets/icon.ico') : undefined,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.js')
      }
    });
    
    // Load the template selector HTML with captured text as parameter
    const encodedText = encodeURIComponent(capturedText);
    this.templateSelectorWindow.loadFile('src/renderer/template-selector.html', {
      query: { text: encodedText }
    });
    
    this.templateSelectorWindow.on('closed', () => {
      this.templateSelectorWindow = null;
    });
    
    console.log('[Workflow] Template selector shown');
  }
  
  /**
   * Handle template selection
   * @param {Object} template - Selected template
   * @param {string} capturedText - Captured text
   * @param {{forceNewConversation?: boolean, reuseCurrentChat?: boolean}} [options]
   * @param {{executionMode?: string, inlineInstruction?: string}} [executionContext]
   */
  onTemplateSelected(template, capturedText, options = {}, executionContext = {}) {
    void this.onTemplateSelectedAsync(template, capturedText, options, executionContext);
  }

  /**
   * Handle template selection and optional screenshot capture asynchronously.
   * @param {Object} template - Selected template
   * @param {string} capturedText - Captured text
   * @param {{forceNewConversation?: boolean, reuseCurrentChat?: boolean}} [options]
   * @param {{executionMode?: string, inlineInstruction?: string}} [executionContext]
   * @returns {Promise<void>}
   */
  async onTemplateSelectedAsync(template, capturedText, options = {}, executionContext = {}) {
    const execution = this.normalizeExecutionContext(executionContext);
    const resolvedTemplate = execution.executionMode === 'inline'
      ? this.buildInlineActionTemplate(execution.inlineInstruction)
      : template;
    if (!resolvedTemplate) {
      console.warn('[Workflow] Template selection is invalid for requested execution mode.');
      this.resetWorkflowState();
      return;
    }

    console.log('[Workflow] Template selected:', resolvedTemplate.name);

    const incomingOptions = this.buildInvocationOptions(options);
    const usePendingHotkeyOptions = !incomingOptions.forceNewConversation && !incomingOptions.reuseCurrentChat;
    this.currentInvocationOptions = usePendingHotkeyOptions
      ? this.pendingHotkeyInvocationOptions
      : incomingOptions;
    this.pendingHotkeyInvocationOptions = this.buildInvocationOptions();

    this.currentTemplate = resolvedTemplate;
    this.currentExecutionMode = execution.executionMode;
    this.currentInlineInstruction = execution.inlineInstruction;
    this.currentCapturedText = capturedText;
    this.deferInitialLlmStart = false;
    this.currentAllowReplace = true;
    this.keepMainWindowVisibleOnClose = false;
    this.currentInitialSelectedAttachments = [];
    this.currentInitialAttachmentParts = [];

    this.closeAllModals();
    const screenshotResult = await this.captureInitialScreenshotForTemplate(resolvedTemplate);
    if (screenshotResult.cancelled) {
      this.resetWorkflowState();
      return;
    }

    this.currentInitialSelectedAttachments = screenshotResult.selectedAttachments;
    this.currentInitialAttachmentParts = screenshotResult.attachmentParts;
    this.deferInitialLlmStart = this.shouldDeferInitialLlmStartWithAttachments(
      resolvedTemplate,
      capturedText,
      this.currentInitialAttachmentParts
    );

    if (this.deferInitialLlmStart) {
      console.log('[Workflow] Template requires pre-send input, opening review before request.');
      this.showResponseReview('', resolvedTemplate.name, {
        deferInitialLlmStart: true,
        initialSelectedAttachments: this.currentInitialSelectedAttachments,
        forceNewConversation: this.currentInvocationOptions.forceNewConversation,
        reuseCurrentChat: this.currentInvocationOptions.reuseCurrentChat
      });
      return;
    }

    this.processInBackground(resolvedTemplate, capturedText, {
      initialAttachments: this.currentInitialAttachmentParts,
      forceNewConversation: this.currentInvocationOptions.forceNewConversation,
      reuseCurrentChat: this.currentInvocationOptions.reuseCurrentChat
    });
  }

  /**
   * Start workflow from main window template card play action.
   * @param {Object} template - Template to run
   */
  startTemplateFromMain(template) {
    void this.startTemplateFromMainAsync(template);
  }

  /**
   * Start workflow from main window template card play action.
   * @param {Object} template - Template to run
   * @returns {Promise<void>}
   */
  async startTemplateFromMainAsync(template) {
    if (!template) return;

    this.abortCurrentRequest('cancelled');
    this.closeAllModals();
    this.resetWorkflowState();

    this.currentTemplate = template;
    this.currentCapturedText = '';
    this.deferInitialLlmStart = true;
    this.currentAllowReplace = false;
    this.keepMainWindowVisibleOnClose = true;
    this.currentSourceHwnd = null;
    this.hideMainWindowToTray();

    const screenshotResult = await this.captureInitialScreenshotForTemplate(template);
    if (screenshotResult.cancelled) {
      this.showMainWindowFromTray();
      this.resetWorkflowState();
      return;
    }

    this.currentInitialSelectedAttachments = screenshotResult.selectedAttachments;
    this.currentInitialAttachmentParts = screenshotResult.attachmentParts;

    this.showResponseReview('', template.name, {
      deferInitialLlmStart: true,
      allowReplace: false,
      initialSelectedAttachments: this.currentInitialSelectedAttachments
    });
  }

  /**
   * Resume an existing conversation from history.
   * @param {string} conversationId - Conversation identifier to restore.
   * @returns {{success: boolean, error?: string}}
   */
  resumeInteractionConversation(conversationId) {
    if (!conversationId || typeof conversationId !== 'string') {
      return { success: false, error: 'Missing conversation id' };
    }

    const turns = this.db.getInteractionsByConversationId(conversationId);
    if (!Array.isArray(turns) || turns.length === 0) {
      return { success: false, error: 'Conversation not found' };
    }

    const latestTurn = turns[turns.length - 1];
    this.abortCurrentRequest('cancelled');
    this.closeAllModals();
    this.resetWorkflowState();

    const templateId = Number(latestTurn?.template_id);
    let restoredTemplate = Number.isFinite(templateId) && templateId > 0
      ? this.db.getTemplate(templateId)
      : null;
    if (!restoredTemplate && latestTurn?.template_name) {
      restoredTemplate = this.db.getTemplateByName(latestTurn.template_name);
    }
    if (!restoredTemplate && (latestTurn?.template_name === 'Inline Action' || !latestTurn?.template_id)) {
      restoredTemplate = {
        id: null,
        name: latestTurn?.template_name || 'Inline Action',
        prompt: '',
        allow_pre_send_input: false,
        allow_screenshot_input: false,
        enable_web_search: false
      };
    }
    if (!restoredTemplate) {
      restoredTemplate = this.db.getTemplateByName('Chat');
    }

    this.currentConversationId = conversationId;
    this.currentTurnIndex = Number.isInteger(latestTurn?.turn_index) && latestTurn.turn_index > 0
      ? latestTurn.turn_index
      : turns.length;
    this.currentTemplate = restoredTemplate || null;
    this.currentExecutionMode = 'template';
    this.currentInlineInstruction = '';
    this.currentCapturedText = '';
    this.currentResponse = typeof latestTurn?.response_text === 'string' ? latestTurn.response_text : '';
    this.currentResponseCompleted = true;
    this.currentAllowReplace = false;
    this.keepMainWindowVisibleOnClose = false;
    this.deferInitialLlmStart = false;

    const resolvedTitle = turns.find((t) => t.title && String(t.title).trim())?.title
      || latestTurn?.title
      || restoredTemplate?.name
      || latestTurn?.template_name
      || 'Resumed Chat';
    const templateName = resolvedTitle;
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.hide();
    }
    this.showResponseReview(this.currentResponse, templateName, {
      deferInitialLlmStart: false,
      allowReplace: false,
      resumeConversation: true
    });

    return { success: true };
  }
  
  /**
   * Handle template selection cancelled
   */
  onTemplateSelectionCancelled() {
    console.log('[Workflow] Template selection cancelled');
    this.pendingHotkeyInvocationOptions = this.buildInvocationOptions();
    
    // Close template selector
    if (this.templateSelectorWindow) {
      this.templateSelectorWindow.close();
      this.templateSelectorWindow = null;
    }
  }

  /**
   * Handle prompt send failure
   * @param {string} error - Error message
   * @param {string} templateName - Name of the template that failed
   */
  onPromptSendFailed(error) {
    console.log('[Workflow] Prompt send failed:', error);
    
    // Show main window with error (restore original size)
    if (this.mainWindow) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore();
      }
      this.mainWindow.show();
      this.mainWindow.focus();
    }

    if (this.reviewModeActive) {
      this.sendToMainWindow('exit-review-mode', { reason: 'prompt-send-failed', clearChat: false });
      this.applyReviewWindowLayout('main');
    }
    
    // Reset workflow state
    this.resetWorkflowState();
  }

  /**
   * Handle loading indicator cancelled (close button clicked)
   */
  onLoadingIndicatorCancelled() {
    console.log('[Workflow] Loading indicator cancelled by user');    
    this.abortCurrentRequest('cancelled');
    this.resetWorkflowState();
  }
  
  /**
   * Process template in background (main window)
   * @param {Object} template - Template to process
   * @param {string} capturedText - Text to process
   * @param {{initialAttachments?: Array<object>, forceNewConversation?: boolean, reuseCurrentChat?: boolean}} [options]
   */
  processInBackground(template, capturedText, options = {}) {
    console.log('[Workflow] Processing in background...');
    const forceNewConversation = Boolean(options?.forceNewConversation);
    const reuseCurrentChat = Boolean(options?.reuseCurrentChat) && !forceNewConversation;

    this.showResponseReview('', template?.name || 'Unknown Template', {
      deferInitialLlmStart: false,
      allowReplace: this.currentAllowReplace,
      initialSelectedAttachments: Array.isArray(options?.initialAttachments)
        ? options.initialAttachments
        : [],
      forceNewConversation,
      reuseCurrentChat
    });

    this.mainWindow.webContents.send('process-template-background', {
      template,
      capturedText,
      initialAttachments: Array.isArray(options?.initialAttachments) ? options.initialAttachments : [],
      executionMode: this.currentExecutionMode,
      inlineTemplate: this.buildInlineTemplatePayload(),
      forceNewConversation,
      reuseCurrentChat
    });
  }
  
  /**
   * Handle response ready
   * @param {string} responseText - Response from chatbot
   */
  onResponseReady(responseText) {
    console.log('[Workflow] Response ready');
    
    this.currentResponse = responseText;
    this.currentStatusText = '';
    this.flushInteraction(true);
    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamUpdate(responseText);
      return;
    }
    if (!this.reviewModeActive) {
      this.showResponseReview(responseText, this.currentTemplate?.name || 'Unknown Template');
      return;
    }

    this.emitReviewStreamUpdate(responseText);
    
  }
  
  /**
   * Handle response update for streaming
   * @param {string} responseText - Partial response from chatbot
   */
  onResponseUpdate(responseText) {    
    this.currentResponse = responseText;
    this.currentResponseCompleted = false;
    this.flushInteraction(false);

    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamUpdate(responseText);
      return;
    }

    if (!this.reviewModeActive) {
      this.showResponseReview(responseText, this.currentTemplate?.name || 'Unknown Template');
      return;
    }

    this.emitReviewStreamUpdate(responseText);
  }

  /**
   * Handle one transient non-answer status update for the active request.
   * @param {string} statusText
   * @returns {void}
   */
  onStatusUpdate(statusText) {
    this.currentStatusText = typeof statusText === 'string' ? statusText : '';

    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamUpdate({ statusText: this.currentStatusText });
      return;
    }

    if (!this.reviewModeActive) {
      this.showResponseReview('', this.currentTemplate?.name || 'Unknown Template');
    }

    this.emitReviewStreamUpdate({ statusText: this.currentStatusText });
  }
  
  /**
   * Handle response completion
   */
  onResponseComplete() {
    console.log('[Workflow] Response completed');
    this.currentResponseCompleted = true;
    this.currentStatusText = '';
    this.flushInteraction(true);

    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamComplete();
      return;
    }

    this.emitReviewStreamComplete();
  }
  
  /**
   * Show response review modal
   * @param {string} responseText - Response text to review
   * @param {string} templateName - Template name
   * @param {{deferInitialLlmStart?: boolean, allowReplace?: boolean, resumeConversation?: boolean, initialSelectedAttachments?: Array<object>, forceNewConversation?: boolean, reuseCurrentChat?: boolean}} [options]
   */
  showResponseReview(responseText, templateName, options = {}) {
    const deferInitialLlmStart = !!(options.deferInitialLlmStart ?? this.deferInitialLlmStart);
    const allowReplace = !!(options.allowReplace ?? this.currentAllowReplace);
    const resumeConversation = !!options.resumeConversation;
    const forceNewConversation = !!(options.forceNewConversation ?? this.currentInvocationOptions.forceNewConversation);
    const reuseCurrentChat = !!(options.reuseCurrentChat ?? this.currentInvocationOptions.reuseCurrentChat) && !forceNewConversation;
    const initialSelectedAttachments = Array.isArray(options.initialSelectedAttachments)
      ? options.initialSelectedAttachments
      : this.currentInitialSelectedAttachments;
    this.responseReviewBootstrap = {
      initialSelectedAttachments
    };

    this.ensureMainWindowVisible();
    this.captureMainWindowBoundsForReview();
    this.applyReviewWindowLayout('compact');

    this.reviewModeActive = true;
    this.reviewWindowLayout = 'compact';

    const payload = {
      executionMode: this.currentExecutionMode,
      inlineTemplate: this.buildInlineTemplatePayload(),
      templateId: this.currentTemplate?.id ?? null,
      templateName: templateName || this.currentTemplate?.name || 'Unknown Template',
      capturedText: this.currentCapturedText || '',
      deferInitialLlmStart,
      allowReplace,
      resumeConversation,
      forceNewConversation,
      reuseCurrentChat,
      conversationId: typeof this.currentConversationId === 'string' ? this.currentConversationId : '',
      turnIndex: Number.isInteger(this.currentTurnIndex) && this.currentTurnIndex > 0 ? this.currentTurnIndex : 0,
      initialResponseText: responseText ?? this.currentResponse ?? '',
      initialSelectedAttachments
    };

    this.sendToMainWindow('enter-review-mode', payload);

    if (this.currentResponseCompleted) {
      this.emitReviewStreamComplete();
    }
  }

  /**
   * Ensure main window is visible and focused.
   * @returns {void}
   */
  ensureMainWindowVisible() {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return;
    }

    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore();
    }
    this.mainWindow.show();
    this.mainWindow.setSkipTaskbar(false);
    this.mainWindow.focus();
  }

  /**
   * Store main-window bounds before entering compact review mode.
   * @returns {void}
   */
  captureMainWindowBoundsForReview() {
    if (this.mainWindowBoundsBeforeReview) {
      return;
    }
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return;
    }

    try {
      this.mainWindowBoundsBeforeReview = this.mainWindow.getBounds();
    } catch {
      this.mainWindowBoundsBeforeReview = null;
    }
  }

  /**
   * Apply one review layout mode to the main window.
   * @param {'compact'|'expanded'|'main'} mode
   * @returns {void}
   */
  applyReviewWindowLayout(mode) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return;
    }

    if (mode === 'compact') {
      const { screen } = require('electron');
      const primaryDisplay = screen.getPrimaryDisplay();
      const { width, height } = primaryDisplay.workAreaSize;
      const windowWidth = 700;
      const windowHeight = 680;

      this.mainWindow.setMinimumSize(620, 560);
      this.mainWindow.setBounds({
        width: windowWidth,
        height: windowHeight,
        x: Math.floor((width - windowWidth) / 2),
        y: Math.floor((height - windowHeight) / 2)
      });
      this.reviewWindowLayout = 'compact';
      return;
    }

    if (mode === 'expanded') {
      this.mainWindow.setMinimumSize(0, 0);
      if (this.mainWindowBoundsBeforeReview) {
        this.mainWindow.setBounds(this.mainWindowBoundsBeforeReview);
      } else {
        this.mainWindow.setSize(1280, 800);
      }
      this.reviewWindowLayout = 'expanded';
      return;
    }

    this.mainWindow.setMinimumSize(0, 0);
    if (this.mainWindowBoundsBeforeReview) {
      this.mainWindow.setBounds(this.mainWindowBoundsBeforeReview);
    }
    this.reviewWindowLayout = 'main';
  }

  /**
   * Send one IPC event to the main renderer.
   * @param {string} eventName
   * @param {object|string|number|boolean|null} payload
   * @returns {void}
   */
  sendToMainWindow(eventName, payload = null) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return;
    }
    const webContents = this.mainWindow.webContents;
    if (!webContents || webContents.isDestroyed()) {
      return;
    }

    const sendEvent = () => {
      if (!webContents || webContents.isDestroyed()) {
        return;
      }
      try {
        webContents.send(eventName, payload);
      } catch (error) {
        console.warn(`[Workflow] Failed to send "${eventName}" to main window:`, error?.message || error);
      }
    };

    if (webContents.isLoadingMainFrame()) {
      webContents.once('did-finish-load', sendEvent);
      return;
    }

    sendEvent();
  }
  
  
  /**
   * Handle replace text and close action
   * @param {string} text - Text to paste
   */
  async onReplaceTextAndClose(text) {
    try {
      console.log('[Workflow] Replace text and close');

      this.mainWindow.hide();
      this.abortCurrentRequest('completed');
      
      // Paste text to original application
      await this.clipboardManager.pasteTextToSourceWindow(text, this.currentSourceHwnd);   

      this.sendToMainWindow('exit-review-mode', { reason: 'replace', clearChat: true });
      this.reviewModeActive = false;
      this.mainWindowBoundsBeforeReview = null;
      
      // Reset workflow state
      this.resetWorkflowState();
    } catch (error) {
      console.error('[Workflow] Error replacing text:', error);
    }

  }
  
  /**
   * Handle open main window action
   * @param {object} [options]
   */
  onOpenMainWindow(options = {}) {
    console.log('[Workflow] Open main window');

    const redirectPayload = this.buildMainConversationRedirectPayload(options);
    this.abortCurrentRequest('completed');

    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      this.resetWorkflowState();
      return;
    }

    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore();
    }
    this.mainWindow.show();
    this.mainWindow.setSkipTaskbar(false);
    this.mainWindow.focus();
    this.applyReviewWindowLayout('main');
    this.reviewModeActive = false;
    this.sendToMainWindow('exit-review-mode', { reason: 'open-main-window', clearChat: false });

    if (redirectPayload) {
      this.emitOpenConversationInMain(redirectPayload);
    }

    this.mainWindowBoundsBeforeReview = null;
    this.resetWorkflowState();
  }

  /**
   * Build conversation-redirect payload for the main window.
   * @param {object} options
   * @returns {{conversationId: string, templateId: number|null, templateName: string}|null}
   */
  buildMainConversationRedirectPayload(options) {
    const source = options && typeof options === 'object' ? options : {};
    const sourceConversationId = typeof source.conversationId === 'string' ? source.conversationId.trim() : '';
    const sourceTemplateName = typeof source.templateName === 'string' ? source.templateName.trim() : '';
    const sourceTemplateId = Number(source.templateId);
    const currentTemplateId = Number(this.currentTemplate?.id);

    const conversationId = sourceConversationId
      || (typeof this.currentConversationId === 'string' ? this.currentConversationId.trim() : '');
    const templateId = Number.isFinite(sourceTemplateId) && sourceTemplateId > 0
      ? sourceTemplateId
      : (Number.isFinite(currentTemplateId) && currentTemplateId > 0 ? currentTemplateId : null);
    const templateName = sourceTemplateName
      || (typeof this.currentTemplate?.name === 'string' ? this.currentTemplate.name.trim() : '');

    if (!conversationId && !templateId && !templateName) {
      return null;
    }

    return {
      conversationId,
      templateId,
      templateName
    };
  }

  /**
   * Emit one main-window chat redirect request.
   * @param {{conversationId: string, templateId: number|null, templateName: string}} payload
   * @returns {void}
   */
  emitOpenConversationInMain(payload) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send('open-conversation-in-main', payload);
  }
  
  /**
   * Close response review without action
   */
  onCloseResponseReview() {
    console.log('[Workflow] Close response review');
    const hasActiveRequest = !!(
      this.currentAbortController &&
      !this.currentAbortController.signal.aborted
    );

    if (hasActiveRequest) {
      this.abortCurrentRequest('cancelled');
    } else if (this.currentInteractionId && this.currentResponseCompleted) {
      this.updateInteraction({ status: 'completed' });
    }

    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setSkipTaskbar(false);
      if (!this.keepMainWindowVisibleOnClose) {
        this.mainWindow.hide();
      }
    }
    this.reviewModeActive = false;
    this.sendToMainWindow('exit-review-mode', { reason: 'close-review', clearChat: false });
    
    // Reset workflow state
    this.mainWindowBoundsBeforeReview = null;
    this.resetWorkflowState();
  }
  
  /**
   * Close all modal windows
   */
  closeAllModals() {
    if (this.templateSelectorWindow) {
      this.templateSelectorWindow.close();
      this.templateSelectorWindow = null;
    }
    if (this.reviewModeActive) {
      this.sendToMainWindow('exit-review-mode', { reason: 'close-all-modals', clearChat: false });
      this.applyReviewWindowLayout('main');
      this.reviewModeActive = false;
      this.mainWindowBoundsBeforeReview = null;
    }
  }

  /**
   * Close response-review window without re-entering close handlers.
   * @returns {void}
   */
  closeResponseReviewWindow() {
    this.sendToMainWindow('exit-review-mode', { reason: 'close-review-window', clearChat: false });
    this.applyReviewWindowLayout('main');
    this.reviewModeActive = false;
    this.mainWindowBoundsBeforeReview = null;
  }
  
  /**
   * Reset workflow state
   */
  resetWorkflowState() {
    this.currentTemplate = null;
    this.currentExecutionMode = 'template';
    this.currentInlineInstruction = '';
    this.currentCapturedText = '';
    this.currentResponse = '';
    this.currentResponseCompleted = false;
    this.currentInteractionId = null;
    this.currentConversationId = null;
    this.currentTurnIndex = 0;
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;
    this.deferInitialLlmStart = false;
    this.currentAllowReplace = true;
    this.keepMainWindowVisibleOnClose = false;
    this.currentSourceHwnd = null;
    this.currentInitialSelectedAttachments = [];
    this.currentInitialAttachmentParts = [];
    this.responseReviewBootstrap = {};
    this.currentStreamTarget = 'review';
    this.pendingHotkeyInvocationOptions = this.buildInvocationOptions();
    this.currentInvocationOptions = this.buildInvocationOptions();
    this.reviewModeActive = false;
    this.reviewWindowLayout = 'main';
    this.mainWindowBoundsBeforeReview = null;
  }
  
  /**
   * Cleanup - close all windows
   */
  cleanup() {
    this.closeAllModals();
    this.resetWorkflowState();
  }

  /**
   * Cancel active streaming but keep response review window open.
   */
  onCancelResponseStreaming() {
    console.log('[Workflow] Cancel response streaming (keep review open)');
    this.abortCurrentRequest('cancelled');

    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamComplete();
      return;
    }
    this.emitReviewStreamComplete();
  }

  /**
   * Return bootstrap payload for response review renderer initialization.
   * @returns {{initialSelectedAttachments: Array<object>}}
   */
  getResponseReviewBootstrap() {
    return {
      initialSelectedAttachments: Array.isArray(this.responseReviewBootstrap?.initialSelectedAttachments)
        ? this.responseReviewBootstrap.initialSelectedAttachments
        : []
    };
  }

  normalizeMessages(messages) {
    if (!Array.isArray(messages)) return [];

    return messages
      .filter((message) => message && typeof message === 'object')
      .map((message) => ({
        role: typeof message.role === 'string' ? message.role : '',
        content: typeof message.content === 'string' ? message.content.trim() : ''
      }))
      .filter((message) => ['system', 'user', 'assistant'].includes(message.role) && message.content.length > 0);
  }

  /**
   * Build request messages for execution when callers omit them.
   * @param {Array<object>} messages
   * @param {string} promptText
   * @returns {Array<{role: string, content: string}>}
   */
  buildExecutionMessages(messages, promptText) {
    const normalizedMessages = this.normalizeMessages(messages);
    if (normalizedMessages.length > 0) {
      return normalizedMessages;
    }

    const normalizedPrompt = typeof promptText === 'string' ? promptText.trim() : '';
    if (!normalizedPrompt) {
      return [];
    }

    return [{ role: 'user', content: normalizedPrompt }];
  }

  /**
   * Get the latest user message from one normalized message list.
   * @param {Array<{role: string, content: string}>} messages
   * @returns {string}
   */
  getLastUserMessage(messages) {
    if (!Array.isArray(messages)) return '';

    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user' && typeof messages[i].content === 'string') {
        return messages[i].content;
      }
    }

    return '';
  }

  /**
   * Start processing the LLM request using a dynamic tool execution loop.
   * @param {object} params - Request options and parameters.
   * @returns {Promise<void>}
   */
  async startLlmRequest({
    templateId,
    templateName,
    promptText,
    messages,
    inputText,
    attachments,
    enableWebSearch,
    enableWebFetch,
    model,
    modelCandidates,
    fallbackModels,
    allowedModels,
    conversationId,
    turnIndex,
    temperature,
    maxTokens,
    streamTarget,
    apiKey,
    onError,
    costQualityTradeoff,
    reasoningEffort
  }) {
    if (this.currentAbortController && !this.currentAbortController.signal.aborted) {
      this.abortCurrentRequest('replaced');
    }

    const executionMessages = this.buildExecutionMessages(messages, promptText);
    const promptFromMessages = this.getLastUserMessage(executionMessages);
    const effectivePromptText = typeof promptText === 'string' && promptText.trim().length > 0
      ? promptText.trim()
      : promptFromMessages;

    if (!effectivePromptText) {
      console.warn('[Workflow] LLM request blocked: empty prompt.');
      if (onError) onError('Prompt is empty.');
      return;
    }

    const isChatGpt = typeof model === 'string' && (model.startsWith('chatgpt:') || model === 'chatgpt');
    if (!apiKey) {
      const missingError = isChatGpt
        ? 'ChatGPT account is not connected.'
        : 'OpenRouter API key is missing.';
      console.warn(`[Workflow] LLM request blocked: ${missingError}`);
      if (onError) onError(missingError);
      return;
    }

    if (!model) {
      console.warn('[Workflow] LLM request blocked: missing model selection.');
      if (onError) onError('Model is not selected.');
      return;
    }

    this.currentResponse = '';
    this.currentStatusText = '';
    this.currentAbortController = new AbortController();
    this.currentResponseCompleted = false;
    this.currentStreamTarget = streamTarget === 'main' ? 'main' : 'review';
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;

    const candidates = Array.isArray(modelCandidates) && modelCandidates.length > 0
      ? (isChatGpt ? [model] : modelCandidates)
      : [model];

    const effectiveConversationId = this.resolveConversationId(conversationId);
    const effectiveTurnIndex = this.resolveTurnIndex({
      conversationId: effectiveConversationId,
      turnIndex
    });

    this.currentConversationId = effectiveConversationId;
    this.currentTurnIndex = effectiveTurnIndex;

    const interaction = this.db.addInteraction({
      conversation_id: effectiveConversationId,
      turn_index: effectiveTurnIndex,
      template_id: templateId ?? null,
      template_name: templateName ?? null,
      model: candidates[0],
      prompt_text: effectivePromptText,
      input_text: inputText ?? null,
      response_text: '',
      status: 'streaming'
    });

    this.currentInteractionId = interaction?.id || null;
    this.broadcastInteraction('interaction-created', interaction);

    const isChatAction = (templateId && this.db?.isChatTemplate?.(templateId)) ||
      (templateName && String(templateName).trim().toLowerCase() === 'chat');
    if (isChatAction && effectiveTurnIndex === 1) {
      this.maybeGenerateChatTitle({
        conversationId: effectiveConversationId,
        promptText: effectivePromptText,
        apiKey,
        activeModel: candidates[0] || null
      });
    }

    if (this.currentStreamTarget === 'review' && !this.reviewModeActive) {
      this.showResponseReview('', interaction?.template_name || templateName || this.currentTemplate?.name || 'Unknown Template');
    }

    let lastError = null;
    let succeeded = false;
    this.currentSources = [];
    const requestState = {
      searchPlan: null,
      webFetchTools: enableWebFetch ? createWebFetchTools({
        extractor: this.webPageExtractor,
        interactiveCaptureManager: this.interactiveWebCaptureManager,
        cache: this.webFetchCache,
        getOpenRouterKey: () => apiKey || this.getOpenRouterKey(),
        getChatGptAccessToken: () => isChatGpt ? apiKey : null,
        model: candidates[0] || null,
        aiProviderClient: this.aiProviderClient,
        onEscalationStart: (reason) => {
          this.onStatusUpdate(`Waiting for page interaction in browser window (${reason || 'consent'})...`);
        }
      }) : null,
      provisionalResponseMessages: []
    };
    const maxSameCandidateRetries = 1;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate) continue;
      let sameCandidateRetryCount = 0;

      while (sameCandidateRetryCount <= maxSameCandidateRetries) {
        if (this.currentAbortController?.signal?.aborted) {
          this.updateInteraction({ status: 'cancelled' });
          this.currentAbortController = null;
          return;
        }

        if (i > 0 || sameCandidateRetryCount > 0) {
          this.resetActiveStreamOutput();
        }

        this.updateInteraction({ model: candidate, status: 'streaming', error: null });

        try {
          let currentMessages = executionMessages;
          let step = 1;
          const maxSteps = 5;
          let stepSucceeded = false;

          while (step <= maxSteps) {
            if (this.currentAbortController?.signal?.aborted) {
              throw new Error('AbortError');
            }

            let currentModel = candidate;
            let currentTools = undefined;
            let currentToolChoice = undefined;
            let currentActiveTools = undefined;
            let currentStopWhen = undefined;
            let currentEnableWebSearch = false;
            let currentWebPluginOptions = null;
            let currentFallbackModels = fallbackModels;
            const isChatGpt = typeof candidate === 'string' && candidate.startsWith('chatgpt:');
            const runningSearchPlanningPass = !isChatGpt
              && Boolean(enableWebSearch)
              && Boolean(this.webSearchOrchestrator)
              && !requestState.searchPlan;

            if (isChatGpt) {
              currentEnableWebSearch = Boolean(enableWebSearch);
              if (requestState.webFetchTools) {
                currentTools = { ...requestState.webFetchTools };
                currentActiveTools = ['fetch_web_page', 'fetch_youtube_transcript'];
                currentStopWhen = stepCountIs(4);
              }
            } else if (runningSearchPlanningPass && this.webSearchOrchestrator) {
              currentFallbackModels = null;
              currentModel = this.webSearchOrchestrator.resolveEvaluationModel({
                selectedModel: candidate
              });
              const toolConfig = this.webSearchOrchestrator.buildToolCallConfig();
              currentTools = toolConfig.tools;
              currentToolChoice = toolConfig.toolChoice;
            } else if (requestState.searchPlan?.shouldSearch && this.webSearchOrchestrator) {
              currentEnableWebSearch = true;
              currentMessages = this.webSearchOrchestrator.buildSearchAugmentedMessages(
                [
                  ...executionMessages,
                  ...(Array.isArray(requestState.provisionalResponseMessages) ? requestState.provisionalResponseMessages : [])
                ],
                requestState.searchPlan.generatedQuery
              );
              currentWebPluginOptions = requestState.searchPlan.generatedQuery
                ? { search_prompt: requestState.searchPlan.generatedQuery }
                : null;
            }

            if (!isChatGpt && runningSearchPlanningPass && requestState.webFetchTools) {
              currentTools = {
                ...(currentTools || {}),
                ...requestState.webFetchTools
              };
              currentActiveTools = ['prepare_web_search_context', 'fetch_web_page', 'fetch_youtube_transcript'];
              currentStopWhen = [hasToolCall('prepare_web_search_context'), stepCountIs(4)];
            } else if (!isChatGpt && !runningSearchPlanningPass && requestState.webFetchTools) {
              currentTools = {
                ...(currentTools || {}),
                ...requestState.webFetchTools
              };
              currentActiveTools = ['fetch_web_page', 'fetch_youtube_transcript'];
              currentStopWhen = stepCountIs(4);
            }

            if (!isChatGpt && currentEnableWebSearch) this.onStatusUpdate('Running web search...');

            const result = await streamChatCompletion({
              apiKey,
              model: currentModel,
              fallbackModels: currentFallbackModels,
              promptText: effectivePromptText,
              messages: currentMessages,
              attachments,
              enableWebSearch: currentEnableWebSearch,
              temperature,
              maxTokens,
              allowedModels,
              webPluginOptions: currentWebPluginOptions,
              tools: currentTools,
              toolChoice: currentToolChoice,
              activeTools: currentActiveTools,
              stopWhen: currentStopWhen,
              signal: this.currentAbortController.signal,
              injectDateSystemMessage: true,
              costQualityTradeoff,
              reasoningEffort,
              traceLabel: this.buildLlmTraceLabel({
                candidate: currentModel,
                loopStep: step,
                enableWebSearch: currentEnableWebSearch || runningSearchPlanningPass,
                enableWebFetch: Boolean(requestState.webFetchTools)
              }),
              onEvent: (event) => {
                this.handleLlmStreamEvent(event);
              },
              onDelta: ({ fullText, model: resolvedModel }) => {
                this.currentResponse = fullText;
                if (resolvedModel) {
                  this.updateInteraction({ model: resolvedModel });
                }
                if (this.currentStatusText) {
                  this.onStatusUpdate('');
                }
                this.onResponseUpdate(fullText);
              }
            });

            const hasToolCalls = this.checkToolCalls(result);
            if (hasToolCalls) {
              const processed = await this.handleToolCalls(result, {
                enableWebSearch,
                candidate
              });

              if (processed.searchPlan) {
                requestState.searchPlan = processed.searchPlan;
                requestState.provisionalResponseMessages = processed.responseMessages;
              }

              if (requestState.searchPlan?.shouldSearch) {
                if (this.currentResponse) {
                  this.currentResponse = '';
                  if (this.currentStreamTarget === 'main') {
                    this.emitMainStreamUpdate('');
                  } else {
                    this.emitReviewStreamUpdate('');
                  }
                }
                step++;
                continue;
              }
            }

            if (typeof result?.text === 'string') {
              this.currentResponse = result.text;
            }

            if (result?.model) {
              this.updateInteraction({ model: result.model });
            }
            succeeded = true;
            stepSucceeded = true;
            break;
          }

          if (stepSucceeded) {
            break;
          }
        } catch (error) {
          if (this.currentAbortController?.signal?.aborted) {
            this.updateInteraction({ status: 'cancelled' });
            this.currentAbortController = null;
            return;
          }

          lastError = error;
          console.warn('[Workflow] LLM attempt failed:', candidate, error?.message || error);
          if (this.shouldRetrySameCandidate(error, sameCandidateRetryCount, maxSameCandidateRetries)) {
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
      if (Array.isArray(this.currentSources) && this.currentSources.length > 0) {
        const unlinkedSources = this.currentSources.filter((s) => !this.currentResponse.includes(s.url));
        if (unlinkedSources.length > 0) {
          const formattedSources = unlinkedSources
            .map((s, idx) => `${idx + 1}. [${s.title || s.url}](${s.url})`)
            .join('\n');
          this.currentResponse = `${this.currentResponse.trim()}\n\n---\n**Sources:**\n${formattedSources}`;
          this.onResponseUpdate(this.currentResponse);
        }
      }
      this.onResponseReady(this.currentResponse);
      this.onResponseComplete();
      this.updateInteraction({ status: 'completed', response_text: this.currentResponse });
    } else {
      const message = lastError?.message || 'OpenRouter request failed';
      this.updateInteraction({ status: 'error', error: message });
      if (onError) onError(message);
    }

    this.currentAbortController = null;
  }

  /**
   * Determine whether the completion result requested any tool calls.
   * @param {object} result - The completion result object.
   * @returns {boolean} True if tool calls are present, false otherwise.
   */
  checkToolCalls(result) {
    if (!result || typeof result !== 'object') {
      return false;
    }
    if (this.webSearchOrchestrator && this.webSearchOrchestrator.shouldRunSearchRequest(result)) {
      return true;
    }
    return false;
  }

  /**
   * Process tool execution and generate the next request context state.
   * @param {object} result - The completion result object containing tool calls and results.
   * @param {object} context - Execution context containing flags and candidates.
   * @returns {Promise<object>} The resolved request overrides or state plan.
   */
  async handleToolCalls(result, context) {
    const state = {};
    if (Boolean(context.enableWebSearch) && this.webSearchOrchestrator) {
      const shouldSearch = this.webSearchOrchestrator.shouldRunSearchRequest(result);
      const generatedQuery = this.webSearchOrchestrator.extractGeneratedQueryFromResult(result);
      const evalModel = this.webSearchOrchestrator.resolveEvaluationModel({
        selectedModel: context.candidate
      });
      state.searchPlan = {
        shouldSearch,
        generatedQuery,
        contextCount: 0,
        evalModel
      };
      state.responseMessages = Array.isArray(result?.responseMessages) ? result.responseMessages : [];
    }
    return state;
  }

  /**
   * Handle one low-level AI stream lifecycle event.
   * @param {object} event
   * @returns {void}
   */
  handleLlmStreamEvent(event) {
    if (!event || typeof event !== 'object') {
      return;
    }

    if (event.type === 'web-search') {
      if (event.active) this.onStatusUpdate('Running web search...');
      else if (this.currentStatusText === 'Running web search...') this.onStatusUpdate('');
      return;
    }

    if (event.type === 'source') {
      const source = event.source;
      if (source && typeof source.url === 'string') {
        const url = source.url.trim();
        try {
          const parsed = new URL(url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            if (!this.currentSources.some((s) => s.url === url)) {
              this.currentSources.push({
                url,
                title: typeof source.title === 'string' ? source.title.trim() : ''
              });
            }
          }
        } catch {
          // Ignore invalid URLs
        }
      }
      return;
    }

    if (event.type === 'reasoning-delta') {
      const reasoningText = typeof event.text === 'string' ? event.text.slice(0, 100) : '';
      this.onStatusUpdate(`Thinking: ${reasoningText || 'working'}...`);
      return;
    }

    if (event.type === 'tool-call') {
      if (event.toolName === 'prepare_web_search_context') {
        this.onStatusUpdate('Preparing web search...');
        return;
      }
      if (event.toolName === 'fetch_web_page') {
        this.onStatusUpdate('Fetching webpage...');
      }
      if (event.toolName === 'fetch_youtube_transcript') {
        this.onStatusUpdate('Fetching YouTube transcript...');
      }
      return;
    }

    if (event.type === 'tool-result') {
      if (event.toolName === 'prepare_web_search_context') {
        this.onStatusUpdate('Preparing web search...');
        return;
      }
      if (event.toolName === 'fetch_web_page') {
        this.onStatusUpdate('Webpage fetched. Preparing answer...');
      }
      if (event.toolName === 'fetch_youtube_transcript') {
        this.onStatusUpdate('YouTube transcript fetched. Preparing answer...');
      }
      return;
    }

    if (event.type === 'status') {
      this.onStatusUpdate(typeof event.statusText === 'string' ? event.statusText : '');
    }
  }

  /**
   * Determine whether one failed candidate attempt should be replayed before fallback.
   * @param {unknown} error
   * @param {number} retryCount
   * @param {number} maxRetries
   * @returns {boolean}
   */
  shouldRetrySameCandidate(error, retryCount, maxRetries) {
    if (retryCount >= maxRetries) {
      return false;
    }

    if (error?.retryable) {
      return true;
    }

    const metadata = error?.metadata;
    const errorType = typeof metadata?.error_type === 'string'
      ? metadata.error_type.trim().toLowerCase()
      : '';
    if (['provider_unavailable', 'provider_overloaded', 'timeout'].includes(errorType)) {
      return true;
    }

    const code = Number(error?.code);
    const normalizedCode = Number.isInteger(code) ? code : null;
    const message = typeof error?.message === 'string' ? error.message.trim().toLowerCase() : '';
    return normalizedCode === 502 && message.includes('stream ended before a terminal response event');
  }

  /**
   * Clear the active streamed output before replaying one request attempt.
   * @returns {void}
   */
  resetActiveStreamOutput() {
    this.currentResponse = '';
    this.currentStatusText = '';
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;
    this.updateInteraction({ response_text: '', status: 'streaming', error: null });

    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamUpdate('');
      this.emitMainStreamUpdate({ statusText: '' });
      return;
    }

    this.emitReviewStreamUpdate('');
    this.emitReviewStreamUpdate({ statusText: '' });
  }

  /**
   * Wait for a fixed delay between retry attempts.
   * @param {number} ms
   * @returns {Promise<void>}
   */
  async delay(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  abortCurrentRequest(reason = 'cancelled') {
    if (this.currentAbortController) {
      try {
        this.currentAbortController.abort();
      } catch {
        // Ignore abort errors
      }
    }

    if (this.currentInteractionId && reason && reason !== 'completed') {
      this.updateInteraction({ status: reason });
    }
  }

  updateInteraction(updates) {
    if (!this.currentInteractionId) return null;
    const updated = this.db.updateInteraction(this.currentInteractionId, updates);
    this.broadcastInteraction('interaction-updated', updated);
    return updated;
  }

  flushInteraction(force) {
    if (!this.currentInteractionId) return;
    const now = Date.now();
    const length = this.currentResponse.length;

    if (!force) {
      const lengthDelta = length - this.lastInteractionLength;
      if (now - this.lastInteractionFlush < 800 && lengthDelta < 200) {
        return;
      }
    }

    this.lastInteractionFlush = now;
    this.lastInteractionLength = length;
    this.updateInteraction({ response_text: this.currentResponse, status: 'streaming' });
  }

  broadcastInteraction(eventName, payload) {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || !payload) return;
    try {
      this.mainWindow.webContents.send(eventName, payload);
    } catch (error) {
      console.warn('[Workflow] Failed to broadcast interaction update:', error?.message || error);
    }
  }

  templateRequiresPreSendInput(template) {
    return !!(
      template?.allowPreSendInput ||
      template?.allow_pre_send_input ||
      template?.allowImageInput ||
      template?.allowPdfInput ||
      template?.allow_image_input ||
      template?.allow_pdf_input
    );
  }

  /**
   * Normalize one selector execution context payload.
   * @param {{executionMode?: string, inlineInstruction?: string}} executionContext
   * @returns {{executionMode: 'template'|'inline', inlineInstruction: string}}
   */
  normalizeExecutionContext(executionContext = {}) {
    const requestedMode = typeof executionContext?.executionMode === 'string'
      ? executionContext.executionMode.trim().toLowerCase()
      : '';
    const inlineInstruction = typeof executionContext?.inlineInstruction === 'string'
      ? executionContext.inlineInstruction.trim()
      : '';

    if (requestedMode === 'inline') {
      return {
        executionMode: 'inline',
        inlineInstruction
      };
    }

    return {
      executionMode: 'template',
      inlineInstruction: ''
    };
  }

  /**
   * Build one wrapped inline-action prompt.
   * @param {string} instruction
   * @returns {string}
   */
  buildInlineActionPrompt(instruction) {
    return [
      'Apply the instruction below to the input text.',
      'Instruction:',
      instruction,
      '',
      'Input text:',
      '{{input}}',
      '',
      'Return only the transformed result.'
    ].join('\n');
  }

  /**
   * Build one transient inline-action template model.
   * @param {string} inlineInstruction
   * @returns {{id: null, name: string, prompt: string, allow_pre_send_input: boolean, allow_screenshot_input: boolean, enable_web_search: boolean}|null}
   */
  buildInlineActionTemplate(inlineInstruction) {
    const normalizedInstruction = typeof inlineInstruction === 'string' ? inlineInstruction.trim() : '';
    if (!normalizedInstruction) {
      return null;
    }

    return {
      id: null,
      name: 'Inline Action',
      prompt: this.buildInlineActionPrompt(normalizedInstruction),
      allow_pre_send_input: false,
      allow_screenshot_input: false,
      enable_web_search: false
    };
  }

  /**
   * Build one renderer-safe inline template payload.
   * @returns {{id: null, name: string, prompt: string, allow_pre_send_input: boolean, allow_screenshot_input: boolean, enable_web_search: boolean}|null}
   */
  buildInlineTemplatePayload() {
    if (this.currentExecutionMode !== 'inline' || !this.currentTemplate) {
      return null;
    }

    return {
      id: null,
      name: String(this.currentTemplate.name || 'Inline Action'),
      prompt: String(this.currentTemplate.prompt || ''),
      allow_pre_send_input: Boolean(this.currentTemplate.allow_pre_send_input),
      allow_screenshot_input: Boolean(this.currentTemplate.allow_screenshot_input),
      enable_web_search: Boolean(this.currentTemplate.enable_web_search)
    };
  }

  /**
   * Capture screenshot selection for templates with screenshot mode enabled.
   * @param {Object} template
   * @returns {Promise<{cancelled: boolean, selectedAttachments: Array<object>, attachmentParts: Array<object>}>}
   */
  async captureInitialScreenshotForTemplate(template) {
    if (!this.screenshotCaptureService) {
      return { cancelled: false, selectedAttachments: [], attachmentParts: [] };
    }

    try {
      return await this.screenshotCaptureService.captureForTemplate(template);
    } catch (error) {
      console.warn('[Workflow] Screenshot capture failed:', error?.message || error);
      return { cancelled: true, selectedAttachments: [], attachmentParts: [] };
    }
  }

  /**
   * Emit streaming update payload to main-window inline chat surface.
   * @param {string} responseText - Current assistant response.
   * @returns {void}
   */
  emitMainStreamUpdate(responseText) {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
    const payload = typeof responseText === 'object' && responseText
      ? responseText
      : { responseText };
    this.mainWindow.webContents.send('main-response-update', {
      ...(Object.prototype.hasOwnProperty.call(payload, 'responseText')
        ? { responseText: typeof payload.responseText === 'string' ? payload.responseText : this.currentResponse || '' }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(payload, 'statusText')
        ? { statusText: typeof payload.statusText === 'string' ? payload.statusText : this.currentStatusText || '' }
        : {}),
      conversationId: this.currentConversationId || '',
      turnIndex: Number.isInteger(this.currentTurnIndex) ? this.currentTurnIndex : 0,
      templateId: this.currentTemplate?.id ?? null
    });
  }

  /**
   * Emit stream completion payload to main-window inline chat surface.
   * @returns {void}
   */
  emitMainStreamComplete() {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send('main-response-complete', {
      responseText: this.currentResponse || '',
      statusText: '',
      conversationId: this.currentConversationId || '',
      turnIndex: Number.isInteger(this.currentTurnIndex) ? this.currentTurnIndex : 0,
      templateId: this.currentTemplate?.id ?? null
    });
  }

  /**
   * Emit streaming update payload to review-mode chat in main window.
   * @param {string} responseText
   * @returns {void}
   */
  emitReviewStreamUpdate(responseText) {
    const payload = typeof responseText === 'object' && responseText
      ? responseText
      : { responseText };
    this.sendToMainWindow('review-response-update', {
      ...(Object.prototype.hasOwnProperty.call(payload, 'responseText')
        ? { responseText: typeof payload.responseText === 'string' ? payload.responseText : this.currentResponse || '' }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(payload, 'statusText')
        ? { statusText: typeof payload.statusText === 'string' ? payload.statusText : this.currentStatusText || '' }
        : {}),
      conversationId: this.currentConversationId || '',
      turnIndex: Number.isInteger(this.currentTurnIndex) ? this.currentTurnIndex : 0,
      templateId: this.currentTemplate?.id ?? null
    });
  }

  /**
   * Emit review stream completion payload to main renderer.
   * @returns {void}
   */
  emitReviewStreamComplete() {
    this.sendToMainWindow('review-response-complete', {
      responseText: this.currentResponse || '',
      statusText: '',
      conversationId: this.currentConversationId || '',
      turnIndex: Number.isInteger(this.currentTurnIndex) ? this.currentTurnIndex : 0,
      templateId: this.currentTemplate?.id ?? null
    });
  }

  /**
   * Update review window layout mode.
   * @param {'compact'|'expanded'} mode
   * @returns {{success: boolean, mode: string}}
   */
  setReviewWindowLayout(mode) {
    const resolvedMode = mode === 'expanded' ? 'expanded' : 'compact';
    if (!this.reviewModeActive) {
      return { success: false, mode: this.reviewWindowLayout };
    }

    this.applyReviewWindowLayout(resolvedMode);
    this.sendToMainWindow('review-layout-updated', { mode: resolvedMode });
    return { success: true, mode: resolvedMode };
  }

  hasCapturedInput(capturedText) {
    return typeof capturedText === 'string' && capturedText.trim().length > 0;
  }

  shouldDeferInitialLlmStart(template, capturedText) {
    if (this.templateRequiresPreSendInput(template)) {
      return true;
    }

    return !this.hasCapturedInput(capturedText);
  }

  /**
   * Resolve defer behavior when attachments are captured before first send.
   * @param {Object} template
   * @param {string} capturedText
   * @param {Array<object>} attachmentParts
   * @returns {boolean}
   */
  shouldDeferInitialLlmStartWithAttachments(template, capturedText, attachmentParts) {
    if (this.templateRequiresPreSendInput(template)) {
      return true;
    }

    if (this.hasCapturedInput(capturedText)) {
      return false;
    }

    if (Array.isArray(attachmentParts) && attachmentParts.length > 0) {
      return false;
    }

    return true;
  }

  /**
   * Normalize one invocation options object.
   * @param {object} options
   * @returns {{forceNewConversation: boolean, reuseCurrentChat: boolean}}
   */
  buildInvocationOptions(options = {}) {
    const forceNewConversation = Boolean(options?.forceNewConversation);
    const reuseCurrentChat = Boolean(options?.reuseCurrentChat) && !forceNewConversation;
    return { forceNewConversation, reuseCurrentChat };
  }

  resolveConversationId(conversationId) {
    if (typeof conversationId === 'string' && conversationId.trim().length > 0) {
      return conversationId.trim();
    }

    if (typeof this.currentConversationId === 'string' && this.currentConversationId.trim().length > 0) {
      return this.currentConversationId;
    }

    if (typeof randomUUID === 'function') {
      return randomUUID();
    }

    return `conversation-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  resolveTurnIndex({ conversationId, turnIndex }) {
    if (Number.isInteger(turnIndex) && turnIndex > 0) {
      return turnIndex;
    }

    if (
      conversationId &&
      this.currentConversationId &&
      conversationId === this.currentConversationId &&
      Number.isInteger(this.currentTurnIndex) &&
      this.currentTurnIndex > 0
    ) {
      return this.currentTurnIndex + 1;
    }

    return 1;
  }

  /**
   * Build one readable trace label for AI request logging.
   * @param {{candidate: string, loopStep: number, enableWebSearch: boolean, enableWebFetch: boolean}} params
   * @returns {string}
   */
  buildLlmTraceLabel({ candidate, loopStep, enableWebSearch, enableWebFetch }) {
    const conversation = typeof this.currentConversationId === 'string' && this.currentConversationId.trim().length > 0
      ? this.currentConversationId.trim()
      : 'unknown';
    const turn = Number.isInteger(this.currentTurnIndex) && this.currentTurnIndex > 0
      ? this.currentTurnIndex
      : 0;
    const model = typeof candidate === 'string' && candidate.trim().length > 0
      ? candidate.trim()
      : 'unknown';
    const features = [
      enableWebSearch ? 'web-search' : null,
      enableWebFetch ? 'web-fetch' : null
    ].filter(Boolean).join('+') || 'base';
    return `conv=${conversation} turn=${turn} model=${model} pass=${loopStep} features=${features}`;
  }

  /**
   * Hide main window into tray.
   * @returns {void}
   */
  hideMainWindowToTray() {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return;
    }

    this.mainWindow.hide();
  }

  /**
   * Restore main window from tray and focus it.
   * @returns {void}
   */
  showMainWindowFromTray() {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return;
    }

    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore();
    }
    this.mainWindow.show();
    this.mainWindow.setSkipTaskbar(false);
    this.mainWindow.focus();
  }

  /**
   * Resolve electron app userData directory path.
   * @returns {string}
   */
  getUserDataPath() {
    try {
      const { app } = require('electron');
      if (app && typeof app.getPath === 'function') {
        return app.getPath('userData');
      }
    } catch {
      // Fallback for non-electron environment
    }
    return process.cwd();
  }

  /**
   * Sanitize a raw generated chat title into clean plain text.
   * @param {string} rawTitle
   * @returns {string}
   */
  sanitizeGeneratedTitle(rawTitle) {
    if (!rawTitle || typeof rawTitle !== 'string') return '';
    let text = rawTitle.trim();
    text = text.replace(/^["'`“”«»]+|["'`“”«»]+$/g, '').trim();
    text = text.replace(/^(title\s*:\s*)/i, '').trim();
    text = text.replace(/^["'`“”«»]+|["'`“”«»]+$/g, '').trim();
    text = text.replace(/[*_~`]/g, '');
    text = text.replace(/\s+/g, ' ').trim();
    return text;
  }

  /**
   * Build a bounded fallback title from the opening prompt text.
   * @param {string} promptText
   * @returns {string}
   */
  buildPromptFallbackTitle(promptText) {
    if (!promptText || typeof promptText !== 'string') return '';
    const words = promptText.trim().replace(/\s+/g, ' ').split(' ').slice(0, 5);
    const candidate = words.join(' ');
    return this.sanitizeGeneratedTitle(candidate.length > 40 ? `${candidate.slice(0, 37)}...` : candidate);
  }

  /**
   * Asynchronously generate a chat title for turn 1 of a Chat conversation.
   * @param {{conversationId: string, promptText: string, apiKey?: string, activeModel?: string}} params
   * @returns {Promise<void>}
   */
  async maybeGenerateChatTitle({ conversationId, promptText, apiKey, activeModel }) {
    if (!conversationId || !promptText || typeof promptText !== 'string' || !promptText.trim()) {
      return;
    }

    const isChatGpt = typeof activeModel === 'string' && activeModel.startsWith('chatgpt:');
    let titleModel = null;
    let chatGptAccessToken = null;

    if (isChatGpt) {
      chatGptAccessToken = typeof this.getChatGptAccessToken === 'function'
        ? await this.getChatGptAccessToken().catch(() => null)
        : null;
      if (!chatGptAccessToken) {
        const fallback = this.buildPromptFallbackTitle(promptText);
        if (fallback) {
          const updated = this.db?.updateConversationTitle?.(conversationId, fallback);
          if (Array.isArray(updated)) {
            for (const item of updated) this.broadcastInteraction('interaction-updated', item);
          }
        }
        return;
      }
      titleModel = activeModel;
    } else {
      const userDataPath = this.getUserDataPath();
      titleModel = getGlobalTaskModel(userDataPath, 'title_generation');
      if (!titleModel || typeof titleModel !== 'string' || !titleModel.trim()) {
        return;
      }
    }

    const effectiveApiKey = isChatGpt ? chatGptAccessToken : (apiKey || this.getOpenRouterKey());
    if (!isChatGpt && !effectiveApiKey) {
      return;
    }

    const generateFn = this.aiProviderClient?.generateChatCompletion || generateChatCompletion;

    Promise.resolve().then(async () => {
      try {
        const result = await generateFn({
          apiKey: effectiveApiKey,
          model: titleModel,
          messages: [
            {
              role: 'system',
              content: 'You are a chat title generator. Generate a concise, clear title (3 to 6 words) for the user conversation based on their prompt. Respond ONLY with the title text, with no quotation marks, markdown, or prefixes like "Title:".'
            },
            {
              role: 'user',
              content: promptText.trim()
            }
          ]
        });

        const rawTitle = typeof result?.text === 'string' ? result.text.trim() : '';
        const cleanTitle = this.sanitizeGeneratedTitle(rawTitle);

        if (cleanTitle && cleanTitle.length > 0) {
          const updatedInteractions = this.db?.updateConversationTitle?.(conversationId, cleanTitle);
          if (Array.isArray(updatedInteractions) && updatedInteractions.length > 0) {
            for (const updated of updatedInteractions) {
              this.broadcastInteraction('interaction-updated', updated);
            }
          }
        }
      } catch {
        if (isChatGpt) {
          const fallback = this.buildPromptFallbackTitle(promptText);
          if (fallback) {
            const updatedInteractions = this.db?.updateConversationTitle?.(conversationId, fallback);
            if (Array.isArray(updatedInteractions) && updatedInteractions.length > 0) {
              for (const updated of updatedInteractions) {
                this.broadcastInteraction('interaction-updated', updated);
              }
            }
          }
        }
        // OpenRouter keeps default 'Chat' title on error per specifications
      }
    });
  }
}

module.exports = WorkflowManager;
