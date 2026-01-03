/**
 * WorkflowManager - coordinates the new modal-based workflow
 * 
 * Flow:
 * 1. User presses hotkey → show template selector
 * 2. User selects template → show loading indicator → process in background
 * 3. Response ready → show response review modal
 * 4. User chooses action → replace text OR open main window
 */

class WorkflowManager {
  constructor(mainWindow, db, clipboardManager) {
    this.mainWindow = mainWindow;
    this.db = db;
    this.clipboardManager = clipboardManager;
    this.currentSourceHwnd = null; // Add source window handle tracking
    
    // Modal windows
    this.templateSelectorWindow = null;
    this.loadingWindow = null;
    this.responseReviewWindow = null;
    
    // Current workflow state
    this.currentTemplate = null;
    this.currentCapturedText = '';
    this.currentResponse = '';
    
    // Window state preservation
    this.originalBounds = null;
  }
  
  /**
   * Start the workflow - show template selector
   * @param {string} capturedText - Text captured from clipboard
   */
  startWorkflow(capturedData) {
    console.log('[Workflow] Starting workflow with captured text');
    this.currentCapturedText = capturedData.text;
    this.currentSourceHwnd = capturedData.sourceHwnd;
    
    // Close any existing modals
    this.closeAllModals();
    
    // Show template selector with captured text
    this.showTemplateSelector(capturedData.text);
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
    console.log('[Workflow] Template selected:', template.name);
    
    this.currentTemplate = template;
    this.currentCapturedText = capturedText;
    
    // Close template selector
    if (this.templateSelectorWindow) {
      this.templateSelectorWindow.close();
      this.templateSelectorWindow = null;
    }

    // Show main window and set minimal size to allow WebView rendering
    if (this.mainWindow) {      
      // Save original bounds if not already saved
      if (!this.originalBounds) {
        this.originalBounds = this.mainWindow.getBounds();
        console.log('[Workflow] Saved original window bounds:', this.originalBounds);
      }
      // Show window and set minimal size off-screen
      this.mainWindow.setOpacity(0);      
      this.mainWindow.setPosition(-1000, -1000);
      this.mainWindow.show();      
      this.mainWindow.setAlwaysOnTop(false); // Remove focus
    }    
    
    // Show loading indicator
    this.showLoadingIndicator(template.name);
    
    // Send processing request to main window (in background)
    this.processInBackground(template, capturedText);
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
    
    // Hide loading indicator
    this.hideLoadingIndicator();
    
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
   
    // Hide loading indicator
    this.hideLoadingIndicator(true);
    
    // Notify renderer to stop monitoring
    if (this.mainWindow) {
      this.mainWindow.webContents.send('stop-monitoring');
    }   
   
    // Reset workflow state
    this.resetWorkflowState();
  }
  
  /**
   * Show loading indicator
   * @param {string} templateName - Name of template being processed
   */
  showLoadingIndicator(templateName) {
    const { BrowserWindow, screen } = require('electron');
    const path = require('path');
    
    if (this.loadingWindow) {
      return;
    }
    
    // Get primary display dimensions
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    
    // Window dimensions
    const windowWidth = 300;
    const windowHeight = 180;
    
    this.loadingWindow = new BrowserWindow({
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
    
    const encodedTemplate = encodeURIComponent(templateName);
    this.loadingWindow.loadFile('src/renderer/loading.html', {
      query: { template: encodedTemplate }
    });
    
    this.loadingWindow.on('closed', () => {
      this.loadingWindow = null;
    });
    
    console.log('[Workflow] Loading indicator shown');
  }
  
  /**
   * Hide loading indicator
   * @param {boolean} cancelled - Whether the loading was cancelled by user
   */
  hideLoadingIndicator(cancelled = false) {
    if (this.loadingWindow) {
      this.loadingWindow.close();
      this.loadingWindow = null;
    }
    
    // If cancelled, reset workflow state
    if (cancelled) {
      this.resetWorkflowState();
    }
  }
  
  /**
   * Process template in background (main window)
   * @param {Object} template - Template to process
   * @param {string} capturedText - Text to process
   */
  processInBackground(template, capturedText) {
    console.log('[Workflow] Processing in background...');
    
    // Send message to main window to process the template
    this.mainWindow.webContents.send('process-template-background', {
      template,
      capturedText
    });
  }
  
  /**
   * Handle response ready
   * @param {string} responseText - Response from chatbot
   */
  onResponseReady(responseText) {
    console.log('[Workflow] Response ready, showing review modal');
    
    this.currentResponse = responseText;
    
    // Hide loading indicator
    this.hideLoadingIndicator();
    
    // Show response review modal
    this.showResponseReview(responseText, this.currentTemplate.name); 
    
  }
  
  /**
   * Handle response update for streaming
   * @param {string} responseText - Partial response from chatbot
   */
  onResponseUpdate(responseText) {
    console.log('[Workflow] Response update received, length:', responseText.length);
    
    this.currentResponse = responseText;   
    
    // If response review window doesn't exist yet, create it in streaming mode
    if (!this.responseReviewWindow) {      
      console.log('[Workflow] Creating response review window for streaming');

      this.hideLoadingIndicator();       
      this.showResponseReview(responseText, this.currentTemplate.name);
      return;
    }
    
    // Send update to existing response review window
    if (this.responseReviewWindow && this.responseReviewWindow.webContents) {
      try {
        this.responseReviewWindow.webContents.send('response-update', responseText);
        console.log('[Workflow] Sent streaming update to response review');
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
  showResponseReview(responseText, templateName) {
    const { BrowserWindow, screen } = require('electron');
    const path = require('path');
    
    if (this.responseReviewWindow) {
      this.responseReviewWindow.focus();
      return;
    }
    
    // Get primary display dimensions
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    
    // Window dimensions
    const windowWidth = 700;
    const windowHeight = 600;
    
    this.responseReviewWindow = new BrowserWindow({
      width: windowWidth,
      height: windowHeight,
      x: Math.floor((width - windowWidth) / 2),
      y: Math.floor((height - windowHeight) / 2),
      frame: false,
      transparent: true,
      movable: true,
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
    
    const encodedTemplate = encodeURIComponent(templateName);
    const encodedResponse = encodeURIComponent(responseText);
    this.responseReviewWindow.loadFile('src/renderer/response-review.html', {
      query: { 
        template: encodedTemplate,
        response: encodedResponse
      }
    });
    
    this.responseReviewWindow.on('closed', () => {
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

      // Close response review window
      if (this.responseReviewWindow) {
        this.responseReviewWindow.close();
        this.responseReviewWindow = null;
      }    
      
      // Paste text to original application
      await this.clipboardManager.pasteTextToSourceWindow(text, this.currentSourceHwnd);   

      
      // Reset workflow state
      this.resetWorkflowState();
    } catch (error) {
      console.error('[Workflow] Error replacing text:', err);
    }

  }
  
  /**
   * Handle open main window action
   */
  onOpenMainWindow() {
    console.log('[Workflow] Open main window');
    
    // Close response review window
    if (this.responseReviewWindow) {
      this.responseReviewWindow.close();
      this.responseReviewWindow = null;
    }
    
    // Show and focus main window
    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore();
    }
    this.mainWindow.show();
    this.mainWindow.setOpacity(1);
    this.mainWindow.setSkipTaskbar(false);
    this.mainWindow.setPosition(this.originalBounds.x, this.originalBounds.y);
    this.mainWindow.focus();
    
    // Reset workflow state
    this.resetWorkflowState();
  }
  
  /**
   * Close response review without action
   */
  onCloseResponseReview() {
    console.log('[Workflow] Close response review');
    this.mainWindow.setOpacity(1);
    this.mainWindow.setSkipTaskbar(false);
    this.mainWindow.hide();
    
    if (this.responseReviewWindow) {
      this.responseReviewWindow.close();
      this.responseReviewWindow = null;
    }
    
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
    
    if (this.loadingWindow) {
      this.loadingWindow.close();
      this.loadingWindow = null;
    }
    
    if (this.responseReviewWindow) {
      this.responseReviewWindow.close();
      this.responseReviewWindow = null;
    }
  }
  
  /**
   * Reset workflow state
   */
  resetWorkflowState() {
    this.currentTemplate = null;
    this.currentCapturedText = '';
    this.currentResponse = '';
  }
  
  /**
   * Cleanup - close all windows
   */
  cleanup() {
    this.closeAllModals();
    this.resetWorkflowState();
  }
}

module.exports = WorkflowManager;
