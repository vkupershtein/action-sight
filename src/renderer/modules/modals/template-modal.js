// Template modal management (add/edit templates)

import { getDomElements } from '../dom.js';
import { saveTemplate } from '../templates.js';
import { showNotification } from '../notifications.js';
import { containsInputPlaceholder } from '../utils.js';
import { getEditingTemplateId, setEditingTemplateId } from '../state.js';

/**
 * Open modal in add mode
 */
export function openAddModal() {
  setEditingTemplateId(null);
  const dom = getDomElements();
  dom.templateModalTitle.textContent = 'Add Template';
  dom.templateForm.reset();
  if (dom.templateAllowImageInputCheckbox) dom.templateAllowImageInputCheckbox.checked = false;
  if (dom.templateAllowPdfInputCheckbox) dom.templateAllowPdfInputCheckbox.checked = false;
  if (dom.templateEnableWebSearchCheckbox) dom.templateEnableWebSearchCheckbox.checked = false;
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
  if (dom.templateAllowImageInputCheckbox) {
    dom.templateAllowImageInputCheckbox.checked = !!(template.allowImageInput ?? template.allow_image_input);
  }
  if (dom.templateAllowPdfInputCheckbox) {
    dom.templateAllowPdfInputCheckbox.checked = !!(template.allowPdfInput ?? template.allow_pdf_input);
  }
  if (dom.templateEnableWebSearchCheckbox) {
    dom.templateEnableWebSearchCheckbox.checked = !!(template.enableWebSearch ?? template.enable_web_search);
  }
  dom.templateModal.classList.add('active');
}

/**
 * Close the template modal
 */
export function closeModal() {
  const dom = getDomElements();
  dom.templateModal.classList.remove('active');
  dom.templateForm.reset();
  if (dom.templateAllowImageInputCheckbox) dom.templateAllowImageInputCheckbox.checked = false;
  if (dom.templateAllowPdfInputCheckbox) dom.templateAllowPdfInputCheckbox.checked = false;
  if (dom.templateEnableWebSearchCheckbox) dom.templateEnableWebSearchCheckbox.checked = false;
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
    allowImageInput: !!dom.templateAllowImageInputCheckbox?.checked,
    allowPdfInput: !!dom.templateAllowPdfInputCheckbox?.checked,
    enableWebSearch: !!dom.templateEnableWebSearchCheckbox?.checked
  };  

  const requiresInputPlaceholder = !templateData.allowImageInput && !templateData.allowPdfInput;
  if (requiresInputPlaceholder && !containsInputPlaceholder(templateData.prompt)) {
    showNotification('Template prompt must include {{input}} unless image/PDF input is enabled', 'error');
    return;
  }
  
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

  // Insert {{input}} placeholder at cursor position in prompt textarea
  dom.insertInputPlaceholderBtn?.addEventListener('click', () => {
    const placeholder = '{{input}}';
    const textarea = dom.templatePromptInput;
    if (!textarea) return;

    // Ensure textarea is focused so selectionStart/End are meaningful
    textarea.focus();

    const value = textarea.value ?? '';
    const caretStart = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
    const caretEnd = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : caretStart;

    // Per UX: insert at caret (do not replace selection)
    const insertAt = caretEnd;
    const nextValue = value.slice(0, insertAt) + placeholder + value.slice(insertAt);
    textarea.value = nextValue;

    const nextCaret = insertAt + placeholder.length;
    textarea.setSelectionRange(nextCaret, nextCaret);

    // Notify any listeners that value changed
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Insert {{Parameter: Options...}} placeholder at cursor position in prompt textarea
  dom.insertParameterPlaceholderBtn?.addEventListener('click', () => {
    const placeholder = '{{Parameter: Option1, Option2}}';
    const textarea = dom.templatePromptInput;
    if (!textarea) return;

    // Ensure textarea is focused
    textarea.focus();

    const value = textarea.value ?? '';
    const caretStart = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
    const caretEnd = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : caretStart;

    const insertAt = caretEnd;
    const nextValue = value.slice(0, insertAt) + placeholder + value.slice(insertAt);
    textarea.value = nextValue;

    // Select the "Parameter" part so user can easily rename it
    const selectionStart = insertAt + 2; // after {{
    const selectionEnd = selectionStart + 9; // length of "Parameter" (9 chars)
    textarea.setSelectionRange(selectionStart, selectionEnd);

    // Notify any listeners that value changed
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
