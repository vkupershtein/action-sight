
import {
  containsInputPlaceholder,
  extractParameters,
  formatHotkeyForDisplay,
  replaceInputPlaceholder,
  replaceParameters
} from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { MODEL_OPTIONS } from './config/model-options.js';
import { renderMarkdownToSafeHtml } from './modules/markdown.js';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

const contextToolNameEl = document.getElementById('contextToolName');
const contextPromptPreviewEl = document.getElementById('contextPromptPreview');
const contextMetaTagsEl = document.getElementById('contextMetaTags');
const contextCollapsedChipsEl = document.getElementById('contextCollapsedChips');
const templateContextPanel = document.getElementById('templateContextPanel');
const templateContextToggleBtn = document.getElementById('templateContextToggleBtn');
const chatMessagesEl = document.getElementById('chatMessages');
const replaceBtn = document.getElementById('replaceBtn');
const continueBtn = document.getElementById('continueBtn');
const cancelBtn = document.getElementById('cancelBtn');
const streamingIndicator = document.getElementById('streamingIndicator');
const parameterContainer = document.getElementById('parameterContainer');
const modelContainer = document.getElementById('modelContainer');
const modelPill = document.getElementById('modelPill');
const modelPillText = document.getElementById('modelPillText');
const modelDropdown = document.getElementById('modelDropdown');
const followupTextArea = document.getElementById('followupText');
const sendFollowupBtn = document.getElementById('sendFollowupBtn');
const addAttachmentBtn = document.getElementById('addAttachmentBtn');
const attachmentInput = document.getElementById('attachmentInput');
const attachmentList = document.getElementById('attachmentList');
const composerShell = document.querySelector('.panel-composer');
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
let resumeConversationMode = false;
let resumeHydrationFailed = false;
let runtimeWebSearchEnabled = false;
let initialTemplateName = 'Unknown Action';
let contextCollapsed = true;
let activeMessageEditId = '';
let localMessageCounter = 0;
let hasBoundModelDropdown = false;

const TOOL_FEATURE_IDS = ['chat', 'screenshot', 'web_search', 'shortcut'];

/**
 * Create one local chat message model.
 * @param {'user'|'assistant'} role
 * @param {string} content
 * @param {string} [timestampIso]
 * @returns {{id: string, role: string, content: string, timestampIso: string}}
 */
function createChatMessage(role, content, timestampIso) {
  localMessageCounter += 1;
  return {
    id: `msg-${Date.now()}-${localMessageCounter}`,
    role: role === 'assistant' ? 'assistant' : 'user',
    content: typeof content === 'string' ? content : '',
    timestampIso: timestampIso || new Date().toISOString()
  };
}

/**
 * Clone chat messages preserving local metadata.
 * @param {Array<{id: string, role: string, content: string, timestampIso: string}>} messages
 * @returns {Array<{id: string, role: string, content: string, timestampIso: string}>}
 */
function cloneChatMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    timestampIso: message.timestampIso
  }));
}

/**
 * Convert chat messages into request payload messages.
 * @param {Array<{role: string, content: string}>} messages
 * @returns {Array<{role: string, content: string}>}
 */
function toRequestMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((message) => ({
    role: message.role,
    content: message.content
  }));
}

/**
 * Normalize message content into a safe string.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeMessageContent(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Create one formatted time label for transcript toolbars.
 * @param {string} timestampIso
 * @returns {string}
 */
function formatTimeLabel(timestampIso) {
  const date = timestampIso ? new Date(timestampIso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Find the last assistant message in one message list.
 * @param {Array<{role: string}>} messages
 * @returns {{id: string, role: string, content: string, timestampIso: string}|null}
 */
function findLastAssistantMessage(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const item = messages[index];
    if (item?.role === 'assistant') {
      return item;
    }
  }
  return null;
}

/**
 * Toggle context panel collapsed state.
 * @param {boolean} collapsed
 * @returns {void}
 */
function setContextCollapsed(collapsed) {
  contextCollapsed = Boolean(collapsed);
  if (!templateContextPanel || !templateContextToggleBtn) return;
  templateContextPanel.dataset.collapsed = contextCollapsed ? 'true' : 'false';
  templateContextToggleBtn.title = contextCollapsed ? 'Expand context' : 'Collapse context';
  templateContextToggleBtn.setAttribute('aria-label', contextCollapsed ? 'Expand context' : 'Collapse context');
}

/**
 * Normalize one tool feature id for chip rendering.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeToolFeatureId(value) {
  if (typeof value !== 'string') return '';
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '_');
  if (!normalized) return '';
  if (normalized === 'websearch') return 'web_search';
  if (normalized === 'presend' || normalized === 'pre_send_input') return 'chat';
  if (normalized === 'hotkey' || normalized === 'template_hotkey') return 'shortcut';
  return normalized;
}

/**
 * Resolve one tool shortcut display label.
 * @param {object} tool
 * @returns {string}
 */
function getToolShortcutLabel(tool) {
  const hotkey = String(tool?.templateHotkey ?? tool?.template_hotkey ?? '').trim();
  if (!hotkey) return '';
  const formatted = formatHotkeyForDisplay(hotkey).trim();
  if (!formatted) return '';
  const isValid = /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/.test(formatted);
  return isValid ? formatted : '';
}
/**
 * Resolve normalized feature support from one tool object.
 * @param {object} tool
 * @returns {Set<string>}
 */
function getSupportedToolFeatures(tool) {
  const features = new Set();
  if (!tool || typeof tool !== 'object') return features;

  const explicitFeatures = Array.isArray(tool.supportedFeatures)
    ? tool.supportedFeatures
    : (Array.isArray(tool.supported_features) ? tool.supported_features : []);

  explicitFeatures.forEach((feature) => {
    const normalized = normalizeToolFeatureId(feature);
    if (normalized) {
      features.add(normalized);
    }
  });

  if (Boolean(tool.allowPreSendInput ?? tool.allow_pre_send_input)) features.add('chat');
  if (Boolean(tool.allowScreenshotInput ?? tool.allow_screenshot_input)) features.add('screenshot');
  if (Boolean(tool.enableWebSearch ?? tool.enable_web_search)) features.add('web_search');
  if (getToolShortcutLabel(tool)) features.add('shortcut');

  return features;
}

/**
 * Build feature tags for the context panel.
 * @param {object|null} tool
 * @returns {Array<{label: string, active: boolean}>}
 */
function buildToolFeatureTags(tool) {
  if (!tool) return [{ label: 'Basic', active: true }];

  const supportedFeatures = getSupportedToolFeatures(tool);
  const shortcutLabel = getToolShortcutLabel(tool);
  const supportsCoreFeature = ['chat', 'screenshot', 'web_search']
    .some((featureId) => supportedFeatures.has(featureId));

  if (!supportsCoreFeature) {
    return [
      { label: 'Basic', active: true },
      ...(shortcutLabel ? [{ label: shortcutLabel, active: true }] : [])
    ];
  }

  return TOOL_FEATURE_IDS.map((id) => {
    if (id === 'chat') return { label: 'Chat', active: supportedFeatures.has('chat') };
    if (id === 'screenshot') return { label: 'Screenshot', active: supportedFeatures.has('screenshot') };
    if (id === 'web_search') return { label: 'Web Search', active: supportedFeatures.has('web_search') };
    return { label: shortcutLabel || 'Shortcut', active: supportedFeatures.has('shortcut') };
  });
}

/**
 * Render context panel values from current template.
 * @returns {void}
 */
function renderContextPanel() {
  if (!contextToolNameEl || !contextPromptPreviewEl || !contextMetaTagsEl || !contextCollapsedChipsEl) return;

  if (!currentTemplate) {
    contextToolNameEl.textContent = initialTemplateName || 'Action';
    contextPromptPreviewEl.textContent = '';
    contextMetaTagsEl.innerHTML = '';
    contextCollapsedChipsEl.innerHTML = '';
    return;
  }

  contextToolNameEl.textContent = String(currentTemplate.name || initialTemplateName || 'Action');
  contextPromptPreviewEl.textContent = String(currentTemplate.prompt || '').trim();
  const tags = buildToolFeatureTags(currentTemplate);
  const renderTag = (tag) => `<span class="template-tag${tag.active ? ' is-active' : ''}">${tag.label}</span>`;
  contextMetaTagsEl.innerHTML = tags.map(renderTag).join('');
  contextCollapsedChipsEl.innerHTML = tags.map(renderTag).join('');
}

/**
 * Determine whether launch should force deferred input mode.
 * @param {Object} template
 * @returns {boolean}
 */
function shouldUseForcedInitialInputMode(template) {
  if (!deferInitialLlmStart || hasStartedInitialRequest) return false;
  if (templateAllowsPreSendInput(template)) return false;
  return normalizeMessageContent(capturedText).length === 0;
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
 * Convert persisted turns into chat messages.
 * @param {Array<Object>} turns
 * @returns {Array<{id: string, role: string, content: string, timestampIso: string}>}
 */
function buildConversationMessagesFromTurns(turns) {
  if (!Array.isArray(turns)) return [];

  const messages = [];
  turns.forEach((turn) => {
    const promptText = normalizeMessageContent(turn?.prompt_text);
    const responseText = normalizeMessageContent(turn?.response_text);
    const timestampIso = turn?.updated_at || turn?.created_at || new Date().toISOString();

    if (promptText) {
      messages.push(createChatMessage('user', promptText, timestampIso));
    }
    if (responseText) {
      messages.push(createChatMessage('assistant', responseText, timestampIso));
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
      initialTemplateName = restoredTemplateName;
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
    chatHistoryMessages = [createChatMessage('assistant', currentResponseText)];
    activeRequestMessages = [];
    console.warn('[ResponseReview] Failed to hydrate resumed conversation:', error?.message || error);
  }
}

/**
 * Build text currently shown for the streaming assistant.
 * @returns {string}
 */
function getDisplayedResponseText() {
  return waitingPlaceholderText || currentResponseText || '';
}

/**
 * Scroll response-review chat viewport to the latest message.
 * @returns {void}
 */
function scrollReviewChatToBottom() {
  if (!chatMessagesEl) return;
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

/**
 * Render one message list into transcript UI.
 * @returns {void}
 */
function renderChatView() {
  if (!chatMessagesEl) return;

  const renderMessages = cloneChatMessages(chatHistoryMessages);

  if (isStreaming && activeRequestMessages.length > 0) {
    const lastRequest = activeRequestMessages[activeRequestMessages.length - 1];
    const lastExisting = renderMessages[renderMessages.length - 1];
    if (!lastExisting || lastExisting.role !== 'user' || lastExisting.content !== lastRequest.content) {
      renderMessages.push(createChatMessage('user', lastRequest.content));
    }
    const streamingText = getDisplayedResponseText();
    renderMessages.push(createChatMessage('assistant', streamingText || '...'));
  }

  chatMessagesEl.innerHTML = '';

  renderMessages.forEach((message, index) => {
    if (index > 0) {
      const prevMessage = renderMessages[index - 1];
      if (prevMessage?.role === 'assistant' && message.role === 'user') {
        const separator = document.createElement('div');
        separator.className = 'chat-turn-separator';
        chatMessagesEl.appendChild(separator);
      }
    }

    const wrapper = document.createElement('div');
    wrapper.className = `chat-msg ${message.role === 'assistant' ? 'assistant' : 'user'}`;

    const body = document.createElement('div');
    body.className = 'chat-msg-body';

    const isEditing = activeMessageEditId === message.id;
    if (isEditing) {
      const editor = document.createElement('textarea');
      editor.className = 'chat-msg-editor';
      editor.value = message.content;
      editor.rows = 3;
      editor.dataset.messageId = message.id;
      configureMessageEditor(editor);
      body.appendChild(editor);
    } else {
      const content = document.createElement('div');
      content.className = 'chat-msg-content';
      content.dataset.messageId = message.id;
      content.innerHTML = renderMarkdownToSafeHtml(message.content || '');
      body.appendChild(content);
    }

    const toolbar = document.createElement('div');
    toolbar.className = 'chat-msg-toolbar';
    toolbar.innerHTML = `
      <button class="msg-toolbar-btn msg-edit-btn${isEditing ? ' is-active' : ''}" type="button" data-message-id="${message.id}" title="${isEditing ? 'Read mode' : 'Edit mode'}" aria-label="${isEditing ? 'Read mode' : 'Edit mode'}">${isEditing ? '&#10003;' : '&#9998;'}</button>
      <button class="msg-toolbar-btn msg-copy-btn" type="button" data-message-id="${message.id}" title="Copy message" aria-label="Copy message">&#10697;</button>
      <span class="msg-toolbar-time">${formatTimeLabel(message.timestampIso)}</span>
    `;

    wrapper.appendChild(body);
    wrapper.appendChild(toolbar);
    chatMessagesEl.appendChild(wrapper);
  });

  if (isStreaming) {
    scrollReviewChatToBottom();
  }
}

/**
 * Configure one message editor with bounded auto-resize.
 * @param {HTMLTextAreaElement} editor
 * @returns {void}
 */
function configureMessageEditor(editor) {
  if (!(editor instanceof HTMLTextAreaElement)) return;
  editor.addEventListener('input', () => {
    autoResizeTextarea(editor);
  });
  autoResizeTextarea(editor);
}

/**
 * Auto-resize one textarea within 2-10 lines.
 * @param {HTMLTextAreaElement} textarea
 * @returns {void}
 */
function autoResizeTextarea(textarea) {
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  const styles = window.getComputedStyle(textarea);
  const lineHeight = Number.parseFloat(styles.lineHeight) || 18;
  const minHeight = lineHeight * 2;
  const maxHeight = lineHeight * 10;
  textarea.style.height = 'auto';
  const nextHeight = Math.min(Math.max(textarea.scrollHeight, minHeight), maxHeight);
  textarea.style.height = `${nextHeight}px`;
  textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
}

/**
 * Save one edited message and switch to read mode.
 * @param {string} messageId
 * @returns {void}
 */
function commitMessageEdit(messageId) {
  if (!messageId) return;
  const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
  const nextContent = editor instanceof HTMLTextAreaElement ? editor.value : '';

  const applyEdit = (list) => list.map((item) => {
    if (item.id !== messageId) return item;
    return { ...item, content: nextContent };
  });

  chatHistoryMessages = applyEdit(chatHistoryMessages);
  activeRequestMessages = applyEdit(activeRequestMessages);

  const latestAssistant = findLastAssistantMessage(chatHistoryMessages);
  if (latestAssistant) {
    currentResponseText = latestAssistant.content;
  }

  activeMessageEditId = '';
  renderChatView();
}

/**
 * Toggle edit mode for one message.
 * @param {string} messageId
 * @returns {void}
 */
function toggleMessageEdit(messageId) {
  if (!messageId) return;
  if (activeMessageEditId === messageId) {
    commitMessageEdit(messageId);
    return;
  }

  if (isStreaming) return;

  activeMessageEditId = messageId;
  renderChatView();
  const editor = document.querySelector(`.chat-msg-editor[data-message-id="${messageId}"]`);
  if (editor instanceof HTMLTextAreaElement) {
    autoResizeTextarea(editor);
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }
}

/**
 * Copy one message content to clipboard.
 * @param {string} messageId
 * @returns {Promise<void>}
 */
async function copyMessage(messageId) {
  const source = [...chatHistoryMessages, ...activeRequestMessages].find((item) => item.id === messageId);
  if (!source) return;
  const text = String(source.content || '');
  if (!text) return;

  try {
    const result = await window.electronAPI.copyTextToClipboard(text);
    const success = typeof result === 'boolean' ? result : Boolean(result?.success);
    if (!success) {
      throw new Error(result?.error || 'Failed to copy message.');
    }
  } catch (error) {
    console.warn('[ResponseReview] Failed to copy message:', error?.message || error);
  }
}

/**
 * Populate model selector options.
 * @param {HTMLElement} dropdownEl
 * @param {Array<{id: string, label: string}>} options
 * @param {string|null} selectedModel
 * @returns {void}
 */
function populateModelOptions(dropdownEl, options, selectedModel) {
  if (!dropdownEl) return;
  dropdownEl.innerHTML = '';

  const knownIds = new Set(options.map((opt) => opt.id));
  const finalOptions = [...options];
  if (selectedModel && !knownIds.has(selectedModel)) {
    finalOptions.unshift({ id: selectedModel, label: `Custom: ${selectedModel}` });
  }

  finalOptions.forEach((option) => {
    const item = document.createElement('div');
    item.className = `model-dropdown-item${option.id === selectedModel ? ' active' : ''}`;
    item.dataset.modelId = option.id;
    item.innerHTML = `
      <span class="check">${option.id === selectedModel ? '&#10003;' : ''}</span>
      <span class="label">${option.label}</span>
    `;
    dropdownEl.appendChild(item);
  });
}

/**
 * Resolve one display label for a model id.
 * @param {string|null} modelId
 * @returns {string}
 */
function getModelLabel(modelId) {
  if (!modelId) return 'Select Model';
  const option = MODEL_OPTIONS.find((item) => item.id === modelId);
  return option?.label || modelId;
}

/**
 * Close the model selector dropdown.
 * @returns {void}
 */
function closeModelDropdown() {
  if (!modelDropdown) return;
  modelDropdown.classList.remove('visible');
}

/**
 * Close the parameter popover.
 * @returns {void}
 */
function closeParameterPopover() {
  if (!parameterPopover) return;
  parameterPopover.style.display = 'none';
}
/**
 * Position parameter popover above the toggle button.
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
 * Toggle the parameter popover.
 * @returns {void}
 */
function toggleParameterPopover() {
  if (!parameterPopover) return;
  const isOpen = parameterPopover.style.display !== 'none';
  if (isOpen) {
    closeParameterPopover();
    return;
  }

  parameterPopover.style.display = 'block';
  positionParameterPopover();
}

/**
 * Render the model selector.
 * @returns {Promise<void>}
 */
async function renderModelSelector() {
  if (!modelContainer || !modelPill || !modelPillText || !modelDropdown) return;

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

  modelPillText.textContent = getModelLabel(currentModel);
  populateModelOptions(modelDropdown, MODEL_OPTIONS, currentModel);

  if (hasBoundModelDropdown) return;

  modelPill.addEventListener('click', (event) => {
    event.stopPropagation();
    const isVisible = modelDropdown.classList.contains('visible');
    modelDropdown.classList.toggle('visible', !isVisible);
  });

  modelDropdown.addEventListener('click', async (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const item = target.closest('.model-dropdown-item');
    if (!item) return;

    const newModel = String(item.dataset.modelId || '').trim();
    if (!newModel || newModel === currentModel) {
      closeModelDropdown();
      return;
    }

    currentModel = newModel;
    modelPillText.textContent = getModelLabel(newModel);
    populateModelOptions(modelDropdown, MODEL_OPTIONS, currentModel);
    closeModelDropdown();

    try {
      await window.electronAPI.setSelectedModel(newModel);
      if (deferInitialLlmStart && !hasStartedInitialRequest) return;
      await rerunPromptWithCurrentTemplate(newModel);
    } catch (err) {
      console.error('[ResponseReview] Failed to change model:', err);
    }
  });

  hasBoundModelDropdown = true;
}

/**
 * Configure attachment input and drag-drop behavior.
 * @returns {void}
 */
function setupAttachmentUi() {
  if (!attachmentInput) return;

  if (addAttachmentBtn) {
    addAttachmentBtn.style.display = 'inline-flex';
  }

  attachmentInput.accept = getAttachmentAcceptValue();
  attachmentInput.addEventListener('change', handleAttachmentSelection);
  setupAttachmentDropTarget();

  if (deferInitialLlmStart && !hasStartedInitialRequest) {
    replaceBtn.disabled = true;
    continueBtn.disabled = true;
    if (sendFollowupBtn) sendFollowupBtn.disabled = true;
  }

  updateInputComposerUi();
}

/**
 * Register drag-and-drop listeners for attachments.
 * @returns {void}
 */
function setupAttachmentDropTarget() {
  if (!composerShell) return;

  composerShell.addEventListener('dragenter', handleAttachmentDragEnter);
  composerShell.addEventListener('dragover', handleAttachmentDragOver);
  composerShell.addEventListener('dragleave', handleAttachmentDragLeave);
  composerShell.addEventListener('drop', handleAttachmentDrop);
}

/**
 * Build prompt text from template and selected input.
 * @param {Object} template
 * @param {string} inputText
 * @returns {string}
 */
function buildPromptText(template, inputText) {
  const withInput = replaceInputPlaceholder(template?.prompt || '', inputText || '');
  const templateParams = getTemplateParams(template?.id);
  return replaceParameters(withInput, templateParams);
}

/**
 * Build initial prompt text for deferred input mode.
 * @param {Object} template
 * @param {string} composedInputText
 * @returns {string}
 */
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

/**
 * Determine whether template supports pre-send input mode.
 * @param {Object} template
 * @returns {boolean}
 */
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

/**
 * Determine whether template defaults web search to enabled.
 * @param {Object} template
 * @returns {boolean}
 */
function templateHasWebSearch(template) {
  return !!(template?.enableWebSearch ?? template?.enable_web_search);
}

/**
 * Update web search toggle visual state.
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
 * Initialize runtime web search state.
 * @param {Object|null} template
 * @returns {void}
 */
function initializeRuntimeWebSearchState(template) {
  runtimeWebSearchEnabled = !hasStartedInitialRequest && template ? templateHasWebSearch(template) : false;
  updateWebSearchToggleUi();
}

/**
 * Toggle runtime web search state.
 * @returns {void}
 */
function handleWebSearchToggle() {
  runtimeWebSearchEnabled = !runtimeWebSearchEnabled;
  updateWebSearchToggleUi();
}

/**
 * Reset runtime web search after one completed turn.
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
 * Prefill deferred initial composer text with captured selection.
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
 * Build composed input text for one send action.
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
 * Validate whether deferred initial prompt can be sent.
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

/**
 * Update composer placeholder and send affordances.
 * @returns {void}
 */
function updateInputComposerUi() {
  const isBeforeInitialRequest = deferInitialLlmStart && !hasStartedInitialRequest;
  if (!followupTextArea || !sendFollowupBtn) return;

  sendFollowupBtn.textContent = '\u2191';
  sendFollowupBtn.title = 'Send';
  sendFollowupBtn.setAttribute('aria-label', 'Send');

  if (isBeforeInitialRequest) {
    followupTextArea.placeholder = 'Provide input, then press "Send".';
    return;
  }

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

function preventDefaultDragBehavior(event) {
  if (!event) return;
  event.preventDefault();
  event.stopPropagation();
}

function setComposerDragState(isActive) {
  if (!composerShell) return;
  composerShell.classList.toggle('is-drag-active', Boolean(isActive));
}

function getFilesFromInputEvent(event) {
  return Array.from(event?.target?.files || []);
}

function getFilesFromDropEvent(event) {
  return Array.from(event?.dataTransfer?.files || []);
}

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

async function appendSupportedAttachments(files) {
  const nextAttachments = await collectSupportedAttachments(files);

  if (!nextAttachments.length) {
    updateFollowupAvailability();
    return;
  }

  selectedAttachments = [...selectedAttachments, ...nextAttachments];
  renderAttachmentList();
  updateFollowupAvailability();
}

function handleAttachmentDragEnter(event) {
  preventDefaultDragBehavior(event);
  composerDragDepth += 1;
  setComposerDragState(true);
}

function handleAttachmentDragOver(event) {
  preventDefaultDragBehavior(event);
  setComposerDragState(true);
}

function handleAttachmentDragLeave(event) {
  preventDefaultDragBehavior(event);
  composerDragDepth = Math.max(0, composerDragDepth - 1);
  if (composerDragDepth === 0) {
    setComposerDragState(false);
  }
}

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
    currentResponseText = '';
    return;
  }

  initialComposedInputText = capturedText || '';
  initialPromptText = buildPromptText(currentTemplate, capturedText);
  if (!initialPromptText || initialPromptText.trim().length === 0) return;

  if (isStreaming) {
    activeRequestMessages = [createChatMessage('user', initialPromptText)];
    chatHistoryMessages = [];
    return;
  }

  chatHistoryMessages = [createChatMessage('user', initialPromptText)];
  if (normalizeMessageContent(currentResponseText)) {
    chatHistoryMessages.push(createChatMessage('assistant', currentResponseText));
  }
  activeRequestMessages = [];
}

function syncLatestAssistantInHistory(messages) {
  const next = cloneChatMessages(messages);
  const latestAssistantText = normalizeMessageContent(currentResponseText);
  if (!latestAssistantText) return next;

  const lastAssistant = findLastAssistantMessage(next);
  if (lastAssistant) {
    return next.map((item) => (item.id === lastAssistant.id ? { ...item, content: latestAssistantText } : item));
  }

  next.push(createChatMessage('assistant', latestAssistantText));
  return next;
}

function finalizeActiveConversation() {
  if (!Array.isArray(activeRequestMessages) || activeRequestMessages.length === 0) return;
  const nextHistory = cloneChatMessages(activeRequestMessages);
  const latestAssistantText = normalizeMessageContent(currentResponseText);
  if (latestAssistantText) {
    nextHistory.push(createChatMessage('assistant', latestAssistantText));
  }
  chatHistoryMessages = nextHistory;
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
  activeRequestMessages = [createChatMessage('user', promptText)];
  activeMessageEditId = '';

  const settings = await window.electronAPI.getLlmSettings();
  const effectiveModel = modelId || currentModel || settings?.selectedModel;
  if (!effectiveModel) {
    console.warn('[ResponseReview] Cannot rerun prompt: model is not selected.');
    return;
  }

  currentResponseText = '';
  renderChatView();
  startStreamingMode();

  const attachments = buildAttachmentParts();
  const nextTurn = reserveNextTurnPayload();

  await window.electronAPI.requestLlmResponse({
    templateId: currentTemplate.id,
    templateName: currentTemplate.name,
    promptText,
    messages: toRequestMessages(activeRequestMessages),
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
  parameterToggleBtn.style.display = 'inline-flex';
  if (!hasTemplateParameters) {
    parameterContainer.innerHTML = '<div class="parameter-empty">No parameters for this action.</div>';
    return;
  }

  const currentParams = getTemplateParams(template.id);

  params.forEach((param) => {
    const select = document.createElement('select');
    select.className = 'parameter-select';
    select.title = param.name;

    param.options.forEach((opt) => {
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

    select.addEventListener('change', async (event) => {
      const newValue = event.target.value;
      const updatedParams = getTemplateParams(template.id);
      updatedParams[param.name] = newValue;
      setTemplateParams(template.id, updatedParams);

      if (deferInitialLlmStart && !hasStartedInitialRequest) return;

      try {
        await rerunPromptWithCurrentTemplate(currentModel);
      } catch (err) {
        console.error('[ResponseReview] Failed to rerun after parameter change:', err);
      }
    });

    parameterContainer.appendChild(select);
  });
}

function startStreamingMode() {
  if (!activeRequestMessages.length) {
    const historyHasAssistant = chatHistoryMessages.some((item) => item.role === 'assistant');
    if (!historyHasAssistant && chatHistoryMessages.length > 0) {
      activeRequestMessages = cloneChatMessages(chatHistoryMessages);
    } else if (initialPromptText) {
      activeRequestMessages = [createChatMessage('user', initialPromptText)];
    }
  }

  isStreaming = true;

  if (streamingIndicator) {
    streamingIndicator.hidden = false;
    startStreamingAnimation();
  }

  replaceBtn.disabled = true;
  continueBtn.disabled = true;
  cancelBtn.disabled = false;
  cancelBtn.textContent = 'Stop Streaming';

  startWaitingPlaceholder();
  updateFollowupAvailability();
}

function stopStreamingMode() {
  isStreaming = false;

  if (streamingIndicator) {
    streamingIndicator.hidden = true;
    stopStreamingAnimation();
  }

  replaceBtn.disabled = !allowReplaceAction;
  continueBtn.disabled = false;
  cancelBtn.disabled = false;
  cancelBtn.textContent = 'Close';

  stopWaitingPlaceholder();
  updateFollowupAvailability();
}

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
  renderChatView();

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
    renderChatView();
  }, 400);
}

function stopWaitingPlaceholder() {
  if (waitingInterval) {
    clearInterval(waitingInterval);
    waitingInterval = null;
  }

  waitingDots = 0;
  waitingPlaceholderText = '';
  renderChatView();
}

function updateResponseText(newText) {
  if (typeof newText !== 'string' || newText === currentResponseText) {
    return;
  }

  if (!isStreaming) {
    startStreamingMode();
  }

  stopWaitingPlaceholder();
  currentResponseText = newText;
  renderChatView();
}

function getReplacePayloadText() {
  const latestAssistant = findLastAssistantMessage(chatHistoryMessages);
  if (latestAssistant && typeof latestAssistant.content === 'string') {
    return latestAssistant.content;
  }
  return currentResponseText || '';
}

function setupEventListeners() {
  if (templateContextToggleBtn) {
    templateContextToggleBtn.addEventListener('click', () => {
      setContextCollapsed(!contextCollapsed);
    });
  }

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
    followupTextArea.addEventListener('input', () => {
      autoResizeTextarea(followupTextArea);
      updateFollowupAvailability();
    });

    followupTextArea.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key !== 'Enter') return;
      if (event.shiftKey) return;

      event.preventDefault();
      void handleSendFollowup();
    });
  }

  if (chatMessagesEl) {
    chatMessagesEl.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;

      const editBtn = target.closest('.msg-edit-btn');
      if (editBtn instanceof HTMLElement) {
        const messageId = String(editBtn.dataset.messageId || '').trim();
        toggleMessageEdit(messageId);
        return;
      }

      const copyBtn = target.closest('.msg-copy-btn');
      if (copyBtn instanceof HTMLElement) {
        const messageId = String(copyBtn.dataset.messageId || '').trim();
        void copyMessage(messageId);
        return;
      }

      const anchor = target.closest('a[href]');
      if (anchor instanceof HTMLAnchorElement && window.electronAPI?.openExternalUrl) {
        event.preventDefault();
        event.stopPropagation();
        void window.electronAPI.openExternalUrl(anchor.href);
      }
    });
  }

  replaceBtn.addEventListener('click', handleReplaceText);
  continueBtn.addEventListener('click', handleContinueInChatbot);
  cancelBtn.addEventListener('click', handleCancelStreaming);

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Element && (target.closest('#modelDropdown') || target.closest('#modelPill'))) {
      return;
    }
    closeModelDropdown();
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

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModelDropdown();
      closeParameterPopover();
      event.preventDefault();
      void handleCancelStreaming();
      return;
    }

    if (event.ctrlKey && event.key === 'Enter') {
      event.preventDefault();
      if (allowReplaceAction) {
        handleReplaceText();
      }
    }
  });

  if (window.electronAPI?.onResponseUpdate) {
    window.electronAPI.onResponseUpdate((newText) => {
      updateResponseText(newText);
    });
  }

  if (window.electronAPI?.onResponseComplete) {
    window.electronAPI.onResponseComplete(() => {
      stopStreamingMode();
      finalizeActiveConversation();
      resetWebSearchForFollowups();
      activeMessageEditId = '';
      renderChatView();
      scrollReviewChatToBottom();
    });
  }
}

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
  activeRequestMessages = [createChatMessage('user', promptText)];
  chatHistoryMessages = [];
  activeMessageEditId = '';

  currentResponseText = '';
  renderChatView();
  if (followupTextArea) {
    followupTextArea.value = '';
    autoResizeTextarea(followupTextArea);
  }

  startStreamingMode();
  updateFollowupAvailability();
  const nextTurn = reserveNextTurnPayload();

  await window.electronAPI.requestLlmResponse({
    templateId: currentTemplate.id,
    templateName: currentTemplate.name,
    promptText,
    messages: toRequestMessages(activeRequestMessages),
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
    chatHistoryMessages = [createChatMessage('user', initialPromptText)];
  }

  const historyWithLatestAssistant = syncLatestAssistantInHistory(chatHistoryMessages);
  const nextMessages = [
    ...historyWithLatestAssistant,
    createChatMessage('user', followupText)
  ];

  activeRequestMessages = nextMessages;
  chatHistoryMessages = historyWithLatestAssistant;
  activeMessageEditId = '';

  currentResponseText = '';
  renderChatView();
  if (followupTextArea) {
    followupTextArea.value = '';
    autoResizeTextarea(followupTextArea);
  }

  startStreamingMode();
  updateFollowupAvailability();
  const nextTurn = reserveNextTurnPayload();

  try {
    await window.electronAPI.requestLlmResponse({
      templateId: currentTemplate?.id,
      templateName: currentTemplate?.name || initialTemplateName || 'Follow-up',
      promptText: followupText,
      messages: toRequestMessages(nextMessages),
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

function handleReplaceText() {
  if (!allowReplaceAction) return;
  if (activeMessageEditId) {
    commitMessageEdit(activeMessageEditId);
  }

  const editedText = getReplacePayloadText();
  window.electronAPI.replaceTextAndClose(editedText);
}

function handleContinueInChatbot() {
  window.electronAPI.openMainWindow({
    conversationId: currentConversationId || '',
    templateId: Number.isFinite(Number(currentTemplate?.id)) ? Number(currentTemplate.id) : null,
    templateName: String(currentTemplate?.name || initialTemplateName || '').trim()
  });
}

async function handleCancelStreaming() {
  if (!isStreaming) {
    handleCloseReview();
    return;
  }

  try {
    await window.electronAPI.cancelResponseStreaming();
  } catch (error) {
    console.warn('[ResponseReview] Failed to cancel streaming:', error?.message || error);
  }

  stopStreamingMode();
}

function handleCloseReview() {
  window.electronAPI.closeResponseReview();
}

async function init() {
  setupDebugLogging({ label: 'ResponseReview' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  const urlParams = new URLSearchParams(window.location.search);
  const templateId = Number(urlParams.get('templateId')) || null;
  const encodedConversationId = urlParams.get('conversationId') || '';
  const parsedTurnIndex = Number(urlParams.get('turnIndex')) || 0;
  const encodedTemplateName = urlParams.get('template') || 'Unknown Action';
  const responseText = urlParams.get('response') || '';
  const encodedCapturedText = urlParams.get('text') || '';
  deferInitialLlmStart = urlParams.get('deferInitialLlmStart') === '1';
  allowReplaceAction = urlParams.get('allowReplace') !== '0';
  resumeConversationMode = urlParams.get('resumeConversation') === '1';

  initialTemplateName = encodedTemplateName !== 'Unknown Action'
    ? decodeURIComponent(encodedTemplateName)
    : encodedTemplateName;

  currentResponseText = decodeURIComponent(responseText);
  capturedText = decodeURIComponent(encodedCapturedText);
  currentConversationId = encodedConversationId ? decodeURIComponent(encodedConversationId) : '';
  currentTurnIndex = Number.isInteger(parsedTurnIndex) && parsedTurnIndex > 0 ? parsedTurnIndex : 0;
  hasStartedInitialRequest = !deferInitialLlmStart;

  setupEventListeners();
  setContextCollapsed(true);

  await hydrateInitialSelectedAttachmentsFromBootstrap();

  if (!allowReplaceAction) {
    replaceBtn.disabled = true;
  }

  if (resumeConversationMode && currentConversationId) {
    await hydrateResumedConversationState();
  }

  try {
    await renderModelSelector();
    templates = await window.electronAPI.getTemplates();
    currentTemplate = templates.find((t) => Number(t.id) === templateId) || templates.find((t) => t.name === initialTemplateName);

    if (currentTemplate) {
      const templatePreSendInputEnabled = templateAllowsPreSendInput(currentTemplate);
      supportsPreSendInput = templatePreSendInputEnabled || shouldUseForcedInitialInputMode(currentTemplate);
      initializeRuntimeWebSearchState(currentTemplate);
      setupAttachmentUi();
      renderParameters(currentTemplate);
      renderContextPanel();
      initializeChatContext();
    } else {
      supportsPreSendInput = false;
      initializeRuntimeWebSearchState(null);
      setupAttachmentUi();
      renderParameters(null);
      renderContextPanel();
      initializeChatContext();
    }
  } catch (err) {
    initializeRuntimeWebSearchState(null);
    renderContextPanel();
    console.error('[ResponseReview] Failed to load templates:', err);
  }

  prefillDeferredInitialInput();
  if (followupTextArea) {
    autoResizeTextarea(followupTextArea);
  }

  if (!resumeConversationMode && !deferInitialLlmStart && !normalizeMessageContent(currentResponseText)) {
    startStreamingMode();
  } else {
    renderChatView();
  }

  updateFollowupAvailability();

  activeMessageEditId = '';
  renderChatView();

  if (deferInitialLlmStart && !hasStartedInitialRequest && followupTextArea) {
    followupTextArea.focus();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  void init();
}
