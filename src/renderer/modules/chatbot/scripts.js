// Chatbot-specific injection scripts (config-driven)

import { getChatbotConfig } from './config.js';

/**
 * Get chatbot-specific script for sending messages
 * @param {string} chatbot - Chatbot type
 * @param {string} promptText - Prompt text to send
 * @returns {string} - JavaScript code to execute in webview
 */
export function getChatbotScript(chatbot, promptText) {
  const config = getChatbotConfig();
  const botConfig = config?.chatbots?.[chatbot];

  if (!botConfig) {
    return `
      (function() {
        return { success: false, error: 'Unknown chatbot type: ${chatbot}' };
      })();
    `;
  }

  // Use JSON.stringify for safe embedding as a JS string literal
  const promptJson = JSON.stringify(promptText);
  const botConfigJson = JSON.stringify(botConfig);

  return String.raw`
    (function() {
      try {
        const config = ${botConfigJson};
        console.log('[Chatbot Script] Starting for ${chatbot}');

        const inputSelectors = Array.isArray(config.inputSelectors) ? config.inputSelectors : [];
        let input = null;
        for (const selector of inputSelectors) {
          input = document.querySelector(selector);
          if (input) break;
        }

        console.log('[Chatbot Script] Found input:', input ? input.tagName : 'null');

        if (!input) {
          return { success: false, error: 'Could not find input field. Make sure you are logged in.' };
        }

        const textToInsert = ${promptJson};
        const inputMode = config.inputMode || 'auto';
        const isTextarea = input.tagName === 'TEXTAREA';
        const isContentEditable = input.isContentEditable || input.getAttribute('contenteditable') === 'true';

        if (inputMode === 'textarea' || (inputMode === 'auto' && isTextarea)) {
          input.value = textToInsert;
        } else if (inputMode === 'contenteditable' || (inputMode === 'auto' && isContentEditable)) {
          input.textContent = textToInsert;
        } else {
          input.value = textToInsert;
        }

        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if (config.focusAfterInput) {
          input.focus();
        }

        const findSendButton = () => {
          const selectors = Array.isArray(config.sendButtonSelectors) ? config.sendButtonSelectors : [];
          for (const selector of selectors) {
            const btn = document.querySelector(selector);
            if (btn) return btn;
          }

          if (config.sendButtonSvgFallback) {
            const fallbackBtn = Array.from(document.querySelectorAll('button')).find(btn =>
              btn.querySelector('svg') && btn.closest('form')
            );
            if (fallbackBtn) return fallbackBtn;
          }

          if (config.sendButtonIconFallback && config.sendButtonIconFallback.type === 'mat-icon') {
            const { buttonSelector, iconSelector, disabledAttribute, disabledValue } = config.sendButtonIconFallback;
            const buttons = document.querySelectorAll(buttonSelector || 'button');
            for (const btn of buttons) {
              const icon = btn.querySelector(iconSelector || 'mat-icon');
              if (!icon) continue;
              const disabled = disabledAttribute ? btn.getAttribute(disabledAttribute) === disabledValue : false;
              if (!disabled) return btn;
            }
          }

          return null;
        };

        const polling = config.sendButtonPolling || { enabled: false };
        const delayMs = typeof config.sendButtonDelayMs === 'number' ? config.sendButtonDelayMs : 100;

        if (!polling.enabled) {
          setTimeout(() => {
            const sendButton = findSendButton();
            console.log('[Chatbot Script] Found send button:', !!sendButton);
            if (sendButton) {
              sendButton.click();
              console.log('[Chatbot Script] Clicked send button');
            } else {
              console.warn('[Chatbot Script] Send button not found');
            }
          }, delayMs);
          return { success: true, message: 'Prompt inserted' };
        }

        let attempts = 0;
        const maxAttempts = polling.maxAttempts || 10;
        const intervalMs = polling.intervalMs || 200;
        const initialDelayMs = polling.initialDelayMs || 100;

        const trySend = () => {
          attempts += 1;
          const sendButton = findSendButton();
          console.log('[Chatbot Script] Poll attempt', attempts, 'send button found:', !!sendButton);

          if (sendButton) {
            sendButton.click();
            console.log('[Chatbot Script] Clicked send button');
            return true;
          }

          if (attempts >= maxAttempts) {
            if (polling.fallbackEnter) {
              input.focus();
              const enterEvent = new KeyboardEvent('keydown', {
                key: 'Enter',
                code: 'Enter',
                keyCode: 13,
                which: 13,
                bubbles: true,
                cancelable: true
              });
              input.dispatchEvent(enterEvent);
              console.log('[Chatbot Script] Fallback Enter key dispatched');
            }
            return true;
          }

          setTimeout(trySend, intervalMs);
          return false;
        };

        setTimeout(trySend, initialDelayMs);
        return { success: true, message: 'Prompt inserted, waiting for send button' };
      } catch (error) {
        console.error('[Chatbot Script] Error:', error);
        return { success: false, error: error.message };
      }
    })();
  `;
}

/**
 * Get chatbot-specific script for monitoring response
 * @param {string} chatbot - Chatbot type
 * @returns {string} - JavaScript code to execute in webview
 */
export function getResponseMonitorScript(chatbot) {
  const config = getChatbotConfig();
  const botConfig = config?.chatbots?.[chatbot];

  if (!botConfig) {
    return `
      (function() {
        return { success: false, text: '', length: 0, error: 'Unknown chatbot: ${chatbot}' };
      })();
    `;
  }

  const botConfigJson = JSON.stringify(botConfig);

  return String.raw`
    (function() {
      try {
        const config = ${botConfigJson};
        console.log('[Monitor] Checking for response...');

        const selectors = Array.isArray(config.responseSelectors) ? config.responseSelectors : [];
        let messages = [];
        for (const selector of selectors) {
          const found = document.querySelectorAll(selector);
          if (found && found.length > 0) {
            messages = found;
            break;
          }
        }

        console.log('[Monitor] Found messages:', messages.length);

        if (messages.length > 0) {
          const lastMessage = messages[messages.length - 1];

          function extractFormattedText(element) {
            const converted = convertHtmlToFormattedText(element);
            return converted || preserveLineBreaks(element);
          }

          function convertHtmlToFormattedText(element) {
            let result = '';

            function processNode(node) {
              if (node.nodeType === Node.TEXT_NODE) {
                result += node.textContent;
                return;
              }

              if (node.nodeType !== Node.ELEMENT_NODE) return;

              const tagName = node.tagName.toLowerCase();

              switch (tagName) {
                case 'p':
                  if (result.length > 0 && !result.endsWith('\n') && !result.endsWith('\n • ')) {
                    result += '\n';
                  }
                  break;
                case 'br':
                  result += '\n';
                  break;
                case 'strong':
                case 'b':
                case 'em':
                case 'i':
                case 'code':
                  result += node.textContent;
                  return;
                case 'pre': {
                  const codeText = node.textContent;
                  const indentedCode = codeText.split('\n').map(line => '    ' + line).join('\n');
                  result += '\n' + indentedCode + '\n';
                  return;
                }
                case 'ul':
                case 'ol': {
                  const isOrdered = tagName === 'ol';
                  Array.from(node.children).forEach((li, index) => {
                    const prefix = isOrdered ? (index + 1) + '. ' : '\n • ';
                    result += prefix;
                    Array.from(li.childNodes).forEach(child => processNode(child));
                  });
                  return;
                }
                case 'h1':
                case 'h2':
                case 'h3':
                case 'h4':
                case 'h5':
                case 'h6': {
                  const level = parseInt(tagName.charAt(1));
                  const headerPrefix = '#'.repeat(level) + ' ';
                  result += '\n' + headerPrefix;
                  Array.from(node.childNodes).forEach(child => processNode(child));
                  result += '\n';
                  return;
                }
                case 'a': {
                  const href = node.getAttribute('href');
                  if (href) {
                    result += '[' + node.textContent + '](' + href + ')';
                  } else {
                    result += node.textContent;
                  }
                  return;
                }
              }

              Array.from(node.childNodes).forEach(child => processNode(child));
            }

            Array.from(element.childNodes).forEach(child => processNode(child));
            return result.trim();
          }

          function preserveLineBreaks(element) {
            const text = element.textContent || element.innerText || '';
            return text.replace(/\s+/g, ' ').replace(/\n\s*\n/g, '\n').trim();
          }

          const formattedText = extractFormattedText(lastMessage);
          console.log('[Monitor] Formatted text length:', formattedText.length);

          return {
            success: true,
            text: formattedText,
            length: formattedText.length,
            rawText: lastMessage.textContent || lastMessage.innerText || ''
          };
        }

        return { success: false, text: '', length: 0, error: 'No messages found' };
      } catch (error) {
        console.error('[Monitor] Error:', error);
        return { success: false, text: '', length: 0, error: error.message };
      }
    })();
  `;
}
