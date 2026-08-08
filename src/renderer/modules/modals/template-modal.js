// Template modal management (add/edit templates)

import { getDomElements } from '../dom.js';
import { saveTemplate } from '../templates.js';
import { getEditingTemplateId, setEditingTemplateId } from '../state.js';
import { buildAcceleratorFromKeyboardEvent } from '../accelerators.js';
import { isChatTool } from '../main-window/pure-utils.js';

let isRecordingTemplateHotkey = false;
let recordedTemplateHotkey = null;
let isTemplateModalBackdropPointerDown = false;

/**
 * Open modal in add mode
 */
export function openAddModal() {
  setEditingTemplateId(null);
  const dom = getDomElements();
  dom.templateModalTitle.textContent = 'Add Action';
  dom.templateForm.reset();
  if (dom.templateNameInput) {
    dom.templateNameInput.disabled = false;
    dom.templateNameInput.title = '';
  }
  if (dom.templateAllowPreSendInputCheckbox) dom.templateAllowPreSendInputCheckbox.checked = false;
  if (dom.templateAllowScreenshotInputCheckbox) dom.templateAllowScreenshotInputCheckbox.checked = false;
  if (dom.templateEnableWebSearchCheckbox) dom.templateEnableWebSearchCheckbox.checked = false;
  if (dom.templateEnableWebFetchCheckbox) dom.templateEnableWebFetchCheckbox.checked = false;
  if (dom.templateReasoningEffortSelect) dom.templateReasoningEffortSelect.value = '';
  setTemplateHotkeyValue(null);
  if (isRecordingTemplateHotkey) {
    void window.electronAPI.enableHotkey();
  }
  stopTemplateHotkeyRecording();
  clearTemplateHotkeyStatus();
  dom.templateModal.classList.add('active');
}

/**
 * Open modal in edit mode
 * @param {Object} template - Template to edit
 */
export function openEditModal(template) {
  setEditingTemplateId(template.id);
  const dom = getDomElements();
  dom.templateModalTitle.textContent = 'Edit Action';
  dom.templateNameInput.value = template.name;
  const isChat = isChatTool(template);
  if (dom.templateNameInput) {
    dom.templateNameInput.disabled = isChat;
    dom.templateNameInput.title = isChat ? 'The built-in Chat action cannot be renamed.' : '';
  }
  dom.templatePromptInput.value = template.prompt;
  if (dom.templateAllowPreSendInputCheckbox) {
    dom.templateAllowPreSendInputCheckbox.checked = !!(
      template.allowPreSendInput ??
      template.allow_pre_send_input ??
      template.allowImageInput ??
      template.allow_image_input ??
      template.allowPdfInput ??
      template.allow_pdf_input
    );
  }
  if (dom.templateAllowScreenshotInputCheckbox) {
    dom.templateAllowScreenshotInputCheckbox.checked = !!(
      template.allowScreenshotInput ??
      template.allow_screenshot_input
    );
  }
  if (dom.templateEnableWebSearchCheckbox) {
    dom.templateEnableWebSearchCheckbox.checked = !!(template.enableWebSearch ?? template.enable_web_search);
  }
  if (dom.templateEnableWebFetchCheckbox) {
    dom.templateEnableWebFetchCheckbox.checked = !!(template.enableWebFetch ?? template.enable_web_fetch);
  }
  if (dom.templateReasoningEffortSelect) {
    dom.templateReasoningEffortSelect.value = template.reasoningEffort ?? template.reasoning_effort ?? '';
  }
  setTemplateHotkeyValue(template.templateHotkey ?? template.template_hotkey ?? null);
  if (isRecordingTemplateHotkey) {
    void window.electronAPI.enableHotkey();
  }
  stopTemplateHotkeyRecording();
  clearTemplateHotkeyStatus();
  dom.templateModal.classList.add('active');
}

/**
 * Close the template modal
 */
export function closeModal() {
  const dom = getDomElements();
  dom.templateModal.classList.remove('active');
  dom.templateForm.reset();
  if (dom.templateNameInput) {
    dom.templateNameInput.disabled = false;
    dom.templateNameInput.title = '';
  }
  if (dom.templateAllowPreSendInputCheckbox) dom.templateAllowPreSendInputCheckbox.checked = false;
  if (dom.templateAllowScreenshotInputCheckbox) dom.templateAllowScreenshotInputCheckbox.checked = false;
  if (dom.templateEnableWebSearchCheckbox) dom.templateEnableWebSearchCheckbox.checked = false;
  if (dom.templateEnableWebFetchCheckbox) dom.templateEnableWebFetchCheckbox.checked = false;
  if (dom.templateReasoningEffortSelect) dom.templateReasoningEffortSelect.value = '';
  setTemplateHotkeyValue(null);
  if (isRecordingTemplateHotkey) {
    void window.electronAPI.enableHotkey();
  }
  stopTemplateHotkeyRecording();
  clearTemplateHotkeyStatus();
  setEditingTemplateId(null);
}

/**
 * Normalize template hotkey values to a clean string or null.
 * @param {string|null|undefined} value - Raw hotkey value
 * @returns {string|null}
 */
function normalizeTemplateHotkey(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Persist local modal state and update input text for template hotkey.
 * @param {string|null|undefined} hotkey - New hotkey value
 */
function setTemplateHotkeyValue(hotkey) {
  const dom = getDomElements();
  const normalized = normalizeTemplateHotkey(hotkey);
  recordedTemplateHotkey = normalized;
  if (dom.templateHotkeyInput) {
    dom.templateHotkeyInput.value = normalized || '';
  }
}

/**
 * Show template hotkey status in the template modal.
 * @param {string} message - Status message
 * @param {'info'|'success'|'error'} type - Status variant
 */
function showTemplateHotkeyStatus(message, type = 'info') {
  const dom = getDomElements();
  if (!dom.templateHotkeyStatus) return;
  dom.templateHotkeyStatus.textContent = message;
  dom.templateHotkeyStatus.className = `hotkey-status hotkey-status-${type}`;
  dom.templateHotkeyStatus.style.display = 'block';
}

/**
 * Clear template hotkey status message.
 */
function clearTemplateHotkeyStatus() {
  const dom = getDomElements();
  if (!dom.templateHotkeyStatus) return;
  dom.templateHotkeyStatus.textContent = '';
  dom.templateHotkeyStatus.style.display = 'none';
}

/**
 * Start template-hotkey recording mode.
 */
async function startTemplateHotkeyRecording() {
  const dom = getDomElements();
  if (!dom.recordTemplateHotkeyBtn) return;

  if (isRecordingTemplateHotkey) {
    stopTemplateHotkeyRecording();
    await window.electronAPI.enableHotkey();
    return;
  }

  await window.electronAPI.disableHotkey();
  isRecordingTemplateHotkey = true;
  dom.recordTemplateHotkeyBtn.textContent = 'Recording...';
  dom.recordTemplateHotkeyBtn.classList.add('recording');
  if (dom.templateHotkeyInput) {
    dom.templateHotkeyInput.focus();
  }
  showTemplateHotkeyStatus('Press your desired key combination...', 'info');
}

/**
 * Exit template-hotkey recording mode and reset controls.
 */
function stopTemplateHotkeyRecording() {
  const dom = getDomElements();
  isRecordingTemplateHotkey = false;
  if (dom.recordTemplateHotkeyBtn) {
    dom.recordTemplateHotkeyBtn.textContent = 'Record';
    dom.recordTemplateHotkeyBtn.classList.remove('recording');
  }
}
async function handleTemplateHotkeyInput(event) {
  if (!isRecordingTemplateHotkey) return;

  event.preventDefault();
  event.stopPropagation();

  const parsed = buildAcceleratorFromKeyboardEvent(event);
  if (parsed.incomplete) {
    const dom = getDomElements();
    if (dom.templateHotkeyInput) {
      dom.templateHotkeyInput.value = parsed.hotkey || '';
    }
    return;
  }

  if (parsed.error) {
    showTemplateHotkeyStatus(parsed.error, 'error');
    stopTemplateHotkeyRecording();
    await window.electronAPI.enableHotkey();
    return;
  }

  setTemplateHotkeyValue(parsed.hotkey);
  showTemplateHotkeyStatus('Action hotkey recorded.', 'success');
  stopTemplateHotkeyRecording();
  await window.electronAPI.enableHotkey();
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
    templateHotkey: recordedTemplateHotkey,
    allowPreSendInput: !!dom.templateAllowPreSendInputCheckbox?.checked,
    allowScreenshotInput: !!dom.templateAllowScreenshotInputCheckbox?.checked,
    enableWebSearch: !!dom.templateEnableWebSearchCheckbox?.checked,
    enableWebFetch: !!dom.templateEnableWebFetchCheckbox?.checked,
    reasoningEffort: dom.templateReasoningEffortSelect ? dom.templateReasoningEffortSelect.value : null
  };  
  
  try {
    await saveTemplate(templateData, getEditingTemplateId());
    closeModal();
  } catch (error) {
    console.error('Error saving action:', error);
    showTemplateHotkeyStatus(error?.message || 'Error saving action', 'error');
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
  
  // Close only for intentional backdrop click (down + up on backdrop).
  dom.templateModal.addEventListener('pointerdown', (e) => {
    isTemplateModalBackdropPointerDown = (e.target === dom.templateModal);
  });
  dom.templateModal.addEventListener('click', (e) => {
    const isBackdropClick = (e.target === dom.templateModal);
    if (isBackdropClick && isTemplateModalBackdropPointerDown) {
      closeModal();
    }
    isTemplateModalBackdropPointerDown = false;
  });
  
  // Template form submit
  dom.templateForm.addEventListener('submit', handleTemplateFormSubmit);
  dom.recordTemplateHotkeyBtn?.addEventListener('click', startTemplateHotkeyRecording);
  dom.clearTemplateHotkeyBtn?.addEventListener('click', () => {
    setTemplateHotkeyValue(null);
    clearTemplateHotkeyStatus();
  });
  dom.templateHotkeyInput?.addEventListener('keydown', handleTemplateHotkeyInput);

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
