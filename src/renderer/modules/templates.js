// Template management - CRUD operations and UI rendering

import { getDomElements } from './dom.js';
import { escapeHtml } from './utils.js';
import { containsInputPlaceholder } from './utils.js';
import { showNotification } from './notifications.js';
import {
  getTemplates,
  getSelectedTemplate,
  getCurrentChatbot,
  setTemplates,
  setSelectedTemplate
} from './state.js';

/**
 * Load templates from database
 */
export async function loadTemplates() {
  try {
    const templates = await window.electronAPI.getTemplates();
    setTemplates(templates);
    renderTemplates();
    
    // Auto-select template on launch (last selected or first in list)
    if (templates.length > 0 && !getSelectedTemplate()) {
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

/**
 * Render templates in the sidebar
 */
export function renderTemplates() {
  const dom = getDomElements();
  const templates = getTemplates();
  const selectedTemplate = getSelectedTemplate();
  
  dom.templateList.innerHTML = '';
  
  if (templates.length === 0) {
    dom.templateList.innerHTML = '<div style="padding: 20px; text-align: center; color: #888;">No templates yet.<br>Click "+ New" to create one.</div>';
    return;
  }
  
  templates.forEach(template => {
    const templateElement = createTemplateElement(template, selectedTemplate);
    dom.templateList.appendChild(templateElement);
  });
}

/**
 * Create template DOM element
 * @param {Object} template - Template data
 * @param {Object} selectedTemplate - Currently selected template
 * @returns {HTMLElement} - Template list item element
 */
function createTemplateElement(template, selectedTemplate) {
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
    // Dispatch custom event for modal to handle
    window.dispatchEvent(new CustomEvent('openEditModal', { detail: template }));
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

/**
 * Select a template
 * @param {Object} template - Template to select
 * @param {boolean} skipPersistence - Skip saving to localStorage
 */
export function selectTemplate(template, skipPersistence = false) {
  setSelectedTemplate(template);
  renderTemplates();
  
  // Save to localStorage for persistence
  if (!skipPersistence) {
    localStorage.setItem('lastSelectedTemplateId', template.id.toString());
  }
  
  const dom = getDomElements();
  
  // Update chatbot URL if needed
  const urls = {
    'chatgpt': 'https://chatgpt.com/',    
    'gemini': 'https://gemini.google.com/'
  };
  
  if (urls[template.chatbot]) {
    dom.chatbotUrl.value = urls[template.chatbot];
    dom.chatbotName.textContent = template.chatbot.charAt(0).toUpperCase() + template.chatbot.slice(1);
    
    // Get current chatbot state
    const currentChatbot = getCurrentChatbot();
    
    // Load webview if chatbot changed or if no chatbot is currently loaded (initial state)
    if (currentChatbot !== template.chatbot) {
      console.log(`[Template Selection] Chatbot changed from '${currentChatbot}' to '${template.chatbot}' - loading webview`);
      // Dispatch custom event for app to handle webview loading with chatbot type
      window.dispatchEvent(new CustomEvent('loadChatbotUrl', { 
        detail: { chatbotType: template.chatbot } 
      }));
      // Note: State will be updated by navigateAndWaitForChatbot in loader.js
    } else {
      console.log(`[Template Selection] Same chatbot '${template.chatbot}' - skipping webview reload`);
    }
  }
}

/**
 * Save template (add or update)
 * @param {Object} templateData - Template data
 * @param {number|null} editingTemplateId - ID of template being edited (null for new)
 */
export async function saveTemplate(templateData, editingTemplateId) {  
  try {
    if (!containsInputPlaceholder(templateData?.prompt)) {      
      showNotification('Template prompt must include {{input}} placeholder', 'error');
      return;
    }

    if (editingTemplateId) {
      await window.electronAPI.updateTemplate(editingTemplateId, templateData);
    } else {
      await window.electronAPI.addTemplate(templateData);
    }
    
    await loadTemplates();
  } catch (error) {
    console.error('Error saving template:', error);
    throw error; // Re-throw for modal to handle
  }
}

/**
 * Delete a template
 * @param {number} id - Template ID
 */
export async function deleteTemplate(id) {
  try {
    await window.electronAPI.deleteTemplate(id);
    
    const selectedTemplate = getSelectedTemplate();
    if (selectedTemplate && selectedTemplate.id === id) {
      setSelectedTemplate(null);
    }
    
    await loadTemplates();
  } catch (error) {
    console.error('Error deleting template:', error);
    alert('Error deleting template');
  }
}
