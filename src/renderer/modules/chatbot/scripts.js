// Chatbot-specific injection scripts

/**
 * Get chatbot-specific script for sending messages
 * @param {string} chatbot - Chatbot type (chatgpt, claude, gemini)
 * @param {string} promptText - Prompt text to send
 * @returns {string} - JavaScript code to execute in webview
 */
export function getChatbotScript(chatbot, promptText) {
  // Use JSON.stringify for proper escaping, then remove surrounding quotes
  const escapedPrompt = JSON.stringify(promptText).slice(1, -1);

  console.log('Escaped prompt:', escapedPrompt.substring(0, 100) + '...');
  
  if (chatbot === 'chatgpt') {
    return `
      (function() {
        try {
          console.log('ChatGPT script starting...');
          
          // Try multiple selectors for the textarea
          const textarea = document.querySelector('#prompt-textarea') || 
                          document.querySelector('textarea[placeholder*="Message"]') ||
                          document.querySelector('textarea[id*="prompt"]') ||
                          document.querySelector('div[contenteditable="true"]');
          
          console.log('Found textarea:', textarea ? textarea.tagName : 'null');
          
          if (!textarea) {
            return { success: false, error: 'Could not find input field. Make sure ChatGPT is loaded.' };
          }
          
          // Set the text based on element type
          const textToInsert = "${escapedPrompt}";
          if (textarea.tagName === 'TEXTAREA') {
            textarea.value = textToInsert;
            console.log('Set textarea value');
          } else if (textarea.contentEditable === 'true') {
            textarea.textContent = textToInsert;
            console.log('Set contenteditable text');
          }
          
          // Trigger input events to ensure React updates
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true }));
          console.log('Dispatched input events');
          
          // Find and click send button
          setTimeout(() => {
            const sendButton = document.querySelector('button[data-testid="send-button"]') ||
                              document.querySelector('button[aria-label*="Send"]') ||
                              Array.from(document.querySelectorAll('button')).find(btn => 
                                btn.querySelector('svg') && btn.closest('form')
                              );
            
            console.log('Found send button:', !!sendButton);
            
            if (sendButton) {
              sendButton.click();
              console.log('Clicked send button');
            } else {
              console.warn('Send button not found');
            }
          }, 100);
          
          return { success: true, message: 'Prompt inserted' };
        } catch (error) {
          console.error('Error in ChatGPT script:', error);
          return { success: false, error: error.message };
        }
      })();
    `;
  } else if (chatbot === 'claude') {
    return `
      (function() {
        try {
          console.log('Claude script starting...');
          
          const textarea = document.querySelector('div[contenteditable="true"]') ||
                          document.querySelector('textarea');
          
          console.log('Found textarea:', textarea ? textarea.tagName : 'null');
          
          if (!textarea) {
            return { success: false, error: 'Could not find input field. Make sure Claude is loaded.' };
          }
          
          // Set the text
          const textToInsert = "${escapedPrompt}";
          if (textarea.contentEditable === 'true') {
            textarea.textContent = textToInsert;
          } else {
            textarea.value = textToInsert;
          }
          console.log('Set text content');
          
          // Trigger input event
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true }));
          console.log('Dispatched input events');
          
          // Find and click send button
          setTimeout(() => {
            const sendButton = document.querySelector('button[aria-label*="Send"]') ||
                              document.querySelector('button[type="submit"]');
            
            console.log('Found send button:', !!sendButton);
            
            if (sendButton) {
              sendButton.click();
              console.log('Clicked send button');
            } else {
              console.warn('Send button not found');
            }
          }, 100);
          
          return { success: true, message: 'Prompt inserted' };
        } catch (error) {
          console.error('Error in Claude script:', error);
          return { success: false, error: error.message };
        }
      })();
    `;
  } else if (chatbot === 'gemini') {
    return `
      (function() {
        try {
          console.log('Gemini script starting...');
          
          const textarea = document.querySelector('div[contenteditable="true"]') ||
                          document.querySelector('textarea');
          
          console.log('Found textarea:', textarea ? textarea.tagName : 'null');
          
          if (!textarea) {
            return { success: false, error: 'Could not find input field. Make sure Gemini is loaded.' };
          }
          
          // Set the text
          const textToInsert = "${escapedPrompt}";
          if (textarea.contentEditable === 'true') {
            textarea.textContent = textToInsert;
          } else {
            textarea.value = textToInsert;
          }
          console.log('Set text content');
          
          // Trigger input event
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true }));
          console.log('Dispatched input events');
          
          // Find and click send button with increased timeout for Angular to process
          setTimeout(() => {
            // Try multiple Gemini-specific selectors for Material Angular components
            let sendButton = document.querySelector('button.send-button:not([aria-disabled="true"])') ||
                            document.querySelector('button[mat-icon-button].send-button:not([aria-disabled="true"])') ||
                            document.querySelector('button[aria-label*="Send"]:not([aria-disabled="true"])') ||
                            document.querySelector('button[aria-label*="send"]:not([aria-disabled="true"])') ||
                            document.querySelector('button[aria-label*="Senden"]:not([aria-disabled="true"])') ||
                            document.querySelector('button[aria-label*="Nachricht"]:not([aria-disabled="true"])');
            
            // Also try by icon
            if (!sendButton) {
              const buttons = document.querySelectorAll('button[mat-icon-button]');
              for (const btn of buttons) {
                const icon = btn.querySelector('mat-icon[fonticon="send"]');
                if (icon && btn.getAttribute('aria-disabled') !== 'true') {
                  sendButton = btn;
                  break;
                }
              }
            }
            
            console.log('Found send button:', !!sendButton);
            if (sendButton) {
              console.log('Button state - disabled:', sendButton.getAttribute('aria-disabled'));
            }
            
            if (sendButton) {
              sendButton.click();
              console.log('Clicked send button');
            } else {
              // Fallback: simulate Enter key press
              console.log('Send button not found, trying Enter key fallback');
              textarea.focus();
              const enterEvent = new KeyboardEvent('keydown', {
                key: 'Enter',
                code: 'Enter',
                keyCode: 13,
                which: 13,
                bubbles: true,
                cancelable: true
              });
              textarea.dispatchEvent(enterEvent);
              console.log('Dispatched Enter key event');
            }
          }, 300);
          
          return { success: true, message: 'Prompt inserted' };
        } catch (error) {
          console.error('Error in Gemini script:', error);
          return { success: false, error: error.message };
        }
      })();
    `;
  }
  
  return `
    (function() {
      return { success: false, error: 'Unknown chatbot type: ${chatbot}' };
    })();
  `;
}

/**
 * Get chatbot-specific script for monitoring response
 * @param {string} chatbot - Chatbot type (chatgpt, claude, gemini)
 * @returns {string} - JavaScript code to execute in webview
 */
export function getResponseMonitorScript(chatbot) {
  if (chatbot === 'chatgpt') {
    return `
      (function() {
        try {
          console.log('[ChatGPT Monitor] Checking for response...');
          
          // Try multiple selectors specific to ChatGPT
          const messages = document.querySelectorAll('[data-message-author-role="assistant"]');
          
          console.log('[ChatGPT Monitor] Found messages:', messages.length);
          
          if (messages.length > 0) {
            const lastMessage = messages[messages.length - 1];
            const text = lastMessage.textContent || lastMessage.innerText || '';
            console.log('[ChatGPT Monitor] Last message length:', text.length);
            return { success: true, text: text, length: text.length };
          }
          
          return { success: false, text: '', length: 0, error: 'No messages found' };
        } catch (error) {
          console.error('[ChatGPT Monitor] Error:', error);
          return { success: false, text: '', length: 0, error: error.message };
        }
      })();
    `;
  } else if (chatbot === 'claude') {
    return `
      (function() {
        try {
          console.log('[Claude Monitor] Checking for response...');
          
          // Claude-specific selectors
          const messages = document.querySelectorAll('[data-testid*="message"]') ||
                          document.querySelectorAll('.font-claude-message') ||
                          document.querySelectorAll('[class*="MessageContent"]');
          
          console.log('[Claude Monitor] Found messages:', messages.length);
          
          // Find the last assistant message
          let lastAssistantMessage = null;
          for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i];
            // Check if this is an assistant message (not user message)
            if (!msg.closest('[data-is-user-message="true"]')) {
              lastAssistantMessage = msg;
              break;
            }
          }
          
          if (lastAssistantMessage) {
            const text = lastAssistantMessage.textContent || lastAssistantMessage.innerText || '';
            console.log('[Claude Monitor] Last message length:', text.length);
            return { success: true, text: text, length: text.length };
          }
          
          return { success: false, text: '', length: 0, error: 'No assistant messages found' };
        } catch (error) {
          console.error('[Claude Monitor] Error:', error);
          return { success: false, text: '', length: 0, error: error.message };
        }
      })();
    `;
  } else if (chatbot === 'gemini') {
    return `
      (function() {
        try {
          console.log('[Gemini Monitor] Checking for response...');
          
          // Gemini-specific selectors
          const messages = document.querySelectorAll('[data-test-id*="model-response"]') ||
                          document.querySelectorAll('.model-response-text') ||
                          document.querySelectorAll('[class*="response-container"]');
          
          console.log('[Gemini Monitor] Found messages:', messages.length);
          
          if (messages.length > 0) {
            const lastMessage = messages[messages.length - 1];
            const text = lastMessage.textContent || lastMessage.innerText || '';
            console.log('[Gemini Monitor] Last message length:', text.length);
            return { success: true, text: text, length: text.length };
          }
          
          return { success: false, text: '', length: 0, error: 'No messages found' };
        } catch (error) {
          console.error('[Gemini Monitor] Error:', error);
          return { success: false, text: '', length: 0, error: error.message };
        }
      })();
    `;
  }
  
  return `
    (function() {
      return { success: false, text: '', length: 0, error: 'Unknown chatbot: ${chatbot}' };
    })();
  `;
}
