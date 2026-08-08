// Template management - CRUD operations and UI rendering

import { getDomElements } from './dom.js';
import { escapeHtml, formatHotkeyForDisplay } from './utils.js';
import { showNotification } from './notifications.js';
import {
  getTemplates,
  getSelectedTemplate,
  setTemplates,
  setSelectedTemplate,
  getTemplateParams,
  setTemplateParams
} from './state.js';
import { extractParameters } from './utils.js';
import { isChatTool } from './main-window/pure-utils.js';

/**
 * Run a template directly from the main window in deferred pre-send mode.
 * @param {Object} template - Template to run
 */
async function runTemplateFromMain(template) {
  if (!template?.id) return;
  const result = await window.electronAPI.runTemplateFromMain(template.id);
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to run template');
  }
}

/**
 * Load templates from database
 */
export async function loadTemplates() {
  try {
    const templates = await window.electronAPI.getTemplates();
    setTemplates(templates);
 
    // Restore pinned default template if exists (mirror into localStorage for fast renderer usage)
    let defaultTemplateId = null;
    try {
      const raw = await window.electronAPI.getDefaultTemplateId();
      defaultTemplateId = raw ? Number(raw) : null;
      localStorage.setItem('defaultTemplateId', raw || '');
    } catch (err) {
      console.warn('[Templates] Failed to load default template id:', err?.message || err);
    }

    renderTemplates();
    
    // Auto-select template on launch (last selected or first in list)
    if (templates.length > 0 && !getSelectedTemplate()) {
      // Prefer pinned default template
      if (defaultTemplateId) {
        const pinned = templates.find(t => t.id === defaultTemplateId);
        if (pinned) {
          console.log('[Auto-Select] Selecting pinned default template:', pinned.name);
          selectTemplate(pinned, true);
          return;
        }
      }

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

    window.dispatchEvent(new CustomEvent('templates-changed'));
  } catch (error) {
    console.error('Error loading templates:', error);
  }
}

/**
 * Render templates in the sidebar
 */
export function renderTemplates() {
  const dom = getDomElements();
  if (!dom.templateList) return;
  const templates = getTemplates();
  const selectedTemplate = getSelectedTemplate();
  
  dom.templateList.innerHTML = '';
  
  if (templates.length === 0) {
    dom.templateList.innerHTML = '<div style="padding: 20px; text-align: center; color: #888;">No actions yet.<br>Click "+ New" to create one.</div>';
    return;
  }
  
  // Render pinned default template first (if any)
  const defaultTemplateIdRaw = localStorage.getItem('defaultTemplateId');
  const defaultTemplateId = defaultTemplateIdRaw ? Number(defaultTemplateIdRaw) : null;

  const sortedTemplates = [...templates];
  if (defaultTemplateId) {
    sortedTemplates.sort((a, b) => {
      if (a.id === defaultTemplateId) return -1;
      if (b.id === defaultTemplateId) return 1;
      return 0;
    });
  }

  sortedTemplates.forEach(template => {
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
  
  const defaultTemplateIdRaw = localStorage.getItem('defaultTemplateId');
  const defaultTemplateId = defaultTemplateIdRaw ? Number(defaultTemplateIdRaw) : null;
  const isPinned = defaultTemplateId && template.id === defaultTemplateId;
  const templateHotkey = (template?.templateHotkey ?? template?.template_hotkey ?? '').trim();
  const formattedTemplateHotkey = templateHotkey ? formatHotkeyForDisplay(templateHotkey) : '';

  div.innerHTML = `
    <div class="template-item-header">
      <div class="template-item-name">${escapeHtml(template.name)}</div>
      <div class="template-item-actions">
        <button class="pin-btn" data-id="${template.id}" title="${isPinned ? 'Unpin default' : 'Pin as default'}">${isPinned ? '⭐' : '✩'}</button>
        <button class="run-btn" data-id="${template.id}" title="Run action">&#9654;</button>
        <button class="edit-btn" data-id="${template.id}" title="Edit">✎</button>
        <button class="delete-btn" data-id="${template.id}" title="Delete">🗑</button>
      </div>
    </div>
    <div class="template-item-info">
      <span>${extractParameters(template.prompt).length} params</span>
      ${formattedTemplateHotkey ? `<span class="template-item-badge">${escapeHtml(formattedTemplateHotkey)}</span>` : ''}
      ${isPinned ? '<span class="template-item-badge">Default</span>' : ''}
    </div>
    <div class="template-item-preview">${escapeHtml(template.prompt.substring(0, 60))}...</div>
  `;
  
  // Click to select template
  div.addEventListener('click', (e) => {
    if (!e.target.classList.contains('edit-btn') && !e.target.classList.contains('delete-btn') && !e.target.classList.contains('pin-btn') && !e.target.classList.contains('run-btn')) {
      selectTemplate(template);
    }
  });
  
  // Pin/unpin button
  div.querySelector('.pin-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      const currentRaw = await window.electronAPI.getDefaultTemplateId();
      const currentId = currentRaw ? Number(currentRaw) : null;
      const nextId = currentId === template.id ? '' : String(template.id);

      const res = await window.electronAPI.setDefaultTemplateId(nextId);
      if (!res?.success) {
        showNotification(res?.error || 'Failed to update default action', 'error');
        return;
      }

      // Mirror into localStorage for fast renderer-side rendering order
      localStorage.setItem('defaultTemplateId', res.id || '');
      renderTemplates();
    } catch (err) {
      console.error('[Templates] Failed to pin/unpin template:', err);
      showNotification('Failed to update default action', 'error');
    }
  });

  // Run button
  div.querySelector('.run-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      selectTemplate(template);
      await runTemplateFromMain(template);
    } catch (err) {
      console.error('[Templates] Failed to run template from main window:', err);
      showNotification('Failed to run action', 'error');
    }
  });

  // Edit button
  div.querySelector('.edit-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    // Dispatch custom event for modal to handle
    window.dispatchEvent(new CustomEvent('openEditModal', { detail: template }));
  });
  
  // Delete button
  const deleteBtn = div.querySelector('.delete-btn');
  if (isChatTool(template)) {
    if (deleteBtn) deleteBtn.remove();
  } else if (deleteBtn) {
    deleteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const confirmResult = await window.electronAPI.showConfirmDialog({
        title: 'Delete Action',
        message: `Delete action "${template.name}"?`,
        detail: 'This action will be permanently removed from your library.',
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel'
      });
      if (!confirmResult?.confirmed) return;
      await deleteTemplate(template.id);
    });
  }
  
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
  
  // Render parameters
  renderParameters(template);
}

/**
 * Render parameter dropdowns for the selected template
 * @param {Object} template 
 */
function renderParameters(template) {
  const dom = getDomElements();
  if (!dom.parameterContainer) return;
  if (!template) return;
  
  dom.parameterContainer.innerHTML = '';
  
  const params = extractParameters(template.prompt);
  if (params.length === 0) return;

  const currentParams = getTemplateParams(template.id);

  params.forEach(param => {
    // Create select wrapper/element
    const select = document.createElement('select');
    select.className = 'parameter-select';
    select.title = param.name;
    
    // Create options
    param.options.forEach(option => {
      const optEl = document.createElement('option');
      optEl.value = option;
      optEl.textContent = `${param.name}: ${option}`;
      select.appendChild(optEl);
    });

    // Set selected value
    const savedValue = currentParams[param.name];
    if (savedValue && param.options.includes(savedValue)) {
      select.value = savedValue;
    } else {
      select.value = param.options[0]; // Default to first
      // Update state to match default if not set
      currentParams[param.name] = param.options[0];
      setTemplateParams(template.id, currentParams);
    }

    // Handle change
    select.addEventListener('change', (e) => {
      const newValue = e.target.value;
      const updatedParams = getTemplateParams(template.id);
      updatedParams[param.name] = newValue;
      setTemplateParams(template.id, updatedParams);
      console.log(`[Parameters] Updated ${param.name} to ${newValue} for template ${template.id}`);
    });

    dom.parameterContainer.appendChild(select);
  });
}

/**
 * Save template (add or update)
 * @param {Object} templateData - Template data
 * @param {number|null} editingTemplateId - ID of template being edited (null for new)
 */
export async function saveTemplate(templateData, editingTemplateId) {  
  try {
    if (editingTemplateId) {
      await window.electronAPI.updateTemplate(editingTemplateId, templateData);
    } else {
      await window.electronAPI.addTemplate(templateData);
    }
    
    await loadTemplates();
    
    // If we just edited the currently selected template, re-render parameters
    const selectedTemplate = getSelectedTemplate();
    if (editingTemplateId && selectedTemplate && selectedTemplate.id === editingTemplateId) {
      // We need to get the updated template object from the loaded list
      const updatedTemplate = getTemplates().find(t => t.id === editingTemplateId);
      if (updatedTemplate) {
        selectTemplate(updatedTemplate, true);
      }
    }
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
    // If deleting pinned default template, clear it first
    try {
      const defaultIdRaw = await window.electronAPI.getDefaultTemplateId();
      const defaultId = defaultIdRaw ? Number(defaultIdRaw) : null;
      if (defaultId && defaultId === id) {
        await window.electronAPI.setDefaultTemplateId('');
        localStorage.setItem('defaultTemplateId', '');
      }
    } catch (err) {
      console.warn('[Templates] Failed to clear default template before delete:', err?.message || err);
    }

    await window.electronAPI.deleteTemplate(id);
    
    const selectedTemplate = getSelectedTemplate();
    if (selectedTemplate && selectedTemplate.id === id) {
      setSelectedTemplate(null);
    }
    
    await loadTemplates();
  } catch (error) {
    console.error('Error deleting template:', error);
    showNotification('Error deleting action', 'error');
  }
}
