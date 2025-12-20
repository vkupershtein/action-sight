// Chatbot-specific injection scripts

/**
 * Get chatbot-specific script for sending messages
 * @param {string} chatbot - Chatbot type (chatgpt, gemini)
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
            return { success: false, error: 'Could not find input field. Make sure you are logged into ChatGPT.' };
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
  } else if (chatbot === 'gemini') {
    return `
      (function() {
        try {
          console.log('Gemini script starting...');
          
          const textarea = document.querySelector('div[contenteditable="true"]') ||
                          document.querySelector('textarea');
          
          console.log('Found textarea:', textarea ? textarea.tagName : 'null');
          
          if (!textarea) {
            return { success: false, error: 'Could not find input field. Make sure you are logged into Gemini.' };
          }
          
          // Set the text
          const textToInsert = "${escapedPrompt}";
          if (textarea.contentEditable === 'true') {
            textarea.textContent = textToInsert;
          } else {
            textarea.value = textToInsert;
          }
          console.log('Set text content');
          
          // Trigger input event - CRITICAL for Gemini to activate send button
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true }));
          textarea.focus();
          console.log('Dispatched input events and focused textarea');
          
          // Wait for button to become enabled - Gemini needs more time to process
          // Use polling mechanism to wait for button activation
          let attempts = 0;
          const maxAttempts = 10;
          const pollInterval = 200;
          
          const findAndClickButton = () => {
            attempts++;
            console.log('Gemini button search attempt:', attempts);
            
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
              console.log('✅ Clicked send button');
              return true;
            } else if (attempts >= maxAttempts) {
              // Fallback: simulate Enter key press
              console.log('⚠️ Max attempts reached, trying Enter key fallback');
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
              return true;
            } else {
              // Continue polling
              setTimeout(findAndClickButton, pollInterval);
              return false;
            }
          };
          
          // Start polling after initial delay
          setTimeout(findAndClickButton, 100);
          
          return { success: true, message: 'Prompt inserted, waiting for button' };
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
 * @param {string} chatbot - Chatbot type (chatgpt, gemini)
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
            
            // Extract formatted text with preserved structure
            function extractFormattedText(element) {
              // Handle markdown containers
              const markdownElements = element.querySelectorAll('.markdown') || element.querySelectorAll('[class*="markdown"]');
              
              if (markdownElements.length > 0) {
                return Array.from(markdownElements).map(md => {
                  // Convert HTML to formatted text
                  return convertHtmlToFormattedText(md);
                }).join('\\n\\n');
              }
              
              // Fallback to text content with preserved line breaks
              return preserveLineBreaks(element);
            }
            
            // Convert HTML elements to formatted plain text
            function convertHtmlToFormattedText(element) {
              let result = '';
              
              function processNode(node, depth = 0) {
                if (node.nodeType === Node.TEXT_NODE) {
                  result += node.textContent;
                  return;
                }
                
                if (node.nodeType !== Node.ELEMENT_NODE) return;
                
                const tagName = node.tagName.toLowerCase();
                
                // Handle different HTML elements
                switch (tagName) {
                  case 'p':
                    if (result.length > 0 && !result.endsWith('\\n\\n')) {
                      result += '\\n\\n';
                    }
                    break;
                  case 'br':
                    result += '\\n';
                    break;
                  case 'strong':
                  case 'b':
                    result += '**';
                    Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
                    result += '**';
                    return;
                  case 'em':
                  case 'i':
                    result += '*';
                    Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
                    result += '*';
                    return;
                  case 'code':
                    // Inline code
                    result += node.textContent;
                    return;
                  case 'pre':
                    // Block code - preserve indentation
                    const codeText = node.textContent;
                    const indentedCode = codeText.split('\\n').map(line => '    ' + line).join('\\n');
                    result += '\\n\\n' + indentedCode + '\\n\\n';
                    return;
                  case 'ul':
                  case 'ol':
                    const isOrdered = tagName === 'ol';
                    Array.from(node.children).forEach((li, index) => {
                      const prefix = isOrdered ? (index + 1) + '. ' : '• ';
                      result += prefix;
                      Array.from(li.childNodes).forEach(child => processNode(child, depth + 1));
                      result += '\\n';
                    });
                    result += '\\n';
                    return;
                  case 'h1':
                  case 'h2':
                  case 'h3':
                  case 'h4':
                  case 'h5':
                  case 'h6':
                    const level = parseInt(tagName.charAt(1));
                    const headerPrefix = '#'.repeat(level) + ' ';
                    result += '\\n\\n' + headerPrefix;
                    Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
                    result += '\\n\\n';
                    return;
                  case 'a':
                    const href = node.getAttribute('href');
                    if (href) {
                      result += '[' + node.textContent + '](' + href + ')';
                    } else {
                      result += node.textContent;
                    }
                    return;
                }
                
                // Process child nodes
                Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
              }
              
              Array.from(element.childNodes).forEach(child => processNode(child));
              return result.trim();
            }
            
            // Preserve line breaks from text content
            function preserveLineBreaks(element) {
              const text = element.textContent || element.innerText || '';
              // Replace multiple spaces with single space, preserve line breaks
              return text.replace(/\\s+/g, ' ').replace(/\\n\\s*\\n/g, '\\n\\n').trim();
            }
            
            const formattedText = extractFormattedText(lastMessage);
            console.log('[ChatGPT Monitor] Formatted text length:', formattedText.length);
            console.log('[ChatGPT Monitor] Formatted text preview:', formattedText.substring(0, 100) + '...');
            
            return { 
              success: true, 
              text: formattedText, 
              length: formattedText.length,
              rawText: lastMessage.textContent || lastMessage.innerText || ''
            };
          }

          return { success: false, text: '', length: 0, error: 'No messages found' };
        } catch (error) {
          console.error('[ChatGPT Monitor] Error:', error);
          return { success: false, text: '', length: 0, error: error.message };
        }
      })();
    `;
  } else if (chatbot === 'gemini') {
    return `
      (function() {
        try {
          console.log('[Gemini Monitor] Checking for response...');

          // Gemini-specific selectors - updated for actual structure
          const messages = document.querySelectorAll('.model-response-text') ||
                          document.querySelectorAll('structured-content-container') ||
                          document.querySelectorAll('[class*="response-container"]') ||
                          document.querySelectorAll('.response-content');

          console.log('[Gemini Monitor] Found messages:', messages.length);

          if (messages.length > 0) {
            const lastMessage = messages[messages.length - 1];
            
            // Extract formatted text with preserved structure
            function extractGeminiFormattedText(element) {
              // Handle Gemini's specific formatting - look for markdown class
              const markdownElements = element.querySelectorAll('.markdown') || element.querySelectorAll('[class*="markdown"]');
              
              if (markdownElements.length > 0) {
                return Array.from(markdownElements).map(md => {
                  return convertGeminiHtmlToFormattedText(md);
                }).join('\\n\\n');
              }
              
              // Look for message content containers
              const messageContent = element.querySelector('#message-content-id-*') || 
                                   element.querySelector('message-content') ||
                                   element.querySelector('.markdown');
              
              if (messageContent) {
                return convertGeminiHtmlToFormattedText(messageContent);
              }
              
              // Fallback to text content with preserved line breaks
              return preserveLineBreaks(element);
            }
            
            // Convert Gemini HTML to formatted plain text
            function convertGeminiHtmlToFormattedText(element) {
              let result = '';
              
              function processNode(node, depth = 0) {
                if (node.nodeType === Node.TEXT_NODE) {
                  result += node.textContent;
                  return;
                }
                
                if (node.nodeType !== Node.ELEMENT_NODE) return;
                
                const tagName = node.tagName.toLowerCase();
                
                // Handle different HTML elements (similar to ChatGPT)
                switch (tagName) {
                  case 'p':
                    if (result.length > 0 && !result.endsWith('\\n\\n')) {
                      result += '\\n\\n';
                    }
                    break;
                  case 'br':
                    result += '\\n';
                    break;
                  case 'strong':
                  case 'b':
                    result += '**';
                    Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
                    result += '**';
                    return;
                  case 'em':
                  case 'i':
                    result += '*';
                    Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
                    result += '*';
                    return;
                  case 'code':
                    // Inline code
                    result += node.textContent;
                    return;
                  case 'pre':
                    // Block code - preserve indentation
                    const codeText = node.textContent;
                    const indentedCode = codeText.split('\\n').map(line => '    ' + line).join('\\n');
                    result += '\\n\\n' + indentedCode + '\\n\\n';
                    return;
                  case 'ul':
                  case 'ol':
                    const isOrdered = tagName === 'ol';
                    Array.from(node.children).forEach((li, index) => {
                      const prefix = isOrdered ? (index + 1) + '. ' : '• ';
                      result += prefix;
                      Array.from(li.childNodes).forEach(child => processNode(child, depth + 1));
                      result += '\\n';
                    });
                    result += '\\n';
                    return;
                  case 'h1':
                  case 'h2':
                  case 'h3':
                  case 'h4':
                  case 'h5':
                  case 'h6':
                    const level = parseInt(tagName.charAt(1));
                    const headerPrefix = '#'.repeat(level) + ' ';
                    result += '\\n\\n' + headerPrefix;
                    Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
                    result += '\\n\\n';
                    return;
                  case 'a':
                    const href = node.getAttribute('href');
                    if (href) {
                      result += '[' + node.textContent + '](' + href + ')';
                    } else {
                      result += node.textContent;
                    }
                    return;
                }
                
                // Process child nodes
                Array.from(node.childNodes).forEach(child => processNode(child, depth + 1));
              }
              
              Array.from(element.childNodes).forEach(child => processNode(child));
              return result.trim();
            }
            
            // Preserve line breaks from text content
            function preserveLineBreaks(element) {
              const text = element.textContent || element.innerText || '';
              // Replace multiple spaces with single space, preserve line breaks
              return text.replace(/\\s+/g, ' ').replace(/\\n\\s*\\n/g, '\\n\\n').trim();
            }
            
            const formattedText = extractGeminiFormattedText(lastMessage);
            console.log('[Gemini Monitor] Formatted text length:', formattedText.length);
            console.log('[Gemini Monitor] Formatted text preview:', formattedText.substring(0, 100) + '...');
            
            return { 
              success: true, 
              text: formattedText, 
              length: formattedText.length,
              rawText: lastMessage.textContent || lastMessage.innerText || ''
            };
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
