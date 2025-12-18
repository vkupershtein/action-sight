// WebView management and chatbot loading

import { getChatbotScript } from './scripts.js';
import { monitorChatbotResponse } from './monitor.js';
import { showNotification } from '../notifications.js';
import { getShowDevTools } from '../state.js';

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
      
      // If auto-replace is enabled, monitor for response
      if (template.auto_replace) {
        setTimeout(() => {
          monitorChatbotResponse(webview, template);
        }, 2000);
      }
    } else if (result && !result.success) {
      console.error('Script execution failed:', result.error);
      showNotification(`Failed: ${result.error}`, 'error');
    }
    
  } catch (error) {
    console.error('Error sending prompt:', error);
    showNotification(`Error: ${error.message}`, 'error');
  }
}
