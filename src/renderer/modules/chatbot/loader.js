// WebView management and chatbot loading

import { getChatbotScript } from './scripts.js';
import { monitorChatbotResponse } from './monitor.js';
import { showNotification } from '../notifications.js';
import { getShowDevTools, setCurrentChatbot } from '../state.js';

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

/**
 * Navigate to correct chatbot and wait for page to load
 * @param {HTMLElement} webview - The webview element
 * @param {string} chatbotType - Type of chatbot (chatgpt, gemini)
 * @returns {Promise} - Resolves when page is fully loaded
 */
export function navigateAndWaitForChatbot(webview, chatbotType) {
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
    const timeout = setTimeout(() => {
      webview.removeEventListener('did-finish-load', onLoadComplete);
      webview.removeEventListener('did-fail-load', onLoadFailed);
      reject(new Error('Page load timeout'));
    }, 30000); // 30 second timeout
    
    // Setup load completion handler
    const onLoadComplete = () => {
      console.log(`[Navigation] Page loaded successfully`);
      clearTimeout(timeout);
      webview.removeEventListener('did-finish-load', onLoadComplete);
      webview.removeEventListener('did-fail-load', onLoadFailed);
      setCurrentChatbot(chatbotType);
      resolve();
    };
    
    // Setup load failure handler
    const onLoadFailed = (event) => {
      console.error(`[Navigation] Page load failed:`, event);
      clearTimeout(timeout);
      webview.removeEventListener('did-finish-load', onLoadComplete);
      webview.removeEventListener('did-fail-load', onLoadFailed);
      reject(new Error(`Failed to load ${chatbotType} page`));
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
    // Replace {{input}} placeholder with selected text
    const promptText = template.prompt.replace(/\{\{input\}\}/g, selectedText);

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
