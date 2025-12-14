// State management
let templates = [];
let selectedTemplate = null;
let currentSelectedText = '';
let editingTemplateId = null;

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

// Initialize the application
async function init() {
  await loadTemplates();
  setupEventListeners();
  
  // Listen for selected text captured by global hotkey
  window.electronAPI.onSelectedTextCaptured((text) => {
    currentSelectedText = text;
    selectedTextArea.value = text;
    hideNotification(); // Hide any previous error messages
  });
  
  // Listen for text capture failure
  window.electronAPI.onTextCaptureFailed(() => {
    showNotification('Could not capture selected text. Please select text and press Ctrl+C, then try Ctrl+Alt+Space again.', 'error');
  });
}

// Load templates from database
async function loadTemplates() {
  try {
    templates = await window.electronAPI.getTemplates();
    renderTemplates();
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
function selectTemplate(template) {
  selectedTemplate = template;
  renderTemplates();
  
  // Update chatbot URL if needed
  const urls = {
    'chatgpt': 'https://chatgpt.com/',
    'claude': 'https://claude.ai/',
    'gemini': 'https://gemini.google.com/'
  };
  
  if (urls[template.chatbot]) {
    chatbotUrl.value = urls[template.chatbot];
    chatbotName.textContent = template.chatbot.charAt(0).toUpperCase() + template.chatbot.slice(1);
    loadChatbotUrl();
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
  chatbotWebview.addEventListener('dom-ready', () => {
    console.log('WebView loaded');
    // Open DevTools on right-click for debugging
    chatbotWebview.openDevTools();
  });
  
  // Log webview console messages to main console
  chatbotWebview.addEventListener('console-message', (e) => {
    console.log(`[WebView Console] ${e.level}: ${e.message} (line ${e.line})`);
  });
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

// Monitor chatbot response for auto-replace
function monitorChatbotResponse() {
  const script = `
    (function() {
      // Simple approach: wait and get the last message
      setTimeout(() => {
        const messages = document.querySelectorAll('[data-message-author-role="assistant"], .markdown, .prose');
        if (messages.length > 0) {
          const lastMessage = messages[messages.length - 1];
          return lastMessage.textContent || lastMessage.innerText;
        }
        return null;
      }, 5000);
    })();
  `;
  
  setTimeout(() => {
    chatbotWebview.executeJavaScript(script)
      .then(async (response) => {
        if (response) {
          console.log('Got response:', response.substring(0, 100));
          // Paste back to original application
          await window.electronAPI.pasteToApp(response, true);
        }
      })
      .catch(err => {
        console.error('Error getting response:', err);
      });
  }, 8000); // Wait 8 seconds for response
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

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
