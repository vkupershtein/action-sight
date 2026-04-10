/**
 * WorkflowManager - coordinates the new modal-based workflow
 * 
 * Flow:
 * 1. User presses hotkey → show template selector
 * 2. User selects template → process in background
 * 3. Response ready → show response review modal
 * 4. User chooses action → replace text OR open main window
 */
const { randomUUID } = require('crypto');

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
    this.responseReviewWindow = null;
    this.isClosingResponseReviewWindow = false;
    
    // Current workflow state
    this.currentTemplate = null;
    this.currentCapturedText = '';
    this.currentResponse = '';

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
    
    // Window state preservation
    this.originalBounds = null;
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
   */
  startWorkflow(capturedText) {
    console.log('[Workflow] Starting workflow with captured text');
    this.currentCapturedText = capturedText;    
    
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
      icon: path.join(__dirname, '../assets/icon.ico'),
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
   */
  onTemplateSelected(template, capturedText) {
    void this.onTemplateSelectedAsync(template, capturedText);
  }

  /**
   * Handle template selection and optional screenshot capture asynchronously.
   * @param {Object} template - Selected template
   * @param {string} capturedText - Captured text
   * @returns {Promise<void>}
   */
  async onTemplateSelectedAsync(template, capturedText) {
    console.log('[Workflow] Template selected:', template.name);

    this.currentTemplate = template;
    this.currentCapturedText = capturedText;
    this.deferInitialLlmStart = false;
    this.currentAllowReplace = true;
    this.keepMainWindowVisibleOnClose = false;
    this.currentInitialSelectedAttachments = [];
    this.currentInitialAttachmentParts = [];

    this.closeAllModals();
    const screenshotResult = await this.captureInitialScreenshotForTemplate(template);
    if (screenshotResult.cancelled) {
      this.resetWorkflowState();
      return;
    }

    this.currentInitialSelectedAttachments = screenshotResult.selectedAttachments;
    this.currentInitialAttachmentParts = screenshotResult.attachmentParts;
    this.deferInitialLlmStart = this.shouldDeferInitialLlmStartWithAttachments(
      template,
      capturedText,
      this.currentInitialAttachmentParts
    );

    if (this.deferInitialLlmStart) {
      console.log('[Workflow] Template requires pre-send input, opening review before request.');
      this.showResponseReview('', template.name, {
        deferInitialLlmStart: true,
        initialSelectedAttachments: this.currentInitialSelectedAttachments
      });
      return;
    }

    this.processInBackground(template, capturedText, {
      initialAttachments: this.currentInitialAttachmentParts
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
    const restoredTemplate = Number.isFinite(templateId) && templateId > 0
      ? this.db.getTemplate(templateId)
      : null;

    this.currentConversationId = conversationId;
    this.currentTurnIndex = Number.isInteger(latestTurn?.turn_index) && latestTurn.turn_index > 0
      ? latestTurn.turn_index
      : turns.length;
    this.currentTemplate = restoredTemplate || null;
    this.currentCapturedText = '';
    this.currentResponse = typeof latestTurn?.response_text === 'string' ? latestTurn.response_text : '';
    this.currentResponseCompleted = true;
    this.currentAllowReplace = false;
    this.keepMainWindowVisibleOnClose = false;
    this.deferInitialLlmStart = false;

    const templateName = restoredTemplate?.name || latestTurn?.template_name || 'Resumed Chat';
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
   */
  processInBackground(template, capturedText, options = {}) {
    console.log('[Workflow] Processing in background...');
    
    // Send message to main window to process the template
    this.mainWindow.webContents.send('process-template-background', {
      template,
      capturedText,
      initialAttachments: Array.isArray(options?.initialAttachments) ? options.initialAttachments : []
    });
  }
  
  /**
   * Handle response ready
   * @param {string} responseText - Response from chatbot
   */
  onResponseReady(responseText) {
    console.log('[Workflow] Response ready');
    
    this.currentResponse = responseText;
    this.flushInteraction(true);
    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamUpdate(responseText);
      return;
    }

    this.showResponseReview(responseText, this.currentTemplate?.name || 'Unknown Template');
    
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
    
    // If response review window doesn't exist yet, create it in streaming mode
    if (!this.responseReviewWindow) {      
      console.log('[Workflow] Creating response review window for streaming');
      this.showResponseReview(responseText, this.currentTemplate?.name || 'Unknown Template');
      return;
    }
    
    // Send update to existing response review window
    if (this.responseReviewWindow && this.responseReviewWindow.webContents) {
      try {
        this.responseReviewWindow.webContents.send('response-update', responseText);
      } catch (error) {
        console.warn('[Workflow] Could not send streaming update:', error.message);
      }
    }
  }
  
  /**
   * Handle response completion
   */
  onResponseComplete() {
    console.log('[Workflow] Response completed');
    this.currentResponseCompleted = true;
    this.flushInteraction(true);

    if (this.currentStreamTarget === 'main') {
      this.emitMainStreamComplete();
      return;
    }
    
    // Send completion signal to response review window
    if (this.responseReviewWindow && this.responseReviewWindow.webContents) {
      try {
        this.responseReviewWindow.webContents.send('response-complete');
        console.log('[Workflow] Sent completion signal to response review');
      } catch (error) {
        console.warn('[Workflow] Could not send completion signal:', error.message);
      }
    }
  }
  
  /**
   * Show response review modal
   * @param {string} responseText - Response text to review
   * @param {string} templateName - Template name
   */
  showResponseReview(responseText, templateName, options = {}) {
    const { BrowserWindow, screen } = require('electron');
    const path = require('path');
    const deferInitialLlmStart = !!(options.deferInitialLlmStart ?? this.deferInitialLlmStart);
    const allowReplace = !!(options.allowReplace ?? this.currentAllowReplace);
    const resumeConversation = !!options.resumeConversation;
    const initialSelectedAttachments = Array.isArray(options.initialSelectedAttachments)
      ? options.initialSelectedAttachments
      : this.currentInitialSelectedAttachments;
    this.responseReviewBootstrap = {
      initialSelectedAttachments
    };
    
    if (this.responseReviewWindow) {
      if (this.responseReviewWindow.isMinimized()) {
        this.responseReviewWindow.restore();
      }
      this.responseReviewWindow.focus();
      if (this.responseReviewWindow.webContents && !this.responseReviewWindow.webContents.isDestroyed()) {
        try {
          this.responseReviewWindow.webContents.send('response-update', responseText ?? this.currentResponse ?? '');
          if (this.currentResponseCompleted) {
            this.responseReviewWindow.webContents.send('response-complete');
          }
        } catch (error) {
          console.warn('[Workflow] Could not send response to existing review window:', error?.message || error);
        }
      }
      return;
    }
    
    // Get primary display dimensions
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    
    // Window dimensions
    const windowWidth = 700;
    const windowHeight = 680;
    
    this.responseReviewWindow = new BrowserWindow({
      width: windowWidth,
      height: windowHeight,
      minWidth: 620,
      minHeight: 560,
      x: Math.floor((width - windowWidth) / 2),
      y: Math.floor((height - windowHeight) / 2),
      frame: true,
      transparent: false,
      movable: true,
      resizable: true,
      alwaysOnTop: false,
      skipTaskbar: false,
      icon: path.join(__dirname, '../assets/icon.ico'),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.js')
      }
    });

    this.responseReviewWindow.setMenu(null);
    
    const encodedTemplate = encodeURIComponent(templateName);
    const encodedResponse = encodeURIComponent(responseText);
    const encodedCapturedText = encodeURIComponent(this.currentCapturedText || '');
    const templateId = this.currentTemplate?.id != null ? String(this.currentTemplate.id) : '';
    const conversationId = typeof this.currentConversationId === 'string' ? this.currentConversationId : '';
    const turnIndex = Number.isInteger(this.currentTurnIndex) && this.currentTurnIndex > 0
      ? String(this.currentTurnIndex)
      : '';

    this.responseReviewWindow.loadFile('src/renderer/response-review.html', {
      query: { 
        templateId,
        conversationId,
        turnIndex,
        template: encodedTemplate,
        response: encodedResponse,
        text: encodedCapturedText,
        deferInitialLlmStart: deferInitialLlmStart ? '1' : '0',
        allowReplace: allowReplace ? '1' : '0',
        resumeConversation: resumeConversation ? '1' : '0'
      }
    });

    this.responseReviewWindow.webContents.once('did-finish-load', () => {
      if (!this.responseReviewWindow || this.responseReviewWindow.isDestroyed()) return;
      try {
        this.responseReviewWindow.webContents.send('response-update', this.currentResponse || '');
        if (this.currentResponseCompleted) {
          this.responseReviewWindow.webContents.send('response-complete');
        }
      } catch (error) {
        console.warn('[Workflow] Could not hydrate response review after load:', error?.message || error);
      }
    });

    this.responseReviewWindow.on('close', (event) => {
      if (this.isClosingResponseReviewWindow) {
        return;
      }
      event.preventDefault();
      this.onCloseResponseReview();
    });
    
    this.responseReviewWindow.on('closed', () => {
      this.isClosingResponseReviewWindow = false;
      this.responseReviewWindow = null;
    });
    
    console.log('[Workflow] Response review shown');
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

      this.closeResponseReviewWindow();
      
      // Paste text to original application
      await this.clipboardManager.pasteTextToSourceWindow(text, this.currentSourceHwnd);   

      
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

    this.closeResponseReviewWindow();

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

    if (redirectPayload) {
      this.emitOpenConversationInMain(redirectPayload);
    }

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

    this.closeResponseReviewWindow();
    
    // Reset workflow state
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
    
    this.closeResponseReviewWindow();
  }

  /**
   * Close response-review window without re-entering close handlers.
   * @returns {void}
   */
  closeResponseReviewWindow() {
    if (!this.responseReviewWindow || this.responseReviewWindow.isDestroyed()) {
      this.responseReviewWindow = null;
      return;
    }

    this.isClosingResponseReviewWindow = true;
    this.responseReviewWindow.close();
    this.responseReviewWindow = null;
  }
  
  /**
   * Reset workflow state
   */
  resetWorkflowState() {
    this.currentTemplate = null;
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
    this.isClosingResponseReviewWindow = false;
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

    if (this.responseReviewWindow && this.responseReviewWindow.webContents) {
      try {
        this.responseReviewWindow.webContents.send('response-complete');
      } catch (error) {
        console.warn('[Workflow] Could not send completion signal after cancellation:', error?.message || error);
      }
    }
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

  getLastUserMessage(messages) {
    if (!Array.isArray(messages)) return '';

    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user' && typeof messages[i].content === 'string') {
        return messages[i].content;
      }
    }

    return '';
  }

  async startLlmRequest({
    templateId,
    templateName,
    promptText,
    messages,
    inputText,
    attachments,
    enableWebSearch,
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
    onError
  }) {
    if (this.currentAbortController && !this.currentAbortController.signal.aborted) {
      this.abortCurrentRequest('replaced');
    }

    const normalizedMessages = this.normalizeMessages(messages);
    const promptFromMessages = this.getLastUserMessage(normalizedMessages);
    const effectivePromptText = typeof promptText === 'string' && promptText.trim().length > 0
      ? promptText.trim()
      : promptFromMessages;

    if (!effectivePromptText) {
      console.warn('[Workflow] LLM request blocked: empty prompt.');
      if (onError) onError('Prompt is empty.');
      return;
    }

    if (!apiKey) {
      console.warn('[Workflow] LLM request blocked: missing OpenRouter API key.');
      if (onError) onError('OpenRouter API key is missing.');
      return;
    }

    if (!model) {
      console.warn('[Workflow] LLM request blocked: missing model selection.');
      if (onError) onError('Model is not selected.');
      return;
    }

    const { streamChatCompletion } = require('./openrouter-client');

    this.currentResponse = '';
    this.currentAbortController = new AbortController();
    this.currentResponseCompleted = false;
    this.currentStreamTarget = streamTarget === 'main' ? 'main' : 'review';
    this.lastInteractionFlush = 0;
    this.lastInteractionLength = 0;

    const candidates = Array.isArray(modelCandidates) && modelCandidates.length > 0
      ? modelCandidates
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
    if (this.currentStreamTarget === 'review' && !this.responseReviewWindow) {
      this.showResponseReview('', templateName || this.currentTemplate?.name || 'Unknown Template');
    }

    let lastError = null;
    let succeeded = false;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate) continue;

      if (this.currentAbortController?.signal?.aborted) {
        this.updateInteraction({ status: 'cancelled' });
        this.currentAbortController = null;
        return;
      }

      if (i > 0) {
        this.currentResponse = '';
        if (this.currentStreamTarget === 'main') {
          this.emitMainStreamUpdate('');
        } else if (this.responseReviewWindow?.webContents) {
          try {
            this.responseReviewWindow.webContents.send('response-update', '');
          } catch (error) {
            console.warn('[Workflow] Could not reset response view:', error?.message || error);
          }
        }
      }

      this.updateInteraction({ model: candidate, status: 'streaming', error: null });
      console.log('[Workflow] LLM attempt with model:', candidate);

      try {
        const result = await streamChatCompletion({
          apiKey,
          model: candidate,
          fallbackModels,
          promptText: effectivePromptText,
          messages: normalizedMessages,
          attachments,
          enableWebSearch,
          temperature,
          maxTokens,
          allowedModels,
          signal: this.currentAbortController.signal,
          onDelta: ({ fullText, model: resolvedModel }) => {
            this.currentResponse = fullText;
            if (resolvedModel) {
              this.updateInteraction({ model: resolvedModel });
            }
            this.onResponseUpdate(fullText);
          }
        });

        if (result?.model) {
          this.updateInteraction({ model: result.model });
        }
        succeeded = true;
        break;
      } catch (error) {
        if (this.currentAbortController?.signal?.aborted) {
          this.updateInteraction({ status: 'cancelled' });
          this.currentAbortController = null;
          return;
        }

        lastError = error;
        console.warn('[Workflow] LLM attempt failed:', candidate, error?.message || error);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    if (succeeded) {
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

  abortCurrentRequest(reason = 'cancelled') {
    if (this.currentAbortController) {
      try {
        this.currentAbortController.abort();
      } catch (error) {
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
    this.mainWindow.webContents.send('main-response-update', {
      responseText: typeof responseText === 'string' ? responseText : this.currentResponse || '',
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
      conversationId: this.currentConversationId || '',
      turnIndex: Number.isInteger(this.currentTurnIndex) ? this.currentTurnIndex : 0,
      templateId: this.currentTemplate?.id ?? null
    });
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
}

module.exports = WorkflowManager;
