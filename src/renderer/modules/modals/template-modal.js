// Template modal management (add/edit templates)

import { getDomElements } from '../dom.js';
import { saveTemplate } from '../templates.js';
import { getEditingTemplateId, setEditingTemplateId } from '../state.js';

/**
 * Open modal in add mode
 */
export function openAddModal() {
  setEditingTemplateId(null);
  const dom = getDomElements();
  dom.templateModalTitle.textContent = 'Add Template';
  dom.templateForm.reset();
  dom.templateAutoReplaceCheckbox.checked = false;
  dom.templateModal.classList.add('active');
}

/**
 * Open modal in edit mode
 * @param {Object} template - Template to edit
 */
export function openEditModal(template) {
  setEditingTemplateId(template.id);
  const dom = getDomElements();
  dom.templateModalTitle.textContent = 'Edit Template';
  dom.templateNameInput.value = template.name;
  dom.templatePromptInput.value = template.prompt;
  dom.templateChatbotSelect.value = template.chatbot;
  dom.templateAutoReplaceCheckbox.checked = template.auto_replace === 1;
  dom.templateModal.classList.add('active');
}

/**
 * Close the template modal
 */
export function closeModal() {
  const dom = getDomElements();
  dom.templateModal.classList.remove('active');
  dom.templateForm.reset();
  setEditingTemplateId(null);
}

/**
 * Handle template form submission
 * @param {Event} e - Form submit event
 */
export async function handleTemplateFormSubmit(e) {
  e.preventDefault();
  
  const dom = getDomElements();
  const templateData = {
    name: dom.templateNameInput.value,
    prompt: dom.templatePromptInput.value,
    chatbot: dom.templateChatbotSelect.value,
    auto_replace: dom.templateAutoReplaceCheckbox.checked ? 1 : 0
  };
  
  try {
    await saveTemplate(templateData, getEditingTemplateId());
    closeModal();
  } catch (error) {
    console.error('Error saving template:', error);
    alert('Error saving template');
  }
}

/**
 * Setup template modal event listeners
 */
export function setupTemplateModalListeners() {
  const dom = getDomElements();
  
  // Add template button
  dom.addTemplateBtn.addEventListener('click', () => {
    openAddModal();
  });
  
  // Listen for custom event from templates.js
  window.addEventListener('openEditModal', (e) => {
    openEditModal(e.detail);
  });
  
  // Modal close buttons
  dom.closeTemplateModalBtn.addEventListener('click', closeModal);
  dom.cancelTemplateModalBtn.addEventListener('click', closeModal);
  
  // Click outside modal to close
  dom.templateModal.addEventListener('click', (e) => {
    if (e.target === dom.templateModal) {
      closeModal();
    }
  });
  
  // Template form submit
  dom.templateForm.addEventListener('submit', handleTemplateFormSubmit);
}
