// State management
let templates = [];
let selectedTemplate = null;
let currentSelectedText = '';
let editingTemplateId = null;
let currentChatbot = null; // Track which chatbot is currently loaded in webview
const showDevTools = false;

// DOM elements
const templateList = document.getElementById('templateList');
const selectedTextArea = document.getElementById('selectedText');
const sendBtn = document.getElementById('sendBtn');
const refreshTextBtn = document.getElementById('refreshTextBtn');
const addTemplateBtn = document.getElementById('addTemplateBtn');
const chatbotWebview = document.getElementById('chatbotWebview');
const chatbotUrl = document.getElementById('chatbotUrl');
const loadUrlBtn = document.getElementById('loadUrlBtn');
const chatbotName = document.getElementById('chatbotName');

// Modal elements
const modal = document.getElementById('templateModal');
const modalTitle = document.getElementById('modalTitle');
const templateForm = document.getElementById('templateForm');
const closeModalBtn = document.getElementById('closeModal');
const cancelModalBtn = document.getElementById('cancelModal');

// Settings modal elements
const settingsModal = document.getElementById('settingsModal');
const settingsBtn = document.getElementById('settingsBtn');
const closeSettingsModalBtn = document.getElementById('closeSettingsModal');
const hotkeyInput = document.getElementById('hotkeyInput');
const recordHotkeyBtn = document.getElementById('recordHotkeyBtn');
const saveHotkeyBtn = document.getElementById('saveHotkeyBtn');
const resetHotkeyBtn = document.getElementById('resetHotkeyBtn');
const hotkeyStatus = document.getElementById('hotkeyStatus');

// Hotkey recording state
let isRecordingHotkey = false;
let recordedHotkey = null;
let currentSavedHotkey = null;

// Initialize the application
async function init() {
  await loadTemplates();
  await updateHotkeyPlaceholder();
  setupEventListeners();
  
  // Listen for selected text captured by global hotkey
  window.electronAPI.onSelectedTextCaptured((text) => {
    currentSelectedText = text;
    selectedTextArea.value = text;
    hideNotification(); // Hide any previous error messages
  });
  
  // Listen for text capture failure
  window.electronAPI.onTextCaptureFailed(() => {
    showNotification('Could not capture selected text. Please select text and press Ctrl+C, then try the global hotkey again.', 'error');
  });
}

// Update the hotkey placeholder text
async function updateHotkeyPlaceholder() {
  try {
    const hotkey = await window.electronAPI.getHotkey();
    const formattedHotkey = formatHotkeyForDisplay(hotkey);
    selectedTextArea.placeholder = `Select text in any app and press ${formattedHotkey}`;
  } catch (error) {
    console.error('Error loading hotkey for placeholder:', error);
    // Keep default placeholder on error
  }
}

// Format hotkey for user-friendly display
function formatHotkeyForDisplay(hotkey) {
  // Convert Electron accelerator format to user-friendly format
  return hotkey
    .replace('CommandOrControl', 'Ctrl')
    .replace('Command', 'Cmd')
    .replace('Control', 'Ctrl');
}

// Load templates from database
async function loadTemplates() {
  try {
    templates = await window.electronAPI.getTemplates();
    renderTemplates();
    
    // Auto-select template on launch (last selected or first in list)
    if (templates.length > 0 && !selectedTemplate) {
      const lastSelectedId = localStorage.getItem('lastSelectedTemplateId');
      let templateToSelect = null;
      
      if (lastSelectedId) {
        // Try to find the last selected template
        templateToSelect = templates.find(t => t.id.toString() === lastSelectedId);
        if (templateToSelect) {
          console.log('[Auto-Select] Restoring last selected template:', templateToSelect.name);
        } else {
          console.log('[Auto-Select] Last selected template not found, selecting first template');
        }
      }
      
      // Fall back to first template if last selected not found
      if (!templateToSelect) {
        templateToSelect = templates[0];
        console.log('[Auto-Select] Selecting first template:', templateToSelect.name);
      }
      
      // Select the template (skip persistence since we're restoring from storage or doing initial selection)
      selectTemplate(templateToSelect, true);
    }
  } catch (error) {
    console.error('Error loading templates:', error);
  }
}

// Render templates in the sidebar
function renderTemplates() {
  templateList.innerHTML = '';
  
  if (templates.length === 0) {
    templateList.innerHTML = '<div style="padding: 20px; text-align: center; color: #888;">No templates yet.<br>Click "+ New" to create one.</div>';
    return;
  }
  
  templates.forEach(template => {
    const templateElement = createTemplateElement(template);
    templateList.appendChild(templateElement);
  });
}

// Create template DOM element
function createTemplateElement(template) {
  const div = document.createElement('div');
  div.className = 'template-item';
  if (selectedTemplate && selectedTemplate.id === template.id) {
    div.classList.add('selected');
  }
  
  div.innerHTML = `
    <div class="template-item-header">
      <div class="template-item-name">${escapeHtml(template.name)}</div>
      <div class="template-item-actions">
        <button class="edit-btn" data-id="${template.id}" title="Edit">✎</button>
        <button class="delete-btn" data-id="${template.id}" title="Delete">🗑</button>
      </div>
    </div>
    <div class="template-item-info">
      <span>${template.chatbot}</span>
      <span>${template.auto_replace ? '↻ Auto-replace' : '📋 Manual'}</span>
    </div>
    <div class="template-item-preview">${escapeHtml(template.prompt.substring(0, 60))}...</div>
  `;
  
  // Click to select template
  div.addEventListener('click', (e) => {
    if (!e.target.classList.contains('edit-btn') && !e.target.classList.contains('delete-btn')) {
      selectTemplate(template);
    }
  });
  
  // Edit button
  div.querySelector('.edit-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    openEditModal(template);
  });
  
  // Delete button
  div.querySelector('.delete-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (confirm(`Delete template "${template.name}"?`)) {
      await deleteTemplate(template.id);
    }
  });
  
  return div;
}

// Select a template
function selectTemplate(template, skipPersistence = false) {
  selectedTemplate = template;
  renderTemplates();
  
  // Save to localStorage for persistence
  if (!skipPersistence) {
    localStorage.setItem('lastSelectedTemplateId', template.id.toString());
  }
  
  // Update chatbot URL if needed
  const urls = {
    'chatgpt': 'https://chatgpt.com/',
    'claude': 'https://claude.ai/',
    'gemini': 'https://gemini.google.com/'
  };
  
  if (urls[template.chatbot]) {
    chatbotUrl.value = urls[template.chatbot];
    chatbotName.textContent = template.chatbot.charAt(0).toUpperCase() + template.chatbot.slice(1);
    
    // Only reload webview if chatbot provider changed
    if (currentChatbot !== template.chatbot) {
      console.log(`[Template Selection] Chatbot changed from '${currentChatbot}' to '${template.chatbot}' - reloading webview`);
      loadChatbotUrl();
      currentChatbot = template.chatbot;
    } else {
      console.log(`[Template Selection] Same chatbot '${template.chatbot}' - skipping webview reload`);
    }
  }
}

// Setup event listeners
function setupEventListeners() {
  // Send to chatbot button
  sendBtn.addEventListener('click', async () => {
    if (!selectedTemplate) {
      alert('Please select a template first');
      return;
    }
    
    if (!currentSelectedText) {
      alert('No text selected. Please select text in any app and press Ctrl+Alt+Space');
      return;
    }
    
    await sendPromptToChatbot();
  });
  
  // Refresh text button
  refreshTextBtn.addEventListener('click', async () => {
    const result = await window.electronAPI.getSelectedText();
    if (result.success) {
      currentSelectedText = result.text;
      selectedTextArea.value = result.text;
      hideNotification();
    } else {
      showNotification('Could not capture selected text. Please select text and press Ctrl+C, then try again.', 'error');
    }
  });
  
  // Add template button
  addTemplateBtn.addEventListener('click', () => {
    openAddModal();
  });
  
  // Load URL button
  loadUrlBtn.addEventListener('click', () => {
    loadChatbotUrl();
  });
  
  // Modal close buttons
  closeModalBtn.addEventListener('click', closeModal);
  cancelModalBtn.addEventListener('click', closeModal);
  
  // Click outside modal to close
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      closeModal();
    }
  });
  
  // Template form submit
  templateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveTemplate();
  });
  
  // WebView ready - enable DevTools for debugging
  if (showDevTools) {
    chatbotWebview.addEventListener('dom-ready', () => {
      console.log('WebView loaded');
      // Open DevTools on right-click for debugging
      chatbotWebview.openDevTools();
    });
  }

  
  // Log webview console messages to main console
  chatbotWebview.addEventListener('console-message', (e) => {
    console.log(`[WebView Console] ${e.level}: ${e.message} (line ${e.line})`);
  });

  // Settings modal event listeners
  settingsBtn.addEventListener('click', openSettingsModal);
  closeSettingsModalBtn.addEventListener('click', closeSettingsModal);
  
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      closeSettingsModal();
    }
  });
  
  recordHotkeyBtn.addEventListener('click', startRecordingHotkey);
  saveHotkeyBtn.addEventListener('click', saveHotkey);
  resetHotkeyBtn.addEventListener('click', resetHotkey);
  
  // Hotkey input keydown listener
  hotkeyInput.addEventListener('keydown', handleHotkeyInput);
}

// Send prompt to chatbot
async function sendPromptToChatbot() {
  try {
    // Replace {{input}} placeholder with selected text
    const promptText = selectedTemplate.prompt.replace(/\{\{input\}\}/g, currentSelectedText);

    console.log('Selected template:', selectedTemplate);
    console.log('Prompt text:', promptText);
    
    // Execute JavaScript in the webview to insert text and send
    const script = getChatbotScript(selectedTemplate.chatbot, promptText);

    console.log('Generated script length:', script.length);
    
    const result = await chatbotWebview.executeJavaScript(script);
    console.log('Script execution result:', result);
    
    if (result && result.success) {
      console.log('Prompt sent to chatbot successfully');
      showNotification('Prompt sent to chatbot!', 'info');
      
      // If auto-replace is enabled, monitor for response
      if (selectedTemplate.auto_replace) {
        setTimeout(() => {
          monitorChatbotResponse();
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

// Get chatbot-specific script for sending messages
function getChatbotScript(chatbot, promptText) {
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

// Get chatbot-specific script for monitoring response
function getResponseMonitorScript(chatbot) {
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

// Monitor chatbot response for auto-replace with intelligent polling
async function monitorChatbotResponse() {
  const chatbot = selectedTemplate.chatbot;
  console.log('='.repeat(60));
  console.log('[Monitor] Starting response monitoring');
  console.log('[Monitor] Chatbot:', chatbot);
  console.log('[Monitor] Template:', selectedTemplate.name);
  console.log('[Monitor] Auto-replace:', selectedTemplate.auto_replace);
  console.log('='.repeat(60));
  
  // Configuration
  const pollInterval = 1000; // Check every 1 second
  const maxDuration = 60000; // Maximum 60 seconds
  const requiredUnchangedPolls = 3; // Need 3 consecutive unchanged polls
  
  // State
  let previousLength = 0;
  let unchangedCount = 0;
  let pollCount = 0;
  const startTime = Date.now();
  
  // Show notification
  showNotification('Waiting for chatbot response...', 'info');
  
  const pollResponse = async () => {
    pollCount++;
    const elapsed = Date.now() - startTime;
    
    console.log(`[Monitor] Poll #${pollCount} (${(elapsed / 1000).toFixed(1)}s elapsed)`);
    
    // Check timeout
    if (elapsed > maxDuration) {
      console.log('[Monitor] ❌ Timeout reached after', maxDuration / 1000, 'seconds');
      showNotification('Response monitoring timed out. Please check the chatbot manually.', 'error');
      return;
    }
    
    try {
      // Get response monitoring script for this chatbot
      const script = getResponseMonitorScript(chatbot);
      const result = await chatbotWebview.executeJavaScript(script);
      
      console.log('[Monitor] Poll result:', {
        success: result.success,
        textLength: result.length,
        hasError: !!result.error
      });
      
      if (!result.success) {
        console.log('[Monitor] ⚠️ No response yet:', result.error);
        // Continue polling
        setTimeout(pollResponse, pollInterval);
        return;
      }
      
      const currentLength = result.length;
      console.log('[Monitor] Response length: previous =', previousLength, ', current =', currentLength);
      
      // Check if response is empty
      if (currentLength === 0) {
        console.log('[Monitor] Response is empty, continuing...');
        previousLength = currentLength;
        unchangedCount = 0;
        setTimeout(pollResponse, pollInterval);
        return;
      }
      
      // Check if length changed
      if (currentLength === previousLength) {
        unchangedCount++;
        console.log('[Monitor] ⏸️ Length unchanged, count:', unchangedCount, '/', requiredUnchangedPolls);
        
        // Check if we have enough unchanged polls
        if (unchangedCount >= requiredUnchangedPolls) {
          console.log('[Monitor] ✅ Response completed! Final length:', currentLength);
          console.log('[Monitor] Response preview:', result.text.substring(0, 200) + '...');
          console.log('='.repeat(60));
          
          // Show success notification
          showNotification('Response received! Pasting back to application...', 'info');
          
          // Paste back to original application
          try {
            await window.electronAPI.pasteToApp(result.text, true);
            console.log('[Monitor] ✅ Successfully pasted response back to application');
            showNotification('Response pasted successfully!', 'info');
          } catch (pasteError) {
            console.error('[Monitor] ❌ Error pasting response:', pasteError);
            showNotification('Failed to paste response. Text is copied to clipboard.', 'error');
          }
          
          return;
        }
        
        // Continue polling
        setTimeout(pollResponse, pollInterval);
      } else {
        // Length changed, reset counter
        console.log('[Monitor] 📝 Response growing:', previousLength, '→', currentLength, '(+' + (currentLength - previousLength) + ')');
        previousLength = currentLength;
        unchangedCount = 0;
        
        // Continue polling
        setTimeout(pollResponse, pollInterval);
      }
      
    } catch (error) {
      console.error('[Monitor] ❌ Error during polling:', error);
      console.error('[Monitor] Error details:', error.message, error.stack);
      
      // Don't give up on first error, continue polling
      if (elapsed < maxDuration / 2) {
        console.log('[Monitor] Continuing despite error...');
        setTimeout(pollResponse, pollInterval);
      } else {
        showNotification('Error monitoring response: ' + error.message, 'error');
      }
    }
  };
  
  // Start polling after initial delay
  console.log('[Monitor] Starting polling in 2 seconds...');
  setTimeout(pollResponse, 2000);
}

// Load chatbot URL in webview
function loadChatbotUrl() {
  const url = chatbotUrl.value.trim();
  if (url) {
    chatbotWebview.src = url;
  }
}

// Modal functions
function openAddModal() {
  editingTemplateId = null;
  modalTitle.textContent = 'Add Template';
  templateForm.reset();
  document.getElementById('templateAutoReplace').checked = false;
  modal.classList.add('active');
}

function openEditModal(template) {
  editingTemplateId = template.id;
  modalTitle.textContent = 'Edit Template';
  document.getElementById('templateName').value = template.name;
  document.getElementById('templatePrompt').value = template.prompt;
  document.getElementById('templateChatbot').value = template.chatbot;
  document.getElementById('templateAutoReplace').checked = template.auto_replace === 1;
  modal.classList.add('active');
}

function closeModal() {
  modal.classList.remove('active');
  templateForm.reset();
  editingTemplateId = null;
}

async function saveTemplate() {
  const templateData = {
    name: document.getElementById('templateName').value,
    prompt: document.getElementById('templatePrompt').value,
    chatbot: document.getElementById('templateChatbot').value,
    auto_replace: document.getElementById('templateAutoReplace').checked ? 1 : 0
  };
  
  try {
    if (editingTemplateId) {
      await window.electronAPI.updateTemplate(editingTemplateId, templateData);
    } else {
      await window.electronAPI.addTemplate(templateData);
    }
    
    await loadTemplates();
    closeModal();
  } catch (error) {
    console.error('Error saving template:', error);
    alert('Error saving template');
  }
}

async function deleteTemplate(id) {
  try {
    await window.electronAPI.deleteTemplate(id);
    if (selectedTemplate && selectedTemplate.id === id) {
      selectedTemplate = null;
    }
    await loadTemplates();
  } catch (error) {
    console.error('Error deleting template:', error);
    alert('Error deleting template');
  }
}

// Helper function to escape HTML
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Notification system
let notificationTimeout = null;

function showNotification(message, type = 'info') {
  // Clear existing notification
  hideNotification();
  
  // Create notification element
  const notification = document.createElement('div');
  notification.id = 'notification-banner';
  notification.className = `notification notification-${type}`;
  notification.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button class="notification-close" onclick="hideNotification()">✕</button>
  `;
  
  // Add to document
  document.body.appendChild(notification);
  
  // Auto-hide after 8 seconds
  notificationTimeout = setTimeout(() => {
    hideNotification();
  }, 8000);
}

function hideNotification() {
  const notification = document.getElementById('notification-banner');
  if (notification) {
    notification.remove();
  }
  if (notificationTimeout) {
    clearTimeout(notificationTimeout);
    notificationTimeout = null;
  }
}

// Settings modal functions
async function openSettingsModal() {
  // Load current hotkey
  try {
    currentSavedHotkey = await window.electronAPI.getHotkey();
    hotkeyInput.value = currentSavedHotkey;
    recordedHotkey = currentSavedHotkey;
    settingsModal.classList.add('active');
    clearHotkeyStatus();
  } catch (error) {
    console.error('Error loading hotkey:', error);
    showHotkeyStatus('Error loading settings', 'error');
  }
}

function closeSettingsModal() {
  settingsModal.classList.remove('active');
  isRecordingHotkey = false;
  recordHotkeyBtn.textContent = 'Record';
  recordHotkeyBtn.classList.remove('recording');
  saveHotkeyBtn.disabled = true;
  clearHotkeyStatus();
}

function startRecordingHotkey() {
  if (isRecordingHotkey) {
    // Stop recording
    isRecordingHotkey = false;
    recordHotkeyBtn.textContent = 'Record';
    recordHotkeyBtn.classList.remove('recording');
  } else {
    // Start recording
    isRecordingHotkey = true;
    recordHotkeyBtn.textContent = 'Recording...';
    recordHotkeyBtn.classList.add('recording');
    hotkeyInput.value = '';
    hotkeyInput.focus();
    showHotkeyStatus('Press your desired key combination...', 'info');
  }
}

function handleHotkeyInput(e) {
  if (!isRecordingHotkey) return;
  
  e.preventDefault();
  e.stopPropagation();
  
  // Build the accelerator string from the key event
  const modifiers = [];
  
  if (e.ctrlKey || e.metaKey) {
    modifiers.push('CommandOrControl');
  }
  if (e.altKey) {
    modifiers.push('Alt');
  }
  if (e.shiftKey) {
    modifiers.push('Shift');
  }
  
  // Get the key (ignore modifier keys themselves)
  const key = e.key;
  const ignoredKeys = ['Control', 'Alt', 'Shift', 'Meta', 'OS', 'Command'];
  
  if (ignoredKeys.includes(key)) {
    // Just modifiers pressed, show current combination
    if (modifiers.length > 0) {
      hotkeyInput.value = modifiers.join('+');
    }
    return;
  }
  
  // Validate that we have at least one modifier
  if (modifiers.length === 0) {
    showHotkeyStatus('Please use at least one modifier key (Ctrl, Alt, Shift)', 'error');
    return;
  }
  
  // Convert key to Electron accelerator format
  let acceleratorKey = key;
  
  // Handle special keys
  const keyMap = {
    ' ': 'Space',
    'ArrowUp': 'Up',
    'ArrowDown': 'Down',
    'ArrowLeft': 'Left',
    'ArrowRight': 'Right',
    'Escape': 'Esc',
    'Delete': 'Delete',
    'Backspace': 'Backspace',
    'Enter': 'Return',
    'Tab': 'Tab'
  };
  
  if (keyMap[key]) {
    acceleratorKey = keyMap[key];
  } else if (key.length === 1) {
    // Single character - convert to uppercase
    acceleratorKey = key.toUpperCase();
  }
  
  // Build the final accelerator
  const hotkey = [...modifiers, acceleratorKey].join('+');
  hotkeyInput.value = hotkey;
  recordedHotkey = hotkey;
  
  // Stop recording
  isRecordingHotkey = false;
  recordHotkeyBtn.textContent = 'Record';
  recordHotkeyBtn.classList.remove('recording');
  
  // Enable save button if hotkey changed
  if (hotkey !== currentSavedHotkey) {
    saveHotkeyBtn.disabled = false;
    showHotkeyStatus('Press "Save Hotkey" to apply this combination', 'success');
  } else {
    saveHotkeyBtn.disabled = true;
    showHotkeyStatus('This is already your current hotkey', 'info');
  }
}

async function saveHotkey() {
  if (!recordedHotkey) {
    showHotkeyStatus('No hotkey recorded', 'error');
    return;
  }
  
  try {
    showHotkeyStatus('Saving hotkey...', 'info');
    const result = await window.electronAPI.updateHotkey(recordedHotkey);
    
    if (result.success) {
      currentSavedHotkey = recordedHotkey;
      saveHotkeyBtn.disabled = true;
      
      const formattedHotkey = formatHotkeyForDisplay(recordedHotkey);
      showNotification(`Global hotkey changed to: ${formattedHotkey}`, 'info');
      
      // Update the placeholder text
      await updateHotkeyPlaceholder();
      
      // Close the settings modal
      closeSettingsModal();
    } else {
      showHotkeyStatus(result.error || 'Failed to save hotkey', 'error');
    }
  } catch (error) {
    console.error('Error saving hotkey:', error);
    showHotkeyStatus('Error saving hotkey: ' + error.message, 'error');
  }
}

async function resetHotkey() {
  const defaultHotkey = 'CommandOrControl+Shift+D';
  
  try {
    showHotkeyStatus('Resetting to default...', 'info');
    const result = await window.electronAPI.updateHotkey(defaultHotkey);
    
    if (result.success) {
      currentSavedHotkey = defaultHotkey;
      recordedHotkey = defaultHotkey;
      hotkeyInput.value = defaultHotkey;
      saveHotkeyBtn.disabled = true;
      showHotkeyStatus('Reset to default hotkey', 'success');
      
      const formattedHotkey = formatHotkeyForDisplay(defaultHotkey);
      showNotification(`Global hotkey reset to: ${formattedHotkey}`, 'info');
      
      // Update the placeholder text
      await updateHotkeyPlaceholder();
    } else {
      showHotkeyStatus(result.error || 'Failed to reset hotkey', 'error');
    }
  } catch (error) {
    console.error('Error resetting hotkey:', error);
    showHotkeyStatus('Error resetting hotkey: ' + error.message, 'error');
  }
}

function showHotkeyStatus(message, type = 'info') {
  hotkeyStatus.textContent = message;
  hotkeyStatus.className = `hotkey-status hotkey-status-${type}`;
  hotkeyStatus.style.display = 'block';
}

function clearHotkeyStatus() {
  hotkeyStatus.textContent = '';
  hotkeyStatus.style.display = 'none';
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
