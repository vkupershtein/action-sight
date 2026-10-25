import { getDomElements } from '../dom.js';
import { saveTemplate } from '../templates.js';
import { getEditingTemplateId, setEditingTemplateId } from '../state.js';
import { buildAcceleratorFromKeyboardEvent } from '../accelerators.js';
import { isChatTool } from '../main-window/pure-utils.js';
import { formatHotkeyForDisplay } from '../utils.js';

let isRecordingTemplateHotkey = false;
let recordedTemplateHotkey = null;
let isTemplateModalBackdropPointerDown = false;

/**
 * Update submit button disabled state based on form input validity.
 * @returns {void}
 */
function updateSubmitButtonState() {
  const dom = getDomElements();
  if (!dom.templateSubmitBtn) return;
  const nameValid = Boolean(dom.templateNameInput?.value?.trim());
  const promptValid = Boolean(dom.templatePromptInput?.value?.trim());
  dom.templateSubmitBtn.disabled = !(nameValid && promptValid);
}

/**
 * Open modal in add mode.
 * @returns {void}
 */
export function openAddModal() {
  setEditingTemplateId(null);
  const dom = getDomElements();
  if (dom.templateModalTitle) {
    dom.templateModalTitle.textContent = 'ADD ACTION';
  }
  if (dom.templateSubmitBtn) {
    dom.templateSubmitBtn.textContent = 'Add Action';
  }
  dom.templateForm?.reset();
  if (dom.templateNameInput) {
    dom.templateNameInput.disabled = false;
    dom.templateNameInput.title = '';
  }
  if (dom.templateAllowPreSendInputCheckbox) dom.templateAllowPreSendInputCheckbox.checked = false;
  if (dom.templateAllowScreenshotInputCheckbox) dom.templateAllowScreenshotInputCheckbox.checked = false;
  if (dom.templateEnableWebAccessCheckbox) dom.templateEnableWebAccessCheckbox.checked = false;
  if (dom.templateReasoningEffortSelect) dom.templateReasoningEffortSelect.value = '';
  setTemplateHotkeyValue(null);
  if (isRecordingTemplateHotkey) {
    void window.electronAPI.enableHotkey();
  }
  stopTemplateHotkeyRecording();
  clearTemplateHotkeyStatus();
  updateSubmitButtonState();
  dom.templateModal?.classList.add('active');
}

/**
 * Open modal in edit mode.
 * @param {Object} template - Template to edit.
 * @returns {void}
 */
export function openEditModal(template) {
  setEditingTemplateId(template.id);
  const dom = getDomElements();
  if (dom.templateModalTitle) {
    dom.templateModalTitle.textContent = 'EDIT ACTION';
  }
  if (dom.templateSubmitBtn) {
    dom.templateSubmitBtn.textContent = 'Save Changes';
  }
  if (dom.templateNameInput) {
    dom.templateNameInput.value = template.name;
    const isChat = isChatTool(template);
    dom.templateNameInput.disabled = isChat;
    dom.templateNameInput.title = isChat ? 'The built-in Chat action cannot be renamed.' : '';
  }
  if (dom.templatePromptInput) {
    dom.templatePromptInput.value = template.prompt;
  }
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
  if (dom.templateEnableWebAccessCheckbox) {
    dom.templateEnableWebAccessCheckbox.checked = !!(
      template.enableWebSearch ??
      template.enable_web_search ??
      template.enableWebFetch ??
      template.enable_web_fetch
    );
  }
  if (dom.templateReasoningEffortSelect) {
    dom.templateReasoningEffortSelect.value = (template.reasoningEffort ?? template.reasoning_effort) || 'none';
  }
  setTemplateHotkeyValue(template.templateHotkey ?? template.template_hotkey ?? null);
  if (isRecordingTemplateHotkey) {
    void window.electronAPI.enableHotkey();
  }
  stopTemplateHotkeyRecording();
  clearTemplateHotkeyStatus();
  updateSubmitButtonState();
  dom.templateModal?.classList.add('active');
}

/**
 * Close the template modal.
 * @returns {void}
 */
export function closeModal() {
  const dom = getDomElements();
  dom.templateModal?.classList.remove('active');
  dom.templateForm?.reset();
  if (dom.templateNameInput) {
    dom.templateNameInput.disabled = false;
    dom.templateNameInput.title = '';
  }
  if (dom.templateAllowPreSendInputCheckbox) dom.templateAllowPreSendInputCheckbox.checked = false;
  if (dom.templateAllowScreenshotInputCheckbox) dom.templateAllowScreenshotInputCheckbox.checked = false;
  if (dom.templateEnableWebAccessCheckbox) dom.templateEnableWebAccessCheckbox.checked = false;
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
 * @param {string|null|undefined} value - Raw hotkey value.
 * @returns {string|null}
 */
function normalizeTemplateHotkey(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Persist local modal state and update input text for template hotkey.
 * @param {string|null|undefined} hotkey - New hotkey value.
 * @returns {void}
 */
function setTemplateHotkeyValue(hotkey) {
  const dom = getDomElements();
  const normalized = normalizeTemplateHotkey(hotkey);
  recordedTemplateHotkey = normalized;
  if (dom.templateHotkeyInput) {
    dom.templateHotkeyInput.value = normalized || '';
  }
  if (dom.templateHotkeyDisplayText) {
    dom.templateHotkeyDisplayText.textContent = formatHotkeyForDisplay(normalized) || 'Not Set';
  }
  if (dom.clearTemplateHotkeyBtn) {
    dom.clearTemplateHotkeyBtn.disabled = !normalized;
  }
}

/**
 * Show template hotkey status in the template modal.
 * @param {string} message - Status message.
 * @param {'info'|'success'|'error'} type - Status variant.
 * @returns {void}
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
 * @returns {void}
 */
function clearTemplateHotkeyStatus() {
  const dom = getDomElements();
  if (!dom.templateHotkeyStatus) return;
  dom.templateHotkeyStatus.textContent = '';
  dom.templateHotkeyStatus.style.display = 'none';
}

/**
 * Start template-hotkey recording mode.
 * @returns {Promise<void>}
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
  if (dom.templateHotkeyDisplayText) {
    dom.templateHotkeyDisplayText.textContent = 'Press key...';
  }
  if (dom.templateHotkeyInput) {
    dom.templateHotkeyInput.focus();
  }
  showTemplateHotkeyStatus('Press your desired key combination...', 'info');
}

/**
 * Exit template-hotkey recording mode and reset controls.
 * @returns {void}
 */
function stopTemplateHotkeyRecording() {
  const dom = getDomElements();
  isRecordingTemplateHotkey = false;
  if (dom.recordTemplateHotkeyBtn) {
    dom.recordTemplateHotkeyBtn.textContent = 'Record';
    dom.recordTemplateHotkeyBtn.classList.remove('recording');
  }
  if (dom.templateHotkeyDisplayText) {
    dom.templateHotkeyDisplayText.textContent = formatHotkeyForDisplay(recordedTemplateHotkey) || 'Not Set';
  }
}

/**
 * Handle keydown events during hotkey recording.
 * @param {KeyboardEvent} event - Keyboard event.
 * @returns {Promise<void>}
 */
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
    if (dom.templateHotkeyDisplayText) {
      dom.templateHotkeyDisplayText.textContent = formatHotkeyForDisplay(parsed.hotkey) || 'Press key...';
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
 * Handle template form submission.
 * @param {Event} e - Form submit event.
 * @returns {Promise<void>}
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
    enableWebSearch: !!(dom.templateEnableWebAccessCheckbox?.checked ?? dom.templateEnableWebSearchCheckbox?.checked),
    enableWebFetch: !!(dom.templateEnableWebAccessCheckbox?.checked ?? dom.templateEnableWebFetchCheckbox?.checked),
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
 * Setup template modal event listeners.
 * @returns {void}
 */
export function setupTemplateModalListeners() {
  const dom = getDomElements();

  dom.addTemplateBtn?.addEventListener('click', () => {
    openAddModal();
  });

  window.addEventListener('openEditModal', (e) => {
    openEditModal(e.detail);
  });

  dom.closeTemplateModalBtn?.addEventListener('click', closeModal);
  dom.cancelTemplateModalBtn?.addEventListener('click', closeModal);

  dom.templateModal?.addEventListener('pointerdown', (e) => {
    isTemplateModalBackdropPointerDown = (e.target === dom.templateModal);
  });
  dom.templateModal?.addEventListener('click', (e) => {
    const isBackdropClick = (e.target === dom.templateModal);
    if (isBackdropClick && isTemplateModalBackdropPointerDown) {
      closeModal();
    }
    isTemplateModalBackdropPointerDown = false;
  });

  dom.templateForm?.addEventListener('submit', handleTemplateFormSubmit);
  dom.recordTemplateHotkeyBtn?.addEventListener('click', startTemplateHotkeyRecording);
  dom.clearTemplateHotkeyBtn?.addEventListener('click', () => {
    setTemplateHotkeyValue(null);
    clearTemplateHotkeyStatus();
  });
  dom.templateHotkeyInput?.addEventListener('keydown', handleTemplateHotkeyInput);

  dom.templateNameInput?.addEventListener('input', updateSubmitButtonState);
  dom.templatePromptInput?.addEventListener('input', updateSubmitButtonState);

  dom.insertInputPlaceholderBtn?.addEventListener('click', () => {
    const placeholder = '{{input}}';
    const textarea = dom.templatePromptInput;
    if (!textarea) return;

    textarea.focus();

    const value = textarea.value ?? '';
    const caretStart = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
    const caretEnd = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : caretStart;

    const insertAt = caretEnd;
    const nextValue = value.slice(0, insertAt) + placeholder + value.slice(insertAt);
    textarea.value = nextValue;

    const nextCaret = insertAt + placeholder.length;
    textarea.setSelectionRange(nextCaret, nextCaret);

    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });

  dom.insertParameterPlaceholderBtn?.addEventListener('click', () => {
    const placeholder = '{{Parameter: Option1, Option2}}';
    const textarea = dom.templatePromptInput;
    if (!textarea) return;

    textarea.focus();

    const value = textarea.value ?? '';
    const caretStart = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
    const caretEnd = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : caretStart;

    const insertAt = caretEnd;
    const nextValue = value.slice(0, insertAt) + placeholder + value.slice(insertAt);
    textarea.value = nextValue;

    const selectionStart = insertAt + 2;
    const selectionEnd = selectionStart + 9;
    textarea.setSelectionRange(selectionStart, selectionEnd);

    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
