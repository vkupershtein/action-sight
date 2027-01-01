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
const { buildPromptFallbackTitle } = require('../dist/electron/electron/ai-execution');
const { serializeStoredAttachments } = require('../dist/electron/src/shared/attachments');
const { serializeTurnUsage } = require('../dist/electron/src/shared/token-usage');
const { serializeToolActivity } = require('../dist/electron/src/shared/tool-runtime');

class WorkflowManager {
  constructor(
    mainWindow,
    db,
    clipboardManager,
    screenshotCaptureService = null,
    aiExecutionEngine = null,
    attachmentManager = null
  ) {
    this.mainWindow = mainWindow;
    this.db = db;
    this.clipboardManager = clipboardManager;
    this.screenshotCaptureService = screenshotCaptureService;
    this.aiExecutionEngine = aiExecutionEngine;
    this.attachmentManager = attachmentManager;
    this.currentSourceHwnd = null;

    this.templateSelectorWindow = null;
    this.loadingWindow = null;
    this.reviewModeActive = false;
    this.reviewWindowLayout = 'main';
    this.mainWindowBoundsBeforeReview = null;

    this.currentTemplate = null;
    this.currentExecutionMode = 'template';
    this.currentInlineInstruction = '';
    this.currentCapturedText = '';
    this.currentResponse = '';
    this.currentStatusText = '';

    this.currentResponseCompleted = false;
    this.currentInteractionId = null;
    this.currentRegenerateRollback = null;
    this.currentConversationId = null;
    this.currentTurnIndex = 0;
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;
    this.deferInitialLlmStart = false;
    this.currentAllowReplace = true;
    this.keepMainWindowVisibleOnClose = false;
    this.currentInitialSelectedAttachments = [];
    this.currentInitialAttachmentParts = [];
    this.currentTurnAttachments = [];
    this.currentTurnToolActivity = [];
    this.responseReviewBootstrap = {};
    this.currentStreamTarget = 'review';
    this.pendingHotkeyInvocationOptions = this.buildInvocationOptions();
    this.currentInvocationOptions = this.buildInvocationOptions();
    this.titleGenerationInFlight = new Set();
  }

  /**
   * Set source window handler
   * @param {number} capturedSourceHnwd - Captured source window handler
   */
  setSourceWindowHandler(capturedSourceHnwd) {
    this.currentSourceHwnd = capturedSourceHnwd;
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
    this.templateSelectorWindow.loadFile('dist/renderer/template-selector.html', {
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

    const previousTemplateId = Number(this.currentTemplate?.id);
    const nextTemplateId = Number(resolvedTemplate?.id);
    const isSameSavedTemplate = execution.executionMode !== 'inline'
      && Number.isFinite(previousTemplateId) && previousTemplateId > 0
      && Number.isFinite(nextTemplateId) && nextTemplateId > 0
      && previousTemplateId === nextTemplateId;
    const shouldReuseConversation = isSameSavedTemplate
      && this.currentInvocationOptions.reuseCurrentChat
      && !this.currentInvocationOptions.forceNewConversation;
    if (!shouldReuseConversation) {
      this.currentConversationId = null;
      this.currentTurnIndex = 0;
    }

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
      allowReplace: this.currentAllowReplace,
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
    const hasActiveRequest = Boolean(this.aiExecutionEngine?.getActiveProviderId());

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
    this.currentRegenerateRollback = null;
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
    this.currentTurnAttachments = [];
    this.currentTurnToolActivity = [];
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

  /**
   * Normalize message list from renderer/workflow while preserving per-message attachments.
   * @param {Array<object>} messages
   * @returns {Array<{role: string, content: string|Array<object>, attachments?: Array<object>}>}
   */
  normalizeMessages(messages) {
    if (!Array.isArray(messages)) return [];

    return messages
      .filter((message) => message && typeof message === 'object')
      .map((message) => {
        const role = typeof message.role === 'string' ? message.role : '';
        const content = typeof message.content === 'string'
          ? message.content.trim()
          : (Array.isArray(message.content) ? message.content : '');
        const persistedAttachments = Array.isArray(message.attachments)
          ? message.attachments.filter((att) => att && (
            (typeof att.relativePath === 'string' && att.relativePath.trim().length > 0)
            || (typeof att.sourcePath === 'string' && att.sourcePath.trim().length > 0)
          ))
          : [];
        const attachments = persistedAttachments.length > 0 ? persistedAttachments : undefined;
        return {
          role,
          content,
          ...(attachments ? { attachments } : {})
        };
      })
      .filter((message) => {
        if (!['system', 'user', 'assistant'].includes(message.role)) {
          return false;
        }
        const hasText = typeof message.content === 'string'
          ? message.content.length > 0
          : (Array.isArray(message.content) && message.content.length > 0);
        const hasAttachments = Array.isArray(message.attachments) && message.attachments.length > 0;
        return hasText || (message.role === 'user' && hasAttachments);
      });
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
   * Determine whether a template has Chat mode enabled or represents the built-in Chat action.
   * @param {{templateId?: number|null, templateName?: string|null}} params
   * @returns {boolean}
   */
  isChatModeTemplate({ templateId, templateName }) {
    let template = null;
    if (templateId) {
      template = this.db?.getTemplate?.(templateId) ?? this.db?.getTemplateById?.(templateId) ?? null;
    }
    if (!template && this.currentTemplate) {
      const currentMatches = templateId == null || Number(this.currentTemplate?.id) === Number(templateId);
      if (currentMatches) {
        template = this.currentTemplate;
      }
    }
    if (template?.allowPreSendInput || template?.allow_pre_send_input) {
      return true;
    }
    if (templateId && this.db?.isChatTemplate?.(templateId)) {
      return true;
    }
    return typeof templateName === 'string' && templateName.trim().toLowerCase() === 'chat';
  }

  /**
   * Decide whether a request should enable explicit prompt caching and conversation title generation.
   * @param {{templateId?: number|null, templateName?: string|null, enableWebSearch?: boolean, enableWebFetch?: boolean, turnIndex?: number, messages?: Array<object>}} params
   * @returns {boolean}
   */
  shouldEnableConversationFeatures({ templateId, templateName, enableWebSearch, enableWebFetch, turnIndex, messages }) {
    const hasChatMode = this.isChatModeTemplate({ templateId, templateName });
    const hasWebAccess = Boolean(enableWebSearch || enableWebFetch);
    const isFollowUp = turnIndex > 1 || (Array.isArray(messages) && messages.some((msg) => msg?.role === 'assistant'));
    return hasChatMode || hasWebAccess || isFollowUp;
  }

  /**
   * Extract plain text from the first user message in a normalized message list.
   * @param {Array<{role?: string, content?: string|Array<object>}>} messages
   * @returns {string}
   */
  getFirstUserMessageText(messages) {
    if (!Array.isArray(messages)) return '';

    for (const message of messages) {
      if (message?.role !== 'user') continue;
      if (typeof message.content === 'string') {
        const trimmed = message.content.trim();
        if (trimmed) return trimmed;
      }
      if (Array.isArray(message.content)) {
        const text = message.content
          .filter((part) => part?.type === 'text' && typeof part?.text === 'string')
          .map((part) => part.text.trim())
          .filter(Boolean)
          .join('\n');
        if (text) return text;
      }
    }

    return '';
  }

  /**
   * Build the prompt passed to chat title generation, combining the opening turn when titled on a follow-up.
   * @param {Array<object>} executionMessages
   * @param {string} effectivePromptText
   * @returns {string}
   */
  buildTitleGenerationPrompt(executionMessages, effectivePromptText) {
    const openingText = this.getFirstUserMessageText(executionMessages);
    if (!openingText || openingText === effectivePromptText) {
      return effectivePromptText;
    }
    const maxOpeningChars = 1500;
    const openingSnippet = openingText.length > maxOpeningChars
      ? `${openingText.slice(0, maxOpeningChars).trim()}...`
      : openingText;
    return `${openingSnippet}\n\nFollow-up: ${effectivePromptText}`;
  }

  /**
   * Delegate an LLM request to the AI Execution engine while managing interaction persistence and review UI.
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
    reasoningEffort,
    correlationId,
    maxToolSteps,
    regenerate = false
  }) {
    if (!this.aiExecutionEngine) {
      const errorMessage = 'AI Execution engine is not configured.';
      if (onError) onError(errorMessage);
      return;
    }

    const executionMessages = this.buildExecutionMessages(messages, promptText);
    const promptFromMessages = this.getLastUserMessage(executionMessages);
    const effectivePromptText = typeof promptText === 'string' && promptText.trim().length > 0
      ? promptText.trim()
      : promptFromMessages;

    const effectiveConversationId = this.resolveConversationId(conversationId);
    const effectiveTurnIndex = this.resolveTurnIndex({
      conversationId: effectiveConversationId,
      turnIndex
    });

    const existingConversationAttachments = executionMessages
      .filter((msg) => msg?.role === 'user' && Array.isArray(msg.attachments))
      .flatMap((msg) => msg.attachments);

    let persistedTurnAttachments = [];
    if (this.attachmentManager && Array.isArray(attachments) && attachments.length > 0) {
      persistedTurnAttachments = await this.attachmentManager.persistTurnAttachments(
        effectiveConversationId,
        attachments,
        existingConversationAttachments
      );
    }

    if (persistedTurnAttachments.length > 0) {
      let attached = false;
      for (let i = executionMessages.length - 1; i >= 0; i -= 1) {
        if (executionMessages[i]?.role === 'user') {
          const existing = Array.isArray(executionMessages[i].attachments)
            ? executionMessages[i].attachments
            : [];
          executionMessages[i] = {
            ...executionMessages[i],
            attachments: [...existing, ...persistedTurnAttachments]
          };
          attached = true;
          break;
        }
      }
      if (!attached) {
        executionMessages.push({
          role: 'user',
          content: effectivePromptText,
          attachments: persistedTurnAttachments
        });
      }
    }

    this.currentResponse = '';
    this.currentStatusText = '';
    this.currentResponseCompleted = false;
    this.currentTurnUsage = null;
    this.currentTurnToolActivity = [];
    this.currentStreamTarget = streamTarget === 'main' ? 'main' : 'review';
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;
    this.currentConversationId = effectiveConversationId;
    this.currentTurnIndex = effectiveTurnIndex;
    this.currentTurnAttachments = persistedTurnAttachments;
    const existingRegenerateTurn = regenerate
      ? this.db?.getInteractionByConversationTurn?.(effectiveConversationId, effectiveTurnIndex) || null
      : null;
    this.currentRegenerateRollback = existingRegenerateTurn
      ? {
          id: existingRegenerateTurn.id,
          model: existingRegenerateTurn.model,
          response_text: existingRegenerateTurn.response_text ?? '',
          usage_json: existingRegenerateTurn.usage_json ?? null,
          tool_activity_json: existingRegenerateTurn.tool_activity_json ?? null,
          status: existingRegenerateTurn.status || 'completed',
          error: existingRegenerateTurn.error ?? null
        }
      : null;

    const enableConversationFeatures = this.shouldEnableConversationFeatures({
      templateId,
      templateName,
      enableWebSearch,
      enableWebFetch,
      turnIndex: effectiveTurnIndex,
      messages: executionMessages
    });

    await this.aiExecutionEngine.execute(
      {
        promptText: effectivePromptText,
        messages: executionMessages,
        attachments: this.attachmentManager ? undefined : attachments,
        enableWebSearch,
        enableWebFetch,
        enablePromptCaching: enableConversationFeatures,
        model,
        modelCandidates,
        fallbackModels,
        allowedModels,
        temperature,
        maxTokens,
        costQualityTradeoff,
        reasoningEffort,
        credential: apiKey || null,
        correlationId,
        conversationId: effectiveConversationId,
        turnIndex: effectiveTurnIndex,
        streamTarget: this.currentStreamTarget,
        ...(typeof maxToolSteps === 'number' ? { maxToolSteps } : {})
      },
      {
        onStart: ({ primaryModel, credential }) => {
          let interaction;
          if (existingRegenerateTurn) {
            this.currentInteractionId = existingRegenerateTurn.id;
            interaction = this.updateInteraction({
              model: primaryModel,
              prompt_text: effectivePromptText,
              input_text: inputText ?? existingRegenerateTurn.input_text ?? null,
              response_text: '',
              usage_json: null,
              status: 'streaming',
              error: null
            });
          } else {
            interaction = this.db.addInteraction({
              conversation_id: effectiveConversationId,
              turn_index: effectiveTurnIndex,
              template_id: templateId ?? null,
              template_name: templateName ?? null,
              model: primaryModel,
              prompt_text: effectivePromptText,
              input_text: inputText ?? null,
              response_text: '',
              attachments_json: serializeStoredAttachments(persistedTurnAttachments),
              status: 'streaming'
            });

            this.currentInteractionId = interaction?.id || null;
            this.broadcastInteraction('interaction-created', interaction);
          }

          const existingTitle = this.db?.getConversationTitle?.(effectiveConversationId) || '';
          const isFollowUp = effectiveTurnIndex > 1
            || (Array.isArray(executionMessages) && executionMessages.some((msg) => msg?.role === 'assistant'));
          if (
            enableConversationFeatures &&
            !existingRegenerateTurn &&
            !existingTitle &&
            !this.titleGenerationInFlight.has(effectiveConversationId)
          ) {
            void this.maybeGenerateChatTitle({
              conversationId: effectiveConversationId,
              promptText: this.buildTitleGenerationPrompt(executionMessages, effectivePromptText),
              fallbackPromptText: effectivePromptText,
              isFollowUp,
              apiKey: credential,
              activeModel: primaryModel
            });
          }

          if (this.currentStreamTarget === 'review' && !this.reviewModeActive) {
            this.showResponseReview('', interaction?.template_name || templateName || this.currentTemplate?.name || 'Unknown Template');
          }
        },
        onResetOutput: () => {
          this.resetActiveStreamOutput();
        },
        onAttempt: ({ model: attemptModel }) => {
          this.updateInteraction({ model: attemptModel, status: 'streaming', error: null });
        },
        onStatus: (statusText) => {
          this.onStatusUpdate(statusText);
        },
        onToolEvent: (event) => {
          this.emitToolLifecycleEvent(event);
        },
        onDelta: ({ fullText, model: resolvedModel }) => {
          this.currentResponse = fullText;
          if (resolvedModel) {
            this.updateInteraction({ model: resolvedModel });
          }
          this.onResponseUpdate(fullText);
        },
        onComplete: ({ text, model: completedModel, usage, toolActivity }) => {
          this.currentResponse = text;
          this.currentTurnUsage = usage ?? null;
          this.currentTurnToolActivity = Array.isArray(toolActivity) ? toolActivity : [];
          this.currentRegenerateRollback = null;
          this.onResponseReady(text);
          this.onResponseComplete();
          this.updateInteraction({
            model: completedModel,
            status: 'completed',
            response_text: text,
            usage_json: serializeTurnUsage(usage),
            tool_activity_json: serializeToolActivity(this.currentTurnToolActivity)
          });
        },
        onCancelled: (reason) => {
          if (!this.restoreRegenerateRollbackIfEmpty()) {
            const serializedTools = serializeToolActivity(this.currentTurnToolActivity);
            this.updateInteraction({
              ...(this.currentResponse.trim() ? { response_text: this.currentResponse } : {}),
              ...(serializedTools ? { tool_activity_json: serializedTools } : {}),
              status: reason || 'cancelled'
            });
          }
        },
        onError: (message, code) => {
          if (!this.restoreRegenerateRollbackIfEmpty()) {
            this.updateInteraction({ status: 'error', error: message });
          }
          if (onError) onError(message, code);
        }
      }
    );
  }

  /**
   * Restore the previous interaction turn snapshot when a regenerate attempt fails or cancels before producing output.
   * @returns {boolean}
   */
  restoreRegenerateRollbackIfEmpty() {
    const rollback = this.currentRegenerateRollback;
    this.currentRegenerateRollback = null;
    if (!rollback || this.currentResponse.trim()) {
      return false;
    }
    this.currentInteractionId = rollback.id;
    this.updateInteraction({
      model: rollback.model,
      response_text: rollback.response_text,
      usage_json: rollback.usage_json ?? null,
      tool_activity_json: rollback.tool_activity_json ?? null,
      status: rollback.status,
      error: rollback.error
    });
    return true;
  }

  /**
   * Clear the active streamed output before replaying one request attempt.
   * @returns {void}
   */
  resetActiveStreamOutput() {
    this.currentResponse = '';
    this.currentStatusText = '';
    this.currentTurnUsage = null;
    this.currentTurnToolActivity = [];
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
   * Abort the active AI execution and mark the current interaction status when interrupted.
   * @param {string} [reason='cancelled']
   * @returns {void}
   */
  abortCurrentRequest(reason = 'cancelled') {
    this.aiExecutionEngine?.abortActive({ reason });

    if (this.currentInteractionId && reason && reason !== 'completed') {
      if (!this.restoreRegenerateRollbackIfEmpty()) {
        this.updateInteraction({
          ...(this.currentResponse.trim() ? { response_text: this.currentResponse } : {}),
          status: reason
        });
      }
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
   * Forward one structured tool lifecycle event to the main window renderer.
   * @param {object} event Tool lifecycle event payload.
   * @returns {void}
   */
  emitToolLifecycleEvent(event) {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || !event) return;
    if (event.type === 'tool-result' || event.type === 'tool-error') {
      const idx = this.currentTurnToolActivity.findIndex((item) => item.callId === event.entry?.callId);
      if (idx >= 0) {
        this.currentTurnToolActivity[idx] = event.entry;
      } else if (event.entry) {
        this.currentTurnToolActivity.push(event.entry);
      }
    }
    try {
      this.mainWindow.webContents.send('tool-lifecycle-event', event);
    } catch (error) {
      console.warn('[Workflow] Failed to emit tool lifecycle event:', error?.message || error);
    }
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
      templateId: this.currentTemplate?.id ?? null,
      turnAttachments: Array.isArray(this.currentTurnAttachments) ? this.currentTurnAttachments : [],
      usage: this.currentTurnUsage ?? null,
      toolActivity: Array.isArray(this.currentTurnToolActivity) ? this.currentTurnToolActivity : []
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
      templateId: this.currentTemplate?.id ?? null,
      turnAttachments: Array.isArray(this.currentTurnAttachments) ? this.currentTurnAttachments : [],
      usage: this.currentTurnUsage ?? null,
      toolActivity: Array.isArray(this.currentTurnToolActivity) ? this.currentTurnToolActivity : []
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
   * Asynchronously generate and persist a chat title, falling back to the follow-up prompt when needed.
   * @param {{conversationId: string, promptText: string, fallbackPromptText?: string, isFollowUp?: boolean, apiKey?: string, activeModel?: string}} params
   * @returns {Promise<void>}
   */
  async maybeGenerateChatTitle({
    conversationId,
    promptText,
    fallbackPromptText,
    isFollowUp = false,
    apiKey,
    activeModel
  }) {
    if (!this.aiExecutionEngine || !conversationId || !promptText || typeof promptText !== 'string' || !promptText.trim()) {
      return;
    }
    if (this.titleGenerationInFlight.has(conversationId)) {
      return;
    }

    this.titleGenerationInFlight.add(conversationId);
    try {
      let title = null;
      try {
        title = await this.aiExecutionEngine.generateChatTitle({
          promptText,
          activeModel: activeModel || null,
          credential: apiKey || null
        });
      } catch {
        title = null;
      }

      if ((!title || !String(title).trim()) && isFollowUp) {
        title = buildPromptFallbackTitle(fallbackPromptText || promptText) || 'Follow-up Chat';
      }

      if (title && title.length > 0) {
        const updatedInteractions = this.db?.updateConversationTitle?.(conversationId, title);
        if (Array.isArray(updatedInteractions) && updatedInteractions.length > 0) {
          for (const updated of updatedInteractions) {
            this.broadcastInteraction('interaction-updated', updated);
          }
        }
      }
    } finally {
      this.titleGenerationInFlight.delete(conversationId);
    }
  }
}

module.exports = WorkflowManager;
