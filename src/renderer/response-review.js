
import { containsInputPlaceholder, extractParameters, replaceInputPlaceholder, replaceParameters } from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { MODEL_OPTIONS } from './config/model-options.js';
import { marked } from '../../node_modules/marked/lib/marked.esm.js';
import DOMPurify from '../../node_modules/dompurify/dist/purify.es.mjs';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

// Response Review Window Logic

const templateNameElement = document.getElementById('templateName');
const responseTextArea = document.getElementById('responseText');
const responseReadView = document.getElementById('responseReadView');
const copyResponseBtn = document.getElementById('copyResponseBtn');
const editModeBtn = document.getElementById('editModeBtn');
const readModeBtn = document.getElementById('readModeBtn');
const responseHint = document.querySelector('.hint');
const replaceBtn = document.getElementById('replaceBtn');
const continueBtn = document.getElementById('continueBtn');
const cancelBtn = document.getElementById('cancelBtn');
const closeBtn = document.getElementById('closeBtn');
const streamingIndicator = document.getElementById('streamingIndicator');
const parameterContainer = document.getElementById('parameterContainer');
const modelContainer = document.getElementById('modelContainer');
const followupTextArea = document.getElementById('followupText');
const followupLabel = document.getElementById('followupLabel');
const sendFollowupBtn = document.getElementById('sendFollowupBtn');
const addAttachmentBtn = document.getElementById('addAttachmentBtn');
const attachmentInput = document.getElementById('attachmentInput');
const attachmentList = document.getElementById('attachmentList');
const composerShell = document.querySelector('.composer-shell');
const parameterToggleBtn = document.getElementById('parameterToggleBtn');
const webSearchToggleBtn = document.getElementById('webSearchToggleBtn');
const parameterPopover = document.getElementById('parameterPopover');

let currentResponseText = '';
let isStreaming = false;
let capturedText = '';
let waitingInterval = null;
let waitingDots = 0;
let waitingPlaceholderText = '';
let deferInitialLlmStart = false;
let hasStartedInitialRequest = false;
let supportsPreSendInput = false;
let selectedAttachments = [];
let composerDragDepth = 0;
let initialComposedInputText = '';
let allowReplaceAction = true;

let templates = [];
let currentTemplate = null;
let currentModel = null;
let initialPromptText = '';
let chatHistoryMessages = [];
let activeRequestMessages = [];
let currentConversationId = '';
let currentTurnIndex = 0;
let hasTemplateParameters = false;
let currentViewMode = 'edit';
let copySuccessTimeout = null;
let resumeConversationMode = false;
let resumeHydrationFailed = false;
let runtimeWebSearchEnabled = false;

const markdownRenderer = new marked.Renderer();
markdownRenderer.html = (html) => {
  const span = document.createElement('span');
  span.textContent = html;
  return span.innerHTML;
};

/**
 * Determine whether this launch should use deferred input composition behavior.
 * @param {Object} template - Active template
 * @returns {boolean}
 */
function shouldUseForcedInitialInputMode(template) {
  if (!deferInitialLlmStart || hasStartedInitialRequest) return false;
  if (templateAllowsPreSendInput(template)) return false;
  return normalizeMessageContent(capturedText).length === 0;
}

/**
 * Build the text currently shown in the response pane.
 * @returns {string}
 */
function getDisplayedResponseText() {
  return waitingPlaceholderText || currentResponseText || '';
}

/**
 * Render markdown output into the read-only view.
 * @param {string} sourceText - Raw markdown input
 */
function renderReadModeContent(sourceText) {
  if (!responseReadView) return;
  const markdownText = typeof sourceText === 'string' ? sourceText : '';
  if (!markdownText.trim()) {
    responseReadView.innerHTML = '<p class="read-placeholder">No response yet.</p>';
    return;
  }

  const rendered = marked.parse(markdownText, {
    gfm: true,
    breaks: true,
    renderer: markdownRenderer
  });
  responseReadView.innerHTML = DOMPurify.sanitize(rendered);
}

/**
 * Open a clicked markdown link in the system browser and block in-window navigation.
 * @param {MouseEvent} event - Click event from read mode container.
 * @returns {Promise<void>}
 */
async function handleReadModeLinkClick(event) {
  const anchor = event?.target?.closest?.('a[href]');
  if (!anchor) return;

  event.preventDefault();
  event.stopPropagation();

  const href = anchor.getAttribute('href') || '';
  if (!href || !window.electronAPI?.openExternalUrl) {
    return;
  }

  try {
    await window.electronAPI.openExternalUrl(href);
  } catch (error) {
    console.warn('[ResponseReview] Failed to open external link:', error?.message || error);
  }
}

/**
 * Synchronize response text across edit and read surfaces.
 * @returns {void}
 */
function syncResponseDisplays() {
  const displayText = getDisplayedResponseText();
  if (responseTextArea && responseTextArea.value !== displayText) {
    responseTextArea.value = displayText;
  }
  renderReadModeContent(displayText);
  updateCopyResponseButtonState();
}

/**
 * Update availability and labeling for response-copy action.
 * @returns {void}
 */
function updateCopyResponseButtonState() {
  if (!copyResponseBtn) return;
  const hasCopyableResponse = typeof currentResponseText === 'string' && currentResponseText.length > 0;
  copyResponseBtn.disabled = !hasCopyableResponse;
  if (!hasCopyableResponse) {
    clearCopySuccessState();
  }
  if (!copyResponseBtn.classList.contains('is-copied')) {
    copyResponseBtn.title = 'Copy response';
    copyResponseBtn.setAttribute('aria-label', 'Copy response');
  }
}

/**
 * Clear temporary copied-state visuals for response-copy action.
 * @returns {void}
 */
function clearCopySuccessState() {
  if (!copyResponseBtn) return;
  if (copySuccessTimeout) {
    clearTimeout(copySuccessTimeout);
    copySuccessTimeout = null;
  }

  copyResponseBtn.classList.remove('is-copied');
  copyResponseBtn.title = 'Copy response';
  copyResponseBtn.setAttribute('aria-label', 'Copy response');
}

/**
 * Enter temporary copied-state visuals for response-copy action.
 * @returns {void}
 */
function setCopySuccessState() {
  if (!copyResponseBtn) return;
  clearCopySuccessState();
  copyResponseBtn.classList.add('is-copied');
  copyResponseBtn.title = 'Copied';
  copyResponseBtn.setAttribute('aria-label', 'Copied');
  copySuccessTimeout = setTimeout(() => {
    copySuccessTimeout = null;
    if (!copyResponseBtn) return;
    copyResponseBtn.classList.remove('is-copied');
    copyResponseBtn.title = 'Copy response';
    copyResponseBtn.setAttribute('aria-label', 'Copy response');
  }, 1400);
}

/**
 * Copy the raw response text to system clipboard.
 * @returns {Promise<void>}
 */
async function handleCopyResponse() {
  const responseText = typeof currentResponseText === 'string' ? currentResponseText : '';
  if (!responseText.length || copyResponseBtn?.disabled) {
    updateCopyResponseButtonState();
    return;
  }

  try {
    if (!window.electronAPI?.copyTextToClipboard) {
      throw new Error('Clipboard bridge is unavailable.');
    }

    const result = await window.electronAPI.copyTextToClipboard(responseText);
    const success = typeof result === 'boolean' ? result : Boolean(result?.success);
    if (!success) {
      throw new Error(result?.error || 'Failed to copy response.');
    }

    setCopySuccessState();
  } catch (error) {
    clearCopySuccessState();
    console.warn('[ResponseReview] Failed to copy response:', error?.message || error);
  }
}

/**
 * Update visibility and accessibility state for the response view mode.
 * @param {'edit'|'read'} mode - Target mode
 * @returns {void}
 */
function setResponseViewMode(mode) {
  const nextMode = mode === 'read' ? 'read' : 'edit';
  currentViewMode = nextMode;
  const isEditMode = nextMode === 'edit';

  if (editModeBtn) {
    editModeBtn.classList.toggle('is-active', isEditMode);
    editModeBtn.setAttribute('aria-pressed', String(isEditMode));
  }
  if (readModeBtn) {
    readModeBtn.classList.toggle('is-active', !isEditMode);
    readModeBtn.setAttribute('aria-pressed', String(!isEditMode));
  }
  if (responseTextArea) {
    responseTextArea.hidden = !isEditMode;
    responseTextArea.setAttribute('aria-hidden', String(!isEditMode));
  }
  if (responseReadView) {
    responseReadView.hidden = isEditMode;
    responseReadView.setAttribute('aria-hidden', String(isEditMode));
  }
  if (responseHint) {
    responseHint.textContent = isEditMode
      ? 'You can edit the response before applying it'
      : 'Read mode renders markdown and prevents editing';
  }

  syncResponseDisplays();
}

/**
 * Initialize the response review window
 */
async function init() {
  setupDebugLogging({ label: 'ResponseReview' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  // Get data from URL parameters
  const urlParams = new URLSearchParams(window.location.search);
  const templateId = Number(urlParams.get('templateId')) || null;
  const encodedConversationId = urlParams.get('conversationId') || '';
  const parsedTurnIndex = Number(urlParams.get('turnIndex')) || 0;
  const encodedTemplateName = urlParams.get('template') || 'Unknown Template';
  const responseText = urlParams.get('response') || '';
  const encodedCapturedText = urlParams.get('text') || '';
  deferInitialLlmStart = urlParams.get('deferInitialLlmStart') === '1';
  allowReplaceAction = urlParams.get('allowReplace') !== '0';
  resumeConversationMode = urlParams.get('resumeConversation') === '1';
  
  // Decode parameters
  const templateName = encodedTemplateName !== 'Unknown Template' 
    ? decodeURIComponent(encodedTemplateName) 
    : encodedTemplateName;
  
  currentResponseText = decodeURIComponent(responseText);
  capturedText = decodeURIComponent(encodedCapturedText);
  currentConversationId = encodedConversationId ? decodeURIComponent(encodedConversationId) : '';
  currentTurnIndex = Number.isInteger(parsedTurnIndex) && parsedTurnIndex > 0 ? parsedTurnIndex : 0;
  hasStartedInitialRequest = !deferInitialLlmStart;
  
  // Set the template name
  templateNameElement.textContent = templateName;
  
  // Set the response text
  responseTextArea.value = currentResponseText;
  setResponseViewMode('edit');
  
  // Check if we're in streaming mode (empty initial response)
  if (!resumeConversationMode && !deferInitialLlmStart && (!currentResponseText || currentResponseText.trim() === '')) {
    startStreamingMode();
  }
  
  // Setup event listeners
  setupEventListeners();
  await hydrateInitialSelectedAttachmentsFromBootstrap();

  if (!allowReplaceAction) {
    replaceBtn.disabled = true;
  }
  
  console.log('Initialized with template:', templateName);

  if (resumeConversationMode && currentConversationId) {
    await hydrateResumedConversationState();
  }

  // Load templates and render parameters
  try {
    await renderModelSelector();
    templates = await window.electronAPI.getTemplates();
    currentTemplate = templates.find(t => Number(t.id) === templateId) || templates.find(t => t.name === templateName);
    if (currentTemplate) {
      const templatePreSendInputEnabled = templateAllowsPreSendInput(currentTemplate);
      supportsPreSendInput = templatePreSendInputEnabled || shouldUseForcedInitialInputMode(currentTemplate);
      initializeRuntimeWebSearchState(currentTemplate);
      setupAttachmentUi();
      renderParameters(currentTemplate);
      initializeChatContext();
    } else {
      supportsPreSendInput = false;
      initializeRuntimeWebSearchState(null);
      setupAttachmentUi();
      renderParameters(null);
      initializeChatContext();
      console.warn('Template object not found for:', templateName);
    }
  } catch (err) {
    initializeRuntimeWebSearchState(null);
    console.error('Failed to load templates:', err);
  }

  prefillDeferredInitialInput();
  updateFollowupAvailability();
  syncResponseDisplays();

  if (deferInitialLlmStart && !hasStartedInitialRequest && followupTextArea) {
    followupTextArea.focus();
  } else {
    if (currentViewMode === 'edit') {
      responseTextArea.focus();
    } else {
      responseReadView?.focus();
    }
  }
}

/**
 * Validate and normalize one bootstrap attachment item.
 * @param {unknown} item
 * @returns {{name: string, type: 'image'|'pdf', dataUrl: string}|null}
 */
function normalizeBootstrapAttachmentItem(item) {
  if (!item || typeof item !== 'object') return null;
  const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'attachment';
  const type = item.type === 'image' ? 'image' : item.type === 'pdf' ? 'pdf' : null;
  const dataUrl = typeof item.dataUrl === 'string' ? item.dataUrl : '';
  if (!type || !dataUrl.startsWith('data:')) return null;
  return { name, type, dataUrl };
}

/**
 * Hydrate initial screenshot attachments from main-process bootstrap payload.
 * @returns {Promise<void>}
 */
async function hydrateInitialSelectedAttachmentsFromBootstrap() {
  if (!window.electronAPI?.getResponseReviewBootstrap) return;

  try {
    const payload = await window.electronAPI.getResponseReviewBootstrap();
    const initialAttachments = Array.isArray(payload?.initialSelectedAttachments)
      ? payload.initialSelectedAttachments
      : [];
    const normalized = initialAttachments
      .map((item) => normalizeBootstrapAttachmentItem(item))
      .filter((item) => !!item);

    if (!normalized.length) return;
    selectedAttachments = [...selectedAttachments, ...normalized];
    renderAttachmentList();
  } catch (error) {
    console.warn('[ResponseReview] Failed to load bootstrap attachments:', error?.message || error);
  }
}

/**
 * Convert persisted turns into chat messages for follow-up continuation.
 * @param {Array<Object>} turns - Ordered interaction turns.
 * @returns {Array<{role: string, content: string}>}
 */
function buildConversationMessagesFromTurns(turns) {
  if (!Array.isArray(turns)) return [];

  const messages = [];
  turns.forEach((turn) => {
    const promptText = normalizeMessageContent(turn?.prompt_text);
    const responseText = normalizeMessageContent(turn?.response_text);

    if (promptText) {
      messages.push({ role: 'user', content: promptText });
    }
    if (responseText) {
      messages.push({ role: 'assistant', content: responseText });
    }
  });
  return messages;
}

/**
 * Restore conversation state from persisted interaction history.
 * @returns {Promise<void>}
 */
async function hydrateResumedConversationState() {
  if (!resumeConversationMode || !currentConversationId) return;

  resumeHydrationFailed = false;

  try {
    const result = await window.electronAPI.getInteractionConversation(currentConversationId);
    const turns = Array.isArray(result?.interactions) ? result.interactions : [];
    if (!result?.success || turns.length === 0) {
      throw new Error(result?.error || 'Conversation not found');
    }

    const latest = turns[turns.length - 1];
    const restoredTemplateName = normalizeMessageContent(latest?.template_name);
    if (restoredTemplateName) {
      templateNameElement.textContent = restoredTemplateName;
    }

    if (typeof latest?.model === 'string' && latest.model.trim().length > 0) {
      currentModel = latest.model.trim();
    }

    currentTurnIndex = Number.isInteger(latest?.turn_index) && latest.turn_index > 0
      ? latest.turn_index
      : turns.length;
    currentResponseText = typeof latest?.response_text === 'string' ? latest.response_text : '';
    initialPromptText = normalizeMessageContent(turns[0]?.prompt_text || '');
    chatHistoryMessages = buildConversationMessagesFromTurns(turns);
    activeRequestMessages = [];
    hasStartedInitialRequest = true;
  } catch (error) {
    resumeHydrationFailed = true;
    currentResponseText = 'Unable to restore this conversation. Select a different chat from history.';
    chatHistoryMessages = [];
    activeRequestMessages = [];
    console.warn('[ResponseReview] Failed to hydrate resumed conversation:', error?.message || error);
  }
}

function populateModelOptions(selectEl, options, selectedModel) {
  selectEl.innerHTML = '';

  const knownIds = new Set(options.map((opt) => opt.id));
  const finalOptions = [...options];
  if (selectedModel && !knownIds.has(selectedModel)) {
    finalOptions.unshift({ id: selectedModel, label: `Custom: ${selectedModel}` });
  }

  finalOptions.forEach((option) => {
    const optEl = document.createElement('option');
    optEl.value = option.id;
    optEl.textContent = `Model: ${option.label}`;
    selectEl.appendChild(optEl);
  });
}

/**
 * Close the template-parameter popover if open.
 * @returns {void}
 */
function closeParameterPopover() {
  if (!parameterPopover) return;
  parameterPopover.style.display = 'none';
}

/**
 * Position the template-parameter popover near the toggle button.
 * @returns {void}
 */
function positionParameterPopover() {
  if (!parameterPopover || !parameterToggleBtn) return;
  const toggleRect = parameterToggleBtn.getBoundingClientRect();
  const popoverRect = parameterPopover.getBoundingClientRect();
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
  const centeredLeft = toggleRect.left + (toggleRect.width / 2) - (popoverRect.width / 2);
  const maxLeft = Math.max(8, viewportWidth - popoverRect.width - 8);
  const nextLeft = Math.min(Math.max(8, centeredLeft), maxLeft);
  const nextTop = Math.max(8, toggleRect.top - popoverRect.height - 8);

  parameterPopover.style.left = `${Math.round(nextLeft)}px`;
  parameterPopover.style.top = `${Math.round(nextTop)}px`;
}

/**
 * Toggle template-parameter popover visibility.
 * @returns {void}
 */
function toggleParameterPopover() {
  if (!parameterPopover || !hasTemplateParameters) return;
  const isOpen = parameterPopover.style.display !== 'none';
  if (isOpen) {
    closeParameterPopover();
    return;
  }

  parameterPopover.style.display = 'block';
  positionParameterPopover();
}

async function renderModelSelector() {
  if (!modelContainer) return;

  modelContainer.innerHTML = '';

  const select = document.createElement('select');
  select.className = 'parameter-select';
  select.title = 'Model';

  try {
    const settings = await window.electronAPI.getLlmSettings();
    if (!currentModel) {
      currentModel = settings?.selectedModel || MODEL_OPTIONS[0]?.id || null;
    }
  } catch (err) {
    console.warn('[ResponseReview] Failed to load selected model:', err?.message || err);
    if (!currentModel) {
      currentModel = MODEL_OPTIONS[0]?.id || null;
    }
  }

  populateModelOptions(select, MODEL_OPTIONS, currentModel);
  if (currentModel) {
    select.value = currentModel;
  }

  select.addEventListener('change', async (event) => {
    const newModel = event.target.value;
    if (!newModel || newModel === currentModel) return;

    currentModel = newModel;

    try {
      await window.electronAPI.setSelectedModel(newModel);
      if (deferInitialLlmStart && !hasStartedInitialRequest) {
        return;
      }
      await rerunPromptWithCurrentTemplate(newModel);
    } catch (err) {
      console.error('[ResponseReview] Failed to change model:', err);
    }
  });

  modelContainer.appendChild(select);
}

function setupAttachmentUi() {
  if (!attachmentInput) return;

  const attachmentsEnabled = true;
  if (addAttachmentBtn) {
    addAttachmentBtn.style.display = attachmentsEnabled ? 'inline-flex' : 'none';
  }
  if (attachmentsEnabled) {
    attachmentInput.accept = getAttachmentAcceptValue();
    attachmentInput.addEventListener('change', handleAttachmentSelection);
    setupAttachmentDropTarget();
  }

  if (deferInitialLlmStart && !hasStartedInitialRequest) {
    replaceBtn.disabled = true;
    continueBtn.disabled = true;
    if (sendFollowupBtn) sendFollowupBtn.disabled = true;
  }

  updateInputComposerUi();
}

/**
 * Register composer drag-and-drop listeners for file attachments.
 * @returns {void}
 */
function setupAttachmentDropTarget() {
  if (!composerShell) return;

  composerShell.addEventListener('dragenter', handleAttachmentDragEnter);
  composerShell.addEventListener('dragover', handleAttachmentDragOver);
  composerShell.addEventListener('dragleave', handleAttachmentDragLeave);
  composerShell.addEventListener('drop', handleAttachmentDrop);
}

function buildPromptText(template, inputText) {
  const withInput = replaceInputPlaceholder(template?.prompt || '', inputText || '');
  const templateParams = getTemplateParams(template?.id);
  return replaceParameters(withInput, templateParams);
}

function buildInitialPromptText(template, composedInputText) {
  const templateParams = getTemplateParams(template?.id);
  const promptWithParams = replaceParameters(template?.prompt || '', templateParams);
  const normalizedComposedInput = normalizeMessageContent(composedInputText);

  if (containsInputPlaceholder(promptWithParams)) {
    return replaceInputPlaceholder(promptWithParams, normalizedComposedInput);
  }

  if (!normalizedComposedInput) {
    return promptWithParams;
  }

  if (!promptWithParams || promptWithParams.trim().length === 0) {
    return normalizedComposedInput;
  }

  const separator = /\s$/.test(promptWithParams) ? '' : '\n\n';
  return `${promptWithParams}${separator}${normalizedComposedInput}`;
}

function templateAllowsPreSendInput(template) {
  return !!(
    template?.allowPreSendInput ??
    template?.allow_pre_send_input ??
    template?.allowImageInput ??
    template?.allow_image_input ??
    template?.allowPdfInput ??
    template?.allow_pdf_input
  );
}

function templateHasWebSearch(template) {
  return !!(template?.enableWebSearch ?? template?.enable_web_search);
}

/**
 * Synchronize visual and accessibility state for runtime web-search toggle.
 * @returns {void}
 */
function updateWebSearchToggleUi() {
  if (!webSearchToggleBtn) return;
  const isEnabled = !!runtimeWebSearchEnabled;
  const label = `Web search: ${isEnabled ? 'On' : 'Off'}`;
  webSearchToggleBtn.classList.toggle('is-active', isEnabled);
  webSearchToggleBtn.title = label;
  webSearchToggleBtn.setAttribute('aria-label', label);
  webSearchToggleBtn.setAttribute('aria-pressed', String(isEnabled));
}

/**
 * Initialize session-level web-search state from template defaults.
 * @param {Object|null} template - Active template object
 * @returns {void}
 */
function initializeRuntimeWebSearchState(template) {
  runtimeWebSearchEnabled = !hasStartedInitialRequest && template ? templateHasWebSearch(template) : false;
  updateWebSearchToggleUi();
}

/**
 * Handle runtime web-search toggle interaction.
 * @returns {void}
 */
function handleWebSearchToggle() {
  runtimeWebSearchEnabled = !runtimeWebSearchEnabled;
  updateWebSearchToggleUi();
}

/**
 * Reset web-search toggle after a completed turn so follow-ups default to off.
 * @returns {void}
 */
function resetWebSearchForFollowups() {
  if (!hasStartedInitialRequest) return;
  runtimeWebSearchEnabled = false;
  updateWebSearchToggleUi();
}

function getAttachmentAcceptValue() {
  return 'image/*,application/pdf,.pdf';
}

function getAttachmentType(file) {
  const mime = file?.type || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || file?.name?.toLowerCase()?.endsWith('.pdf')) return 'pdf';
  return null;
}

/**
 * Prefill deferred initial input with captured selection so users can edit the exact message.
 * @returns {void}
 */
function prefillDeferredInitialInput() {
  if (!followupTextArea) return;
  if (!deferInitialLlmStart || hasStartedInitialRequest) return;

  const selectedText = normalizeMessageContent(capturedText);
  if (!selectedText) return;

  const existingInput = normalizeMessageContent(followupTextArea.value);
  if (existingInput) return;

  followupTextArea.value = selectedText;
}

/**
 * Build input text for a send action.
 * @returns {string}
 */
function buildComposedInputText() {
  const typedText = normalizeMessageContent(followupTextArea?.value);
  const isDeferredInitialInput = deferInitialLlmStart && !hasStartedInitialRequest;

  if (isDeferredInitialInput) {
    return typedText;
  }

  const selectedText = normalizeMessageContent(capturedText);
  if (selectedText && typedText) {
    return `${selectedText} ${typedText}`;
  }

  return selectedText || typedText || '';
}

/**
 * Validate whether the deferred initial prompt can be sent.
 * @returns {boolean}
 */
function canSendInitialPrompt() {
  if (!currentTemplate) return false;

  const promptWithParams = replaceParameters(currentTemplate?.prompt || '', getTemplateParams(currentTemplate?.id));
  const hasInputPlaceholder = containsInputPlaceholder(promptWithParams);
  const composedInputText = buildComposedInputText();
  const hasAttachmentInput = Array.isArray(selectedAttachments) && selectedAttachments.length > 0;

  if (hasInputPlaceholder) {
    return composedInputText.length > 0 || hasAttachmentInput;
  }

  return true;
}

function updateInputComposerUi() {
  const isBeforeInitialRequest = deferInitialLlmStart && !hasStartedInitialRequest;
  if (!followupTextArea || !sendFollowupBtn || !followupLabel) return;
  sendFollowupBtn.textContent = '\u2191';
  sendFollowupBtn.title = 'Send';
  sendFollowupBtn.setAttribute('aria-label', 'Send');

  if (isBeforeInitialRequest) {
    followupLabel.textContent = 'Provide initial input (optional unless prompt uses {{input}}):';
    followupTextArea.placeholder = 'Provide input, then press "Send".';
    return;
  }

  followupLabel.textContent = 'Ask the model to revise this response:';
  followupTextArea.placeholder = 'e.g. Make it shorter and more direct.';
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Apply browser drag event safeguards to keep drop behavior local to the composer.
 * @param {DragEvent} event - Drag lifecycle event.
 * @returns {void}
 */
function preventDefaultDragBehavior(event) {
  if (!event) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Set or clear active drag styling on the composer shell.
 * @param {boolean} isActive - Whether drag highlight should be visible.
 * @returns {void}
 */
function setComposerDragState(isActive) {
  if (!composerShell) return;
  composerShell.classList.toggle('is-drag-active', Boolean(isActive));
}

/**
 * Get file list from attachment input events.
 * @param {Event} event - Input change event.
 * @returns {File[]}
 */
function getFilesFromInputEvent(event) {
  return Array.from(event?.target?.files || []);
}

/**
 * Get file list from drag-and-drop events.
 * @param {DragEvent} event - Drop event.
 * @returns {File[]}
 */
function getFilesFromDropEvent(event) {
  return Array.from(event?.dataTransfer?.files || []);
}

/**
 * Normalize and read supported attachments from a file list.
 * @param {File[]} files - Candidate files.
 * @returns {Promise<Array<{name: string, type: string, dataUrl: string}>>}
 */
async function collectSupportedAttachments(files) {
  const normalizedFiles = Array.isArray(files) ? files : [];
  const nextAttachments = [];

  for (const file of normalizedFiles) {
    const type = getAttachmentType(file);
    if (!type) continue;

    try {
      const dataUrl = await fileToDataUrl(file);
      nextAttachments.push({ name: file.name, type, dataUrl });
    } catch (err) {
      console.warn('[ResponseReview] Failed to read attachment:', file.name, err?.message || err);
    }
  }

  return nextAttachments;
}

/**
 * Append supported files to attachment state and refresh dependent UI.
 * @param {File[]} files - Candidate files from picker or drag-drop.
 * @returns {Promise<void>}
 */
async function appendSupportedAttachments(files) {
  const nextAttachments = await collectSupportedAttachments(files);

  if (!nextAttachments.length) {
    console.warn('[ResponseReview] No supported attachments were selected.');
    updateFollowupAvailability();
    return;
  }

  selectedAttachments = [...selectedAttachments, ...nextAttachments];
  renderAttachmentList();
  updateFollowupAvailability();
}

/**
 * Handle dragenter events for composer attachment drops.
 * @param {DragEvent} event - Drag enter event.
 * @returns {void}
 */
function handleAttachmentDragEnter(event) {
  preventDefaultDragBehavior(event);
  composerDragDepth += 1;
  setComposerDragState(true);
}

/**
 * Handle dragover events for composer attachment drops.
 * @param {DragEvent} event - Drag over event.
 * @returns {void}
 */
function handleAttachmentDragOver(event) {
  preventDefaultDragBehavior(event);
  setComposerDragState(true);
}

/**
 * Handle dragleave events for composer attachment drops.
 * @param {DragEvent} event - Drag leave event.
 * @returns {void}
 */
function handleAttachmentDragLeave(event) {
  preventDefaultDragBehavior(event);
  composerDragDepth = Math.max(0, composerDragDepth - 1);
  if (composerDragDepth === 0) {
    setComposerDragState(false);
  }
}

/**
 * Handle dropped files and append supported attachments.
 * @param {DragEvent} event - Drop event.
 * @returns {Promise<void>}
 */
async function handleAttachmentDrop(event) {
  preventDefaultDragBehavior(event);
  composerDragDepth = 0;
  setComposerDragState(false);
  const files = getFilesFromDropEvent(event);
  if (!files.length) return;
  await appendSupportedAttachments(files);
}

function buildAttachmentParts() {
  return selectedAttachments.map((attachment) => {
    if (attachment.type === 'image') {
      return {
        type: 'image_url',
        image_url: {
          url: attachment.dataUrl
        }
      };
    }

    return {
      type: 'file',
      file: {
        filename: attachment.name,
        file_data: attachment.dataUrl
      }
    };
  });
}

function renderAttachmentList() {
  if (!attachmentList) return;
  attachmentList.innerHTML = '';

  selectedAttachments.forEach((attachment, index) => {
    const chip = document.createElement('div');
    chip.className = 'attachment-chip';
    chip.innerHTML = `<span>${attachment.type.toUpperCase()}: ${attachment.name}</span><button type="button" aria-label="Remove attachment">&times;</button>`;

    const removeBtn = chip.querySelector('button');
    removeBtn?.addEventListener('click', () => {
      selectedAttachments = selectedAttachments.filter((_, itemIndex) => itemIndex !== index);
      renderAttachmentList();
      updateFollowupAvailability();
    });

    attachmentList.appendChild(chip);
  });
}

async function handleAttachmentSelection(event) {
  const files = getFilesFromInputEvent(event);
  if (!files.length) return;
  await appendSupportedAttachments(files);

  if (attachmentInput) {
    attachmentInput.value = '';
  }
}

function normalizeMessageContent(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function createConversationId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }

  return `conversation-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function reserveNextTurnPayload() {
  if (!currentConversationId) {
    currentConversationId = createConversationId();
  }

  const nextTurnIndex = currentTurnIndex > 0 ? currentTurnIndex + 1 : 1;
  currentTurnIndex = nextTurnIndex;

  return {
    conversationId: currentConversationId,
    turnIndex: nextTurnIndex
  };
}

function cloneMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((message) => ({
    role: message.role,
    content: message.content
  }));
}

function initializeChatContext() {
  if (resumeConversationMode && chatHistoryMessages.length > 0) {
    activeRequestMessages = [];
    return;
  }

  if (!currentTemplate) return;

  if (deferInitialLlmStart && !hasStartedInitialRequest) {
    initialComposedInputText = '';
    initialPromptText = '';
    chatHistoryMessages = [];
    activeRequestMessages = [];
    return;
  }

  initialComposedInputText = capturedText || '';
  initialPromptText = buildPromptText(currentTemplate, capturedText);
  if (!initialPromptText || initialPromptText.trim().length === 0) return;

  if (isStreaming) {
    activeRequestMessages = [{ role: 'user', content: initialPromptText }];
    chatHistoryMessages = [];
    return;
  }

  const responseText = normalizeMessageContent(currentResponseText);
  chatHistoryMessages = [{ role: 'user', content: initialPromptText }];
  if (responseText) {
    chatHistoryMessages.push({ role: 'assistant', content: responseText });
  }
  activeRequestMessages = [];
}

function syncLatestAssistantInHistory(messages) {
  const next = cloneMessages(messages);
  const latestAssistantText = normalizeMessageContent(currentResponseText);
  if (!latestAssistantText) return next;

  if (next.length > 0 && next[next.length - 1].role === 'assistant') {
    next[next.length - 1].content = latestAssistantText;
  } else {
    next.push({ role: 'assistant', content: latestAssistantText });
  }

  return next;
}

function finalizeActiveConversation() {
  if (!Array.isArray(activeRequestMessages) || activeRequestMessages.length === 0) return;
  chatHistoryMessages = syncLatestAssistantInHistory(activeRequestMessages);
  activeRequestMessages = [];
}

function updateFollowupAvailability() {
  if (!sendFollowupBtn) return;
  if (resumeHydrationFailed) {
    sendFollowupBtn.disabled = true;
    return;
  }
  const isBeforeInitialRequest = deferInitialLlmStart && !hasStartedInitialRequest;
  updateInputComposerUi();
  if (isBeforeInitialRequest) {
    sendFollowupBtn.disabled = isStreaming || !canSendInitialPrompt();
    return;
  }

  const hasText = normalizeMessageContent(followupTextArea?.value).length > 0;
  sendFollowupBtn.disabled = isStreaming || !hasText;
}

async function rerunPromptWithCurrentTemplate(modelId) {
  if (!currentTemplate) {
    console.warn('[ResponseReview] Cannot rerun prompt: template not loaded.');
    return;
  }

  if (deferInitialLlmStart && !hasStartedInitialRequest) {
    console.log('[ResponseReview] Rerun deferred until initial prompt is started.');
    return;
  }

  const effectiveInputText = supportsPreSendInput ? initialComposedInputText : capturedText;
  const promptText = supportsPreSendInput
    ? buildInitialPromptText(currentTemplate, effectiveInputText)
    : buildPromptText(currentTemplate, capturedText);
  if (!promptText || promptText.trim().length === 0) {
    console.warn('[ResponseReview] Cannot rerun prompt: prompt is empty.');
    return;
  }

  initialPromptText = promptText;
  chatHistoryMessages = [];
  activeRequestMessages = [{ role: 'user', content: promptText }];

  const settings = await window.electronAPI.getLlmSettings();
  const effectiveModel = modelId || currentModel || settings?.selectedModel;
  if (!effectiveModel) {
    console.warn('[ResponseReview] Cannot rerun prompt: model is not selected.');
    return;
  }

  currentResponseText = '';
  syncResponseDisplays();
  startStreamingMode();

  const attachments = buildAttachmentParts();
  const nextTurn = reserveNextTurnPayload();

  await window.electronAPI.requestLlmResponse({
    templateId: currentTemplate.id,
    templateName: currentTemplate.name,
    promptText,
    messages: cloneMessages(activeRequestMessages),
    inputText: effectiveInputText,
    model: effectiveModel,
    conversationId: nextTurn.conversationId,
    turnIndex: nextTurn.turnIndex,
    attachments,
    enableWebSearch: runtimeWebSearchEnabled,
    temperature: settings?.temperature,
    maxTokens: settings?.maxTokens
  });
}

function renderParameters(template) {
  if (!parameterContainer || !parameterToggleBtn) return;
  
  parameterContainer.innerHTML = '';
  const params = extractParameters(template?.prompt || '');
  hasTemplateParameters = params.length > 0;
  parameterToggleBtn.style.display = hasTemplateParameters ? 'inline-flex' : 'none';
  if (!hasTemplateParameters) {
    closeParameterPopover();
    return;
  }

  const currentParams = getTemplateParams(template.id);
  
  params.forEach(param => {
    const select = document.createElement('select');
    select.className = 'parameter-select';
    select.title = param.name;
    
    param.options.forEach(opt => {
      const optEl = document.createElement('option');
      optEl.value = opt;
      optEl.textContent = `${param.name}: ${opt}`;
      select.appendChild(optEl);
    });

    const savedValue = currentParams[param.name];
    if (savedValue && param.options.includes(savedValue)) {
      select.value = savedValue;
    } else {
      select.value = param.options[0];
    }

    // Handle change - rerun request in-place in this review window
    select.addEventListener('change', async (e) => {
      const newValue = e.target.value;
      
      console.log(`Parameter ${param.name} changed to ${newValue} - Rerunning request`);
      
      // Update state persistence
      const updatedParams = getTemplateParams(template.id);
      updatedParams[param.name] = newValue;
      setTemplateParams(template.id, updatedParams);

      if (deferInitialLlmStart && !hasStartedInitialRequest) {
        return;
      }
      
      try {
        await rerunPromptWithCurrentTemplate(currentModel);
      } catch (err) {
        console.error('[ResponseReview] Failed to rerun after parameter change:', err);
      }
    });

    parameterContainer.appendChild(select);
  });
}

/**
 * Start streaming mode
 */
function startStreamingMode() {
  isStreaming = true;
  
  // Show streaming indicator
  if (streamingIndicator) {
    streamingIndicator.style.display = 'block';
    startStreamingAnimation();
  }
  
  // Keep cancel/close available so long-running requests can always be aborted by user.
  replaceBtn.disabled = true;
  continueBtn.disabled = true;
  cancelBtn.disabled = false;
  closeBtn.disabled = false;
  cancelBtn.textContent = 'Stop Streaming';

  startWaitingPlaceholder();
  updateFollowupAvailability();
  
  console.log('Started streaming mode');
}

/**
 * Stop streaming mode
 */
function stopStreamingMode() {
  isStreaming = false;
  
  // Hide streaming indicator
  if (streamingIndicator) {
    streamingIndicator.style.display = 'none';
    stopStreamingAnimation();
  }
  
  // Enable buttons
  replaceBtn.disabled = !allowReplaceAction;
  continueBtn.disabled = false;
  cancelBtn.disabled = false;
  closeBtn.disabled = false;
  cancelBtn.textContent = 'Close';

  stopWaitingPlaceholder();
  updateFollowupAvailability();
  
  console.log('Stopped streaming mode');
}

/**
 * Start streaming animation
 */
function startStreamingAnimation() {
  if (!streamingIndicator) return;
  
  let dots = 0;
  const interval = setInterval(() => {
    if (!isStreaming) {
      clearInterval(interval);
      return;
    }
    
    dots = (dots + 1) % 4;
    streamingIndicator.textContent = 'Streaming response' + '.'.repeat(dots);
  }, 500);
}

/**
 * Stop streaming animation
 */
function stopStreamingAnimation() {
  if (streamingIndicator) {
    streamingIndicator.textContent = '';
  }
}

function startWaitingPlaceholder() {
  if (waitingInterval) return;
  if (currentResponseText && currentResponseText.trim().length > 0) return;

  const baseText = 'Waiting for model';
  waitingPlaceholderText = baseText;
  syncResponseDisplays();

  waitingInterval = setInterval(() => {
    if (!isStreaming) {
      stopWaitingPlaceholder();
      return;
    }

    if (currentResponseText && currentResponseText.trim().length > 0) {
      stopWaitingPlaceholder();
      return;
    }

    waitingDots = (waitingDots + 1) % 4;
    waitingPlaceholderText = baseText + '.'.repeat(waitingDots);
    syncResponseDisplays();
  }, 400);
}

function stopWaitingPlaceholder() {
  if (waitingInterval) {
    clearInterval(waitingInterval);
    waitingInterval = null;
  }

  waitingDots = 0;
  waitingPlaceholderText = '';
  syncResponseDisplays();
}

/**
 * Update response text with streaming content
 * @param {string} newText - New text content
 */
function updateResponseText(newText) {
  if (typeof newText !== 'string' || newText === currentResponseText) {
    return;
  }
  
  if (!isStreaming) {
    startStreamingMode();
  }

  const editWasAtBottom = responseTextArea
    ? responseTextArea.scrollHeight - responseTextArea.scrollTop <= responseTextArea.clientHeight + 10
    : false;
  const readWasAtBottom = responseReadView
    ? responseReadView.scrollHeight - responseReadView.scrollTop <= responseReadView.clientHeight + 10
    : false;

  stopWaitingPlaceholder();
  
  currentResponseText = newText;
  syncResponseDisplays();
  
  if (responseTextArea && currentViewMode === 'edit') {
    if (editWasAtBottom) {
      responseTextArea.scrollTop = responseTextArea.scrollHeight;
    }
  }
  if (responseReadView && currentViewMode === 'read') {
    if (readWasAtBottom) {
      responseReadView.scrollTop = responseReadView.scrollHeight;
    }
  }
  
  console.log('Updated response text, length:', newText.length);
}

/**
 * Setup event listeners
 */
function setupEventListeners() {
  if (editModeBtn) {
    editModeBtn.addEventListener('click', () => {
      setResponseViewMode('edit');
      responseTextArea?.focus();
    });
  }

  if (readModeBtn) {
    readModeBtn.addEventListener('click', () => {
      setResponseViewMode('read');
      responseReadView?.focus();
    });
  }

  if (responseTextArea) {
    responseTextArea.addEventListener('input', () => {
      waitingPlaceholderText = '';
      currentResponseText = responseTextArea.value;
      renderReadModeContent(currentResponseText);
      updateCopyResponseButtonState();
    });
  }

  if (copyResponseBtn) {
    copyResponseBtn.addEventListener('click', handleCopyResponse);
  }

  if (responseReadView) {
    responseReadView.addEventListener('click', (event) => {
      void handleReadModeLinkClick(event);
    });
  }

  // Replace text button
  replaceBtn.addEventListener('click', handleReplaceText);

  if (sendFollowupBtn) {
    sendFollowupBtn.addEventListener('click', handleSendFollowup);
  }

  if (addAttachmentBtn && attachmentInput) {
    addAttachmentBtn.addEventListener('click', () => {
      attachmentInput.click();
    });
  }

  if (parameterToggleBtn) {
    parameterToggleBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleParameterPopover();
    });
  }

  if (webSearchToggleBtn) {
    webSearchToggleBtn.addEventListener('click', handleWebSearchToggle);
  }

  if (followupTextArea) {
    followupTextArea.addEventListener('input', updateFollowupAvailability);
    followupTextArea.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key !== 'Enter') return;

      if (e.shiftKey) {
        // Shift+Enter keeps the default textarea newline behavior.
        return;
      }

      e.preventDefault();
      handleSendFollowup();
    });
  }
  
  // Open history button
  continueBtn.addEventListener('click', handleContinueInChatbot);
  
  // Cancel button cancels active streaming but keeps the review window open.
  cancelBtn.addEventListener('click', handleCancelStreaming);
  // Close button always closes review window.
  closeBtn.addEventListener('click', handleCloseReview);
  
  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeParameterPopover();
      e.preventDefault();
      handleCancelStreaming();
    } else if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      if (allowReplaceAction) {
        handleReplaceText();
      }
    }
  });

  document.addEventListener('click', (event) => {
    if (!parameterPopover || parameterPopover.style.display === 'none') return;
    if (parameterPopover.contains(event.target) || parameterToggleBtn?.contains(event.target)) return;
    closeParameterPopover();
  });

  window.addEventListener('resize', () => {
    if (!parameterPopover || parameterPopover.style.display === 'none') return;
    positionParameterPopover();
  });
  
  // Listen for streaming updates from main process
  if (window.electronAPI && window.electronAPI.onResponseUpdate) {
    window.electronAPI.onResponseUpdate((newText) => {
      updateResponseText(newText);
    });
  }
  
  // Listen for response completion
  if (window.electronAPI && window.electronAPI.onResponseComplete) {
    window.electronAPI.onResponseComplete(() => {
      stopStreamingMode();
      finalizeActiveConversation();
      resetWebSearchForFollowups();
    });
  }
}

/**
 * Ask model to revise the current response while keeping hidden history.
 */
async function handleRunPrompt() {
  if (isStreaming || !currentTemplate) return;

  if (!canSendInitialPrompt()) {
    console.warn('[ResponseReview] Cannot run prompt: {{input}} requires text.');
    return;
  }

  const settings = await window.electronAPI.getLlmSettings();
  const effectiveModel = currentModel || settings?.selectedModel;
  if (!effectiveModel) {
    console.warn('[ResponseReview] Cannot run prompt: model is not selected.');
    return;
  }

  const composedInputText = buildComposedInputText();
  const promptText = buildInitialPromptText(currentTemplate, composedInputText);
  if (!promptText || promptText.trim().length === 0) {
    console.warn('[ResponseReview] Cannot run prompt: prompt is empty.');
    return;
  }

  hasStartedInitialRequest = true;
  initialComposedInputText = composedInputText;
  initialPromptText = promptText;
  activeRequestMessages = [{ role: 'user', content: promptText }];
  chatHistoryMessages = [];

  currentResponseText = '';
  syncResponseDisplays();
  if (followupTextArea) {
    followupTextArea.value = '';
  }
  startStreamingMode();
  updateFollowupAvailability();
  const nextTurn = reserveNextTurnPayload();

  await window.electronAPI.requestLlmResponse({
    templateId: currentTemplate.id,
    templateName: currentTemplate.name,
    promptText,
    messages: cloneMessages(activeRequestMessages),
    inputText: composedInputText,
    model: effectiveModel,
    conversationId: nextTurn.conversationId,
    turnIndex: nextTurn.turnIndex,
    attachments: buildAttachmentParts(),
    enableWebSearch: runtimeWebSearchEnabled,
    temperature: settings?.temperature,
    maxTokens: settings?.maxTokens
  });
}

async function handleSendFollowup() {
  if (isStreaming) return;
  if (resumeHydrationFailed) return;
  if (deferInitialLlmStart && !hasStartedInitialRequest) {
    await handleRunPrompt();
    return;
  }

  const followupText = normalizeMessageContent(followupTextArea?.value);
  if (!followupText) {
    updateFollowupAvailability();
    return;
  }

  const settings = await window.electronAPI.getLlmSettings();
  const effectiveModel = currentModel || settings?.selectedModel;
  if (!effectiveModel) {
    console.warn('[ResponseReview] Cannot send follow-up: model is not selected.');
    return;
  }

  if (!chatHistoryMessages.length && initialPromptText) {
    chatHistoryMessages = [{ role: 'user', content: initialPromptText }];
  }

  const historyWithLatestAssistant = syncLatestAssistantInHistory(chatHistoryMessages);
  const nextMessages = [
    ...historyWithLatestAssistant,
    { role: 'user', content: followupText }
  ];

  activeRequestMessages = nextMessages;
  chatHistoryMessages = historyWithLatestAssistant;

  currentResponseText = '';
  syncResponseDisplays();
  if (followupTextArea) {
    followupTextArea.value = '';
  }
  startStreamingMode();
  updateFollowupAvailability();
  const nextTurn = reserveNextTurnPayload();

  try {
    await window.electronAPI.requestLlmResponse({
      templateId: currentTemplate?.id,
      templateName: currentTemplate?.name || templateNameElement?.textContent || 'Follow-up',
      promptText: followupText,
      messages: cloneMessages(nextMessages),
      inputText: followupText,
      model: effectiveModel,
      conversationId: nextTurn.conversationId,
      turnIndex: nextTurn.turnIndex,
      attachments: buildAttachmentParts(),
      enableWebSearch: runtimeWebSearchEnabled,
      temperature: settings?.temperature,
      maxTokens: settings?.maxTokens
    });
  } catch (err) {
    console.error('[ResponseReview] Follow-up request failed:', err);
    stopStreamingMode();
  }
}

/**
 * Handle replace text action
 */
function handleReplaceText() {
  if (!allowReplaceAction) return;
  const editedText = currentResponseText;
  console.log('Replace text action');
  
  // Send to main process
  window.electronAPI.replaceTextAndClose(editedText);
}

/**
 * Handle open history action
 */
function handleContinueInChatbot() {
  console.log('Open history action');
  
  // Send to main process
  window.electronAPI.openMainWindow();
}

/**
 * Handle cancel streaming action (without closing the window)
 */
async function handleCancelStreaming() {
  if (!isStreaming) {
    handleCloseReview();
    return;
  }

  console.log('Cancel streaming action');

  try {
    await window.electronAPI.cancelResponseStreaming();
  } catch (error) {
    console.warn('[ResponseReview] Failed to cancel streaming:', error?.message || error);
  }

  stopStreamingMode();
}

/**
 * Handle close review action
 */
function handleCloseReview() {
  console.log('Close review action');
  window.electronAPI.closeResponseReview();
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
