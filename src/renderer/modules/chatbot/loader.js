// WebView management and chatbot loading

import { getChatbotScript } from './scripts.js';
import { monitorChatbotResponse } from './monitor.js';
import { showNotification } from '../notifications.js';
import { getShowDevTools, setCurrentChatbot } from '../state.js';
import { replaceInputPlaceholder } from '../utils.js';

/**
 * Load a URL in the chatbot webview
 * @param {string} url - URL to load
 * @param {HTMLElement} webview - The webview element
 */
export function loadChatbotUrl(url, webview) {
  if (url) {
    webview.src = url;
  }
}

// Navigation sequencing to avoid overlapping navigations that cause
// net::ERR_ABORTED (-3) in Electron webviews.
let navigationSeq = 0;

/**
 * Navigate to correct chatbot and wait for page to load
 * @param {HTMLElement} webview - The webview element
 * @param {string} chatbotType - Type of chatbot (chatgpt, gemini)
 * @returns {Promise} - Resolves when page is fully loaded
 */
export function navigateAndWaitForChatbot(webview, chatbotType) {
  const mySeq = ++navigationSeq;

  return new Promise((resolve, reject) => {
    const urls = {
      'chatgpt': 'https://chatgpt.com/',
      'gemini': 'https://gemini.google.com/'
    };
    
    const targetUrl = urls[chatbotType];
    if (!targetUrl) {
      reject(new Error(`Unknown chatbot type: ${chatbotType}`));
      return;
    }
    
    console.log(`[Navigation] Target chatbot: ${chatbotType}, URL: ${targetUrl}`);
    
    // Check if already on correct page
    const currentUrl = webview.getURL();
    console.log(`[Navigation] Current URL: ${currentUrl}`);
    
    // Only skip navigation if we're actually on the target chatbot page (not blank or empty)
    if (currentUrl && 
        currentUrl !== 'about:blank' && 
        currentUrl !== '' && 
        currentUrl.startsWith(targetUrl)) {
      console.log(`[Navigation] Already on correct chatbot page, no navigation needed`);
      setCurrentChatbot(chatbotType);
      resolve();
      return;
    }
    
    // Setup timeout
    let abortedRetryCount = 0;
    const maxAbortedRetries = 1;

    const cleanup = () => {
      clearTimeout(timeout);
      webview.removeEventListener('did-finish-load', onLoadComplete);
      webview.removeEventListener('did-fail-load', onLoadFailed);
    };

    const timeout = setTimeout(() => {
      // If a newer navigation started, ignore this one.
      if (mySeq !== navigationSeq) return;
      cleanup();
      reject(new Error('Page load timeout'));
    }, 30000); // 30 second timeout
    
    // Setup load completion handler
    const onLoadComplete = () => {
      if (mySeq !== navigationSeq) return; // superseded by a newer navigation
      console.log(`[Navigation] Page loaded successfully`);
      cleanup();
      setCurrentChatbot(chatbotType);
      resolve();
    };
    
    // Setup load failure handler
    const onLoadFailed = (event) => {
      if (mySeq !== navigationSeq) return; // superseded by a newer navigation

      // Electron/Chromium: -3 = net::ERR_ABORTED (navigation canceled)
      // This often happens when another navigation starts, or when the page redirects
      // and the guest cancels the original request.
      if (event?.isMainFrame && event?.errorCode === -3 && abortedRetryCount < maxAbortedRetries) {
        abortedRetryCount++;
        console.warn(`[Navigation] Load aborted (-3). Retrying ${abortedRetryCount}/${maxAbortedRetries}...`, {
          validatedURL: event?.validatedURL,
          errorDescription: event?.errorDescription,
        });

        // Small delay to avoid immediate re-abort on redirects / race conditions
        setTimeout(() => {
          if (mySeq === navigationSeq) {
            console.log(`[Navigation] Retrying navigation to ${targetUrl}`);
            webview.src = targetUrl;
          }
        }, 300);
        return;
      }

      console.error(`[Navigation] Page load failed:`, {
        errorCode: event?.errorCode,
        errorDescription: event?.errorDescription,
        validatedURL: event?.validatedURL,
        isMainFrame: event?.isMainFrame,
      });
      cleanup();
      const err = new Error(`Failed to load ${chatbotType} page (code=${event?.errorCode} ${event?.errorDescription || ''})`);
      err.details = event;
      reject(err);
    };
    
    // Attach listeners
    webview.addEventListener('did-finish-load', onLoadComplete);
    webview.addEventListener('did-fail-load', onLoadFailed);
    
    // Start navigation
    console.log(`[Navigation] Starting navigation to ${targetUrl}`);
    webview.src = targetUrl;
  });
}

/**
 * Setup webview event listeners
 * @param {HTMLElement} webview - The webview element
 */
export function setupWebviewListeners(webview) {
  // WebView ready - enable DevTools for debugging
  if (getShowDevTools()) {
    webview.addEventListener('dom-ready', () => {
      console.log('WebView loaded');
      // Open DevTools on right-click for debugging
      webview.openDevTools();
    });
  }

  // Log webview console messages to main console
  webview.addEventListener('console-message', (e) => {
    console.log(`[WebView Console] ${e.level}: ${e.message} (line ${e.line})`);
  });

  // Helpful navigation diagnostics (especially for intermittent -3 ERR_ABORTED)
  webview.addEventListener('did-start-loading', () => {
    try {
      console.log('[WebView] did-start-loading', webview.getURL());
    } catch {
      console.log('[WebView] did-start-loading');
    }
  });

  webview.addEventListener('did-navigate', (e) => {
    console.log('[WebView] did-navigate', e?.url);
  });

  webview.addEventListener('did-navigate-in-page', (e) => {
    console.log('[WebView] did-navigate-in-page', e?.url, 'isMainFrame=', e?.isMainFrame);
  });

  webview.addEventListener('did-fail-load', (e) => {
    console.warn('[WebView] did-fail-load', {
      errorCode: e?.errorCode,
      errorDescription: e?.errorDescription,
      validatedURL: e?.validatedURL,
      isMainFrame: e?.isMainFrame,
    });
  });

  // Setup external link handling - send webContents ID to main process when DOM is ready
  webview.addEventListener('dom-ready', () => {
    console.log('WebView DOM ready - setting up external link handling');
    const webContentsId = webview.getWebContentsId();
    if (webContentsId) {
      console.log('Sending webContents ID to main process:', webContentsId);
      window.electronAPI.webviewDomReady(webContentsId);
    } else {
      console.warn('Could not get webContents ID from webview');
    }
  });
}

/**
 * Send prompt to chatbot
 * @param {HTMLElement} webview - The webview element
 * @param {Object} template - The selected template
 * @param {string} selectedText - The selected text to insert
 */
export async function sendPromptToChatbot(webview, template, selectedText) {
  try {
    // Replace {{input}} placeholder with selected text (robust to spaces/casing)
    let promptText = replaceInputPlaceholder(template.prompt, selectedText);

    // Replace parameters
    // Note: We need to get parameters for this specific template.
    // Ideally we pass them in or get them from state.
    // Since we are in loader, we can import from state.
    const { getTemplateParams } = await import('../state.js');
    const { replaceParameters } = await import('../utils.js');
    
    const params = getTemplateParams(template.id);
    promptText = replaceParameters(promptText, params);

    console.log('Selected template:', template);
    console.log('Prompt text:', promptText);
    
    // Execute JavaScript in the webview to insert text and send
    const script = getChatbotScript(template.chatbot, promptText);

    console.log('Generated script length:', script.length);
    
    const result = await webview.executeJavaScript(script);
    console.log('Script execution result:', result);
    
    if (result && result.success) {
      console.log('Prompt sent to chatbot successfully');
      showNotification('Prompt sent to chatbot!', 'info');      
      // Always monitor for response in new workflow
      setTimeout(() => {
        monitorChatbotResponse(webview, template);
      }, 250);
    } else if (result && !result.success) {
      console.error('Script execution failed:', result.error);
      showNotification(`Failed: ${result.error}`, 'error');
      window.electronAPI.promptSendFailed(result.error);
    }
    
  } catch (error) {
    console.error('Error sending prompt:', error);
    showNotification(`Error: ${error.message}`, 'error');
  }
}
