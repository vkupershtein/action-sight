import { setCurrentSelectedText, getSelectedModel, setSelectedModel, setTemperature, setMaxTokens, getTemplateParams } from './modules/state.js';
import { showNotification, hideNotification } from './modules/notifications.js';
import { setupTemplateModalListeners } from './modules/modals/template-modal.js';
import { setupSettingsModalListeners, openSettingsModal } from './modules/modals/settings-modal.js';
import { initCatalogModal } from './modules/modals/catalog-modal.js';
import { formatHotkeyForDisplay, replaceInputPlaceholder, replaceParameters } from './modules/utils.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { initModelSelector } from './modules/models.js';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

let templates = [];
let historyConversations = [];
let activeHistoryQuery = '';
let selectedToolId = null;
let defaultTemplateId = null;
let selectedHistoryConversationId = null;
let detailConversationId = '';
let detailTurnIndex = 0;
let detailMessages = [];
let pendingRequestMessages = [];
let pendingAssistantText = '';
let detailAttachments = [];
let isMainStreaming = false;
const MODAL_PARTIAL_NAMES = ['onboarding', 'settings-modal', 'template-modal', 'catalog-modal'];

/**
 * Load and inject modal partial HTML blocks.
 * @returns {Promise<void>}
 */
async function loadModalPartials() {
  const modalRoot = document.getElementById('modalRoot');
  if (!modalRoot || !window.electronAPI?.getRendererPartial) return;

  const fragments = await Promise.all(
    MODAL_PARTIAL_NAMES.map((name) => window.electronAPI.getRendererPartial(name))
  );
  modalRoot.innerHTML = fragments.join('\n');
}

/**
 * Resolve one template id to a number.
 * @param {unknown} value
 * @returns {number|null}
 */
function toTemplateId(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric;
}

/**
 * Return active selected tool.
 * @returns {object|null}
 */
function getSelectedTool() {
  const id = toTemplateId(selectedToolId);
  if (!id) return null;
  return templates.find((template) => Number(template.id) === id) || null;
}

/**
 * Normalize one conversation id from interaction rows.
 * @param {object} interaction
 * @returns {string}
 */
function getConversationId(interaction) {
  const raw = typeof interaction?.conversation_id === 'string' ? interaction.conversation_id.trim() : '';
  if (raw) return raw;
  return `legacy-${interaction?.id || '0'}`;
}

/**
 * Normalize turn index from one interaction row.
 * @param {object} interaction
 * @returns {number}
 */
function getTurnIndex(interaction) {
  const value = Number(interaction?.turn_index);
  if (Number.isInteger(value) && value > 0) return value;
  return 1;
}

/**
 * Build sorted conversation groups from interaction rows.
 * @param {Array<object>} rows
 * @returns {Array<object>}
 */
function buildConversations(rows) {
  const grouped = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const conversationId = getConversationId(row);
    if (!grouped.has(conversationId)) grouped.set(conversationId, { id: conversationId, turns: [] });
    grouped.get(conversationId).turns.push(row);
  }

  const result = Array.from(grouped.values()).map((conversation) => {
    const turns = [...conversation.turns].sort((left, right) => {
      const turnDelta = getTurnIndex(left) - getTurnIndex(right);
      if (turnDelta !== 0) return turnDelta;
      const leftTime = Date.parse(left?.created_at || '') || 0;
      const rightTime = Date.parse(right?.created_at || '') || 0;
      if (leftTime !== rightTime) return leftTime - rightTime;
      return Number(left?.id || 0) - Number(right?.id || 0);
    });
    const latest = turns[turns.length - 1] || null;
    return { id: conversation.id, turns, latest, latestTime: Date.parse(latest?.created_at || '') || 0 };
  });

  result.sort((left, right) => right.latestTime - left.latestTime);
  return result;
}

/**
 * Format one history list snippet.
 * @param {object} conversation
 * @returns {string}
 */
function getConversationSnippet(conversation) {
  const latest = conversation?.latest;
  const text = String(latest?.response_text || latest?.prompt_text || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'No content';
  if (text.length <= 70) return text;
  return `${text.slice(0, 70)}...`;
}

/**
 * Render history items in the rail.
 * @returns {void}
 */
function renderHistoryRail() {
  const listEl = document.getElementById('railHistoryList');
  if (!listEl) return;

  if (!historyConversations.length) {
    listEl.innerHTML = '<div class="rail-history-item-meta">No chats found.</div>';
    return;
  }

  listEl.innerHTML = '';
  historyConversations.forEach((conversation) => {
    const item = document.createElement('div');
    item.className = 'rail-history-item';
    if (conversation.id === selectedHistoryConversationId) item.classList.add('is-active');

    const title = String(conversation?.latest?.template_name || 'Untitled Chat');
    const date = conversation?.latest?.updated_at || conversation?.latest?.created_at || '';
    const dateText = date ? new Date(date).toLocaleString() : '';
    const header = document.createElement('div');
    header.className = 'rail-history-item-header';
    const titleEl = document.createElement('div');
    titleEl.className = 'rail-history-item-title';
    titleEl.textContent = title;
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'rail-history-delete-btn';
    deleteBtn.type = 'button';
    deleteBtn.title = 'Delete chat';
    deleteBtn.setAttribute('aria-label', 'Delete chat');
    deleteBtn.textContent = '×';
    deleteBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      void handleDeleteHistoryConversation(conversation.id, title);
    });
    header.appendChild(titleEl);
    header.appendChild(deleteBtn);

    const dateEl = document.createElement('div');
    dateEl.className = 'rail-history-item-meta';
    dateEl.textContent = dateText;
    const snippetEl = document.createElement('div');
    snippetEl.className = 'rail-history-item-meta';
    snippetEl.textContent = getConversationSnippet(conversation);
    item.appendChild(header);
    item.appendChild(dateEl);
    item.appendChild(snippetEl);

    item.addEventListener('click', () => {
      void openHistoryConversation(conversation.id);
    });

    listEl.appendChild(item);
  });
}

/**
 * Delete one history conversation from the rail list.
 * @param {string} conversationId
 * @param {string} title
 * @returns {Promise<void>}
 */
async function handleDeleteHistoryConversation(conversationId, title) {
  if (!conversationId) return;
  if (!confirm(`Delete chat "${title}"?`)) return;

  const result = await window.electronAPI.deleteInteractionConversation(conversationId);
  if (!result?.success) {
    showNotification(result?.error || 'Failed to delete chat.', 'error');
    return;
  }

  if (selectedHistoryConversationId === conversationId) {
    selectedHistoryConversationId = null;
    detailConversationId = '';
    detailTurnIndex = 0;
    detailMessages = [];
    pendingRequestMessages = [];
    pendingAssistantText = '';
    isMainStreaming = false;
    renderDetailChat();
  }

  await refreshHistoryList(activeHistoryQuery);
  showNotification('Chat deleted.', 'info');
}

/**
 * Toggle active workspace view.
 * @param {'tools'|'detail'} view
 * @returns {void}
 */
function setWorkspaceView(view) {
  const palette = document.getElementById('toolsPaletteView');
  const detail = document.getElementById('toolDetailView');
  const toolsBtn = document.getElementById('railToolsBtn');
  if (!palette || !detail) return;

  const isTools = view === 'tools';
  palette.hidden = !isTools;
  detail.hidden = isTools;
  palette.classList.toggle('is-active', isTools);
  detail.classList.toggle('is-active', !isTools);
  if (toolsBtn) toolsBtn.classList.toggle('is-active', isTools);
}

/**
 * Render tool tiles.
 * @returns {void}
 */
function renderToolsGrid() {
  const grid = document.getElementById('toolsGrid');
  if (!grid) return;

  if (!templates.length) {
    grid.innerHTML = '<div class="rail-history-item-meta">No tools yet. Use + New Tool.</div>';
    return;
  }

  grid.innerHTML = '';
  templates.forEach((tool) => {
    const tile = document.createElement('button');
    tile.className = 'tool-tile';
    tile.type = 'button';

    const toolId = Number(tool.id);
    const isPinned = defaultTemplateId && toolId === defaultTemplateId;
    const hotkey = String(tool?.templateHotkey ?? tool?.template_hotkey ?? '').trim();

    tile.innerHTML = `
      <div class="tool-tile-header">
        <div class="tool-tile-name">${tool.name}</div>
        <button class="icon-btn tile-pin-btn" data-tool-id="${toolId}" title="${isPinned ? 'Unpin default' : 'Pin as default'}" aria-label="${isPinned ? 'Unpin default' : 'Pin as default'}">${isPinned ? '★' : '☆'}</button>
      </div>
      <div class="tool-tile-footer">
        ${hotkey ? `<span class="pill">${formatHotkeyForDisplay(hotkey)}</span>` : '<span class="pill">No hotkey</span>'}
        ${isPinned ? '<span class="pill">Default</span>' : ''}
      </div>
    `;

    tile.addEventListener('click', (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('.tile-pin-btn')) return;
      openToolDetail(toolId, { resetConversation: true });
    });

    const pinBtn = tile.querySelector('.tile-pin-btn');
    if (pinBtn instanceof HTMLElement) {
      pinBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        void toggleDefaultTemplate(toolId);
      });
    }

    grid.appendChild(tile);
  });
}

/**
 * Render selected tool metadata in detail screen.
 * @returns {void}
 */
function renderToolDetailMetadata() {
  const tool = getSelectedTool();
  const nameEl = document.getElementById('detailToolName');
  const hotkeyEl = document.getElementById('detailToolHotkey');
  const promptEl = document.getElementById('detailPromptPreview');
  const pinBtn = document.getElementById('detailPinBtn');
  const chatModeBadge = document.getElementById('detailChatModeBadge');
  const screenshotModeBadge = document.getElementById('detailScreenshotModeBadge');
  const webSearchModeBadge = document.getElementById('detailWebSearchModeBadge');

  if (!tool || !nameEl || !promptEl || !pinBtn) return;

  nameEl.textContent = tool.name;
  promptEl.textContent = tool.prompt || '';

  const hotkey = String(tool?.templateHotkey ?? tool?.template_hotkey ?? '').trim();
  if (hotkeyEl) {
    hotkeyEl.hidden = !hotkey;
    hotkeyEl.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : '';
  }

  const isPinned = defaultTemplateId && Number(tool.id) === Number(defaultTemplateId);
  pinBtn.textContent = isPinned ? '★' : '☆';
  pinBtn.title = isPinned ? 'Unpin default' : 'Pin as default';
  pinBtn.setAttribute('aria-label', isPinned ? 'Unpin default' : 'Pin as default');

  if (chatModeBadge) chatModeBadge.classList.toggle('is-active', Boolean(tool?.allowPreSendInput ?? tool?.allow_pre_send_input));
  if (screenshotModeBadge) screenshotModeBadge.classList.toggle('is-active', Boolean(tool?.allowScreenshotInput ?? tool?.allow_screenshot_input));
  if (webSearchModeBadge) webSearchModeBadge.classList.toggle('is-active', Boolean(tool?.enableWebSearch ?? tool?.enable_web_search));
}

/**
 * Render detail chat transcript.
 * @returns {void}
 */
function renderDetailChat() {
  const chatPane = document.getElementById('detailChatPane');
  const descriptionPane = document.getElementById('detailDescriptionPane');
  const messagesEl = document.getElementById('detailChatMessages');
  if (!chatPane || !descriptionPane || !messagesEl) return;

  const shouldShowChat = detailMessages.length > 0 || isMainStreaming;
  chatPane.hidden = !shouldShowChat;
  descriptionPane.hidden = shouldShowChat;

  if (!shouldShowChat) {
    messagesEl.innerHTML = '';
    return;
  }

  const renderMessages = [...detailMessages];
  if (isMainStreaming && pendingRequestMessages.length > 0) {
    const hasPendingUser = renderMessages.length === 0 || renderMessages[renderMessages.length - 1].role !== 'user';
    if (hasPendingUser) {
      const pendingUser = pendingRequestMessages[pendingRequestMessages.length - 1];
      if (pendingUser?.role === 'user') renderMessages.push({ role: 'user', content: pendingUser.content });
    }
  }
  if (isMainStreaming) renderMessages.push({ role: 'assistant', content: pendingAssistantText || '...' });

  messagesEl.innerHTML = '';
  renderMessages.forEach((message) => {
    const bubble = document.createElement('div');
    bubble.className = `chat-message ${message.role === 'user' ? 'user' : 'assistant'}`;
    bubble.textContent = message.content || '';
    messagesEl.appendChild(bubble);
  });
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

/**
 * Normalize template from IPC.
 * @param {object} template
 * @returns {object}
 */
function normalizeTemplate(template) {
  return {
    ...template,
    id: Number(template.id),
    allowPreSendInput: Boolean(template.allowPreSendInput ?? template.allow_pre_send_input),
    allowScreenshotInput: Boolean(template.allowScreenshotInput ?? template.allow_screenshot_input),
    enableWebSearch: Boolean(template.enableWebSearch ?? template.enable_web_search)
  };
}

/**
 * Refresh tools and default pin data.
 * @returns {Promise<void>}
 */
async function refreshTemplates() {
  const rawTemplates = await window.electronAPI.getTemplates();
  templates = (Array.isArray(rawTemplates) ? rawTemplates : []).map(normalizeTemplate);
  const rawDefault = await window.electronAPI.getDefaultTemplateId();
  defaultTemplateId = rawDefault ? Number(rawDefault) : null;
  renderToolsGrid();

  if (selectedToolId && !templates.some((tool) => Number(tool.id) === Number(selectedToolId))) {
    selectedToolId = null;
    setWorkspaceView('tools');
  }
  if (selectedToolId) renderToolDetailMetadata();
}

/**
 * Toggle default template pin.
 * @param {number} toolId
 * @returns {Promise<void>}
 */
async function toggleDefaultTemplate(toolId) {
  const nextId = Number(defaultTemplateId) === Number(toolId) ? '' : String(toolId);
  const result = await window.electronAPI.setDefaultTemplateId(nextId);
  if (!result?.success) {
    showNotification(result?.error || 'Failed to update default tool.', 'error');
    return;
  }
  defaultTemplateId = result.id ? Number(result.id) : null;
  renderToolsGrid();
  renderToolDetailMetadata();
}

/**
 * Open tool detail view.
 * @param {number} toolId
 * @param {{resetConversation?: boolean}} options
 * @returns {void}
 */
function openToolDetail(toolId, options = {}) {
  const targetTool = templates.find((tool) => Number(tool.id) === Number(toolId));
  if (!targetTool) return;

  selectedToolId = Number(toolId);
  if (options.resetConversation) {
    detailConversationId = '';
    detailTurnIndex = 0;
    detailMessages = [];
    pendingAssistantText = '';
    pendingRequestMessages = [];
    detailAttachments = [];
    isMainStreaming = false;
    selectedHistoryConversationId = null;
    renderAttachmentList();
  }

  setWorkspaceView('detail');
  renderToolDetailMetadata();
  renderDetailChat();
}

/**
 * Create random conversation id.
 * @returns {string}
 */
function createConversationId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return `conversation-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Build request attachments.
 * @returns {Array<object>}
 */
function buildAttachmentParts() {
  return detailAttachments.map((item) => ({ type: item.type, dataUrl: item.dataUrl, name: item.name }));
}

/**
 * Build first-turn prompt from tool template.
 * @param {object} tool
 * @param {string} inputText
 * @returns {string}
 */
function buildInitialPrompt(tool, inputText) {
  let promptText = replaceInputPlaceholder(tool.prompt || '', inputText || '');
  promptText = replaceParameters(promptText, getTemplateParams(tool.id));
  return promptText;
}

/**
 * Convert one file to attachment payload.
 * @param {File} file
 * @returns {Promise<object|null>}
 */
function readAttachmentFile(file) {
  return new Promise((resolve) => {
    const isImage = String(file?.type || '').toLowerCase().startsWith('image/');
    const isPdf = String(file?.type || '').toLowerCase() === 'application/pdf';
    if (!file || (!isImage && !isPdf)) {
      resolve(null);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:')) {
        resolve(null);
        return;
      }
      resolve({ name: file.name || (isImage ? 'image' : 'document.pdf'), type: isImage ? 'image' : 'pdf', dataUrl });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * Render detail attachment chips.
 * @returns {void}
 */
function renderAttachmentList() {
  const listEl = document.getElementById('detailAttachmentList');
  if (!listEl) return;
  listEl.innerHTML = '';

  detailAttachments.forEach((attachment, index) => {
    const chip = document.createElement('div');
    chip.className = 'attachment-chip';
    chip.innerHTML = `<span>${attachment.type.toUpperCase()}: ${attachment.name}</span><button type="button" aria-label="Remove attachment">×</button>`;
    const removeBtn = chip.querySelector('button');
    removeBtn?.addEventListener('click', () => {
      detailAttachments = detailAttachments.filter((_, itemIndex) => itemIndex !== index);
      renderAttachmentList();
    });
    listEl.appendChild(chip);
  });
}

/**
 * Send one inline chat message from tool detail screen.
 * @returns {Promise<void>}
 */
async function sendDetailMessage() {
  if (isMainStreaming) return;

  const tool = getSelectedTool();
  const inputEl = document.getElementById('detailComposerInput');
  if (!tool || !inputEl) return;

  const userText = String(inputEl.value || '').trim();
  if (!userText && detailAttachments.length === 0) return;

  const settings = await window.electronAPI.getLlmSettings();
  const model = getSelectedModel() || settings?.selectedModel;
  if (!model) {
    showNotification('Please select a model before sending a message.', 'error');
    return;
  }

  let promptText = userText;
  let requestMessages = [];
  if (!detailMessages.length) {
    promptText = buildInitialPrompt(tool, userText);
    requestMessages = [{ role: 'user', content: promptText }];
  } else {
    requestMessages = [...detailMessages, { role: 'user', content: userText }];
  }

  if (!detailConversationId) {
    detailConversationId = createConversationId();
    detailTurnIndex = 0;
  }

  pendingRequestMessages = requestMessages;
  pendingAssistantText = '';
  isMainStreaming = true;
  inputEl.value = '';
  renderDetailChat();

  try {
    await window.electronAPI.requestLlmResponse({
      templateId: tool.id,
      templateName: tool.name,
      promptText,
      messages: requestMessages,
      inputText: userText,
      model,
      conversationId: detailConversationId,
      turnIndex: detailTurnIndex > 0 ? detailTurnIndex + 1 : 1,
      attachments: buildAttachmentParts(),
      enableWebSearch: Boolean(tool.enableWebSearch),
      temperature: settings?.temperature,
      maxTokens: settings?.maxTokens,
      streamTarget: 'main'
    });
  } catch (error) {
    isMainStreaming = false;
    pendingRequestMessages = [];
    pendingAssistantText = '';
    renderDetailChat();
    showNotification(error?.message || 'Failed to send message.', 'error');
  }
}

/**
 * Handle main-target stream updates.
 * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
 * @returns {void}
 */
function handleMainStreamUpdate(payload) {
  pendingAssistantText = typeof payload?.responseText === 'string' ? payload.responseText : '';
  if (typeof payload?.conversationId === 'string' && payload.conversationId.trim()) detailConversationId = payload.conversationId;
  if (Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0) detailTurnIndex = payload.turnIndex;
  renderDetailChat();
}

/**
 * Handle main-target stream completion.
 * @param {{responseText: string, conversationId: string, turnIndex: number}} payload
 * @returns {void}
 */
function handleMainStreamComplete(payload) {
  const responseText = typeof payload?.responseText === 'string' ? payload.responseText : pendingAssistantText;
  if (pendingRequestMessages.length > 0) {
    detailMessages = [...pendingRequestMessages, { role: 'assistant', content: responseText || '' }];
  }

  if (typeof payload?.conversationId === 'string' && payload.conversationId.trim()) detailConversationId = payload.conversationId;
  if (Number.isInteger(payload?.turnIndex) && payload.turnIndex > 0) detailTurnIndex = payload.turnIndex;

  isMainStreaming = false;
  pendingAssistantText = '';
  pendingRequestMessages = [];
  detailAttachments = [];
  renderAttachmentList();
  renderDetailChat();
  void refreshHistoryList(activeHistoryQuery);
}

/**
 * Refresh rail history list/search result.
 * @param {string} query
 * @returns {Promise<void>}
 */
async function refreshHistoryList(query = '') {
  activeHistoryQuery = query;
  const normalized = String(query || '').trim();
  if (normalized) {
    const result = await window.electronAPI.searchInteractions({ query: normalized, limit: 80, offset: 0 });
    historyConversations = buildConversations(Array.isArray(result?.interactions) ? result.interactions : []);
  } else {
    const rows = await window.electronAPI.getInteractions(220);
    historyConversations = buildConversations(rows);
  }
  renderHistoryRail();
}

/**
 * Build transcript messages from stored turns.
 * @param {Array<object>} turns
 * @returns {Array<{role: string, content: string}>}
 */
function buildMessagesFromTurns(turns) {
  const output = [];
  for (const turn of Array.isArray(turns) ? turns : []) {
    const prompt = String(turn?.prompt_text || '').trim();
    const response = String(turn?.response_text || '').trim();
    if (prompt) output.push({ role: 'user', content: prompt });
    if (response) output.push({ role: 'assistant', content: response });
  }
  return output;
}

/**
 * Open one history conversation in detail view.
 * @param {string} conversationId
 * @returns {Promise<void>}
 */
async function openHistoryConversation(conversationId) {
  if (!conversationId) return;
  const result = await window.electronAPI.getInteractionConversation(conversationId);
  const turns = Array.isArray(result?.interactions) ? result.interactions : [];
  if (!result?.success || turns.length === 0) {
    showNotification('Unable to open selected chat.', 'error');
    return;
  }

  const latest = turns[turns.length - 1];
  const templateId = Number(latest?.template_id);
  if (!Number.isFinite(templateId) || !templates.some((tool) => Number(tool.id) === templateId)) {
    showNotification('The original tool no longer exists for this chat.', 'error');
    return;
  }

  selectedHistoryConversationId = conversationId;
  detailConversationId = conversationId;
  detailTurnIndex = Number.isInteger(latest?.turn_index) && latest.turn_index > 0 ? latest.turn_index : turns.length;
  detailMessages = buildMessagesFromTurns(turns);
  pendingRequestMessages = [];
  pendingAssistantText = '';
  isMainStreaming = false;

  openToolDetail(templateId, { resetConversation: false });
  renderDetailChat();
  renderHistoryRail();
}

/**
 * Toggle left rail collapsed state icon and tooltip.
 * @param {boolean} collapsed
 * @returns {void}
 */
function updateRailToggleState(collapsed) {
  const button = document.getElementById('railToggleBtn');
  const appShell = document.querySelector('.app-shell');
  if (!button) return;
  button.textContent = collapsed ? '>' : '<';
  button.title = collapsed ? 'Expand rail' : 'Collapse rail';
  button.setAttribute('aria-label', collapsed ? 'Expand rail' : 'Collapse rail');
  if (appShell instanceof HTMLElement) {
    appShell.dataset.railCollapsed = collapsed ? 'true' : 'false';
    appShell.style.gridTemplateColumns = collapsed ? '84px minmax(0, 1fr)' : '330px minmax(0, 1fr)';
  }
}

/**
 * Refresh connect-status text.
 * @returns {Promise<void>}
 */
async function refreshConnectStatus() {
  const button = document.getElementById('connectStatusBtn');
  if (!button) return;
  try {
    const status = await window.electronAPI.getOpenRouterAuthStatus();
    button.textContent = status?.hasKey ? 'Connected' : 'Not Connected';
  } catch (_error) {
    button.textContent = 'Connect Status';
  }
}

/**
 * Build prompt text for workflow background execution.
 * @param {object} template
 * @param {string} capturedText
 * @returns {string}
 */
function buildPromptText(template, capturedText) {
  let promptText = replaceInputPlaceholder(template.prompt, capturedText);
  promptText = replaceParameters(promptText, getTemplateParams(template.id));
  return promptText;
}

/**
 * Process workflow background event.
 * @param {object} data
 * @returns {Promise<void>}
 */
async function handleProcessTemplateBackground(data) {
  const template = data?.template;
  const capturedText = data?.capturedText || '';
  const initialAttachments = Array.isArray(data?.initialAttachments) ? data.initialAttachments : [];
  if (!template) return;

  const model = getSelectedModel();
  if (!model) {
    await window.electronAPI.openMainWindow();
    showNotification('Please select a model before sending a request.', 'error');
    return;
  }

  const settings = await window.electronAPI.getLlmSettings();
  await window.electronAPI.requestLlmResponse({
    templateId: template.id,
    templateName: template.name,
    promptText: buildPromptText(template, capturedText),
    inputText: capturedText,
    model,
    attachments: initialAttachments,
    enableWebSearch: Boolean(template?.enableWebSearch ?? template?.enable_web_search),
    temperature: settings?.temperature,
    maxTokens: settings?.maxTokens,
    streamTarget: 'review'
  });
}

/**
 * Setup UI event listeners.
 * @returns {void}
 */
function setupWorkspaceListeners() {
  const railToggleBtn = document.getElementById('railToggleBtn');
  const leftRail = document.getElementById('leftRail');
  const railToolsBtn = document.getElementById('railToolsBtn');
  const railHistorySearchInput = document.getElementById('railHistorySearchInput');
  const backToToolsBtn = document.getElementById('backToToolsBtn');
  const detailPinBtn = document.getElementById('detailPinBtn');
  const detailEditBtn = document.getElementById('detailEditBtn');
  const detailSendBtn = document.getElementById('detailSendBtn');
  const detailComposerInput = document.getElementById('detailComposerInput');
  const detailAddAttachmentBtn = document.getElementById('detailAddAttachmentBtn');
  const detailAttachmentInput = document.getElementById('detailAttachmentInput');
  const connectStatusBtn = document.getElementById('connectStatusBtn');

  railToggleBtn?.addEventListener('click', () => {
    if (!leftRail) return;
    const collapsed = leftRail.dataset.collapsed === 'true';
    leftRail.dataset.collapsed = collapsed ? 'false' : 'true';
    updateRailToggleState(!collapsed);
  });

  railToolsBtn?.addEventListener('click', () => {
    setWorkspaceView('tools');
  });

  railHistorySearchInput?.addEventListener('input', (event) => {
    const value = event.target instanceof HTMLInputElement ? event.target.value : '';
    void refreshHistoryList(value);
  });

  backToToolsBtn?.addEventListener('click', () => {
    setWorkspaceView('tools');
  });

  detailPinBtn?.addEventListener('click', () => {
    const tool = getSelectedTool();
    if (!tool) return;
    void toggleDefaultTemplate(tool.id);
  });

  detailEditBtn?.addEventListener('click', () => {
    const tool = getSelectedTool();
    if (!tool) return;
    window.dispatchEvent(new CustomEvent('openEditModal', { detail: tool }));
  });

  detailSendBtn?.addEventListener('click', () => {
    void sendDetailMessage();
  });

  detailComposerInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void sendDetailMessage();
  });

  detailAddAttachmentBtn?.addEventListener('click', () => {
    if (detailAttachmentInput instanceof HTMLInputElement) detailAttachmentInput.click();
  });

  detailAttachmentInput?.addEventListener('change', async (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;

    const files = Array.from(input.files || []);
    for (const file of files) {
      const normalized = await readAttachmentFile(file);
      if (normalized) detailAttachments.push(normalized);
    }

    input.value = '';
    renderAttachmentList();
  });

  connectStatusBtn?.addEventListener('click', () => {
    void openSettingsModal({ section: 'openrouter' });
  });

  updateRailToggleState(leftRail?.dataset.collapsed === 'true');
}

/**
 * Setup onboarding handlers.
 * @returns {void}
 */
function setupOnboardingListeners() {
  const gotItBtn = document.getElementById('onboardingGotItBtn');
  const closeBtn = document.getElementById('closeOnboardingBtn');
  const openSettingsBtn = document.getElementById('onboardingOpenSettingsBtn');
  const connectBtn = document.getElementById('onboardingConnectOpenRouterBtn');
  const overlay = document.getElementById('onboardingOverlay');

  const hideOnboardingOverlay = async () => {
    const dontShow = document.getElementById('dontShowOnboardingAgain');
    if (dontShow instanceof HTMLInputElement && dontShow.checked) {
      await window.electronAPI.setOnboardingSeen(true);
    }
    overlay?.classList.remove('active');
    overlay?.setAttribute('aria-hidden', 'true');
  };

  const showOnboardingOverlay = (hotkey) => {
    const hotkeyEl = document.getElementById('onboardingHotkey');
    if (hotkeyEl) hotkeyEl.textContent = hotkey ? formatHotkeyForDisplay(hotkey) : 'your hotkey';
    overlay?.classList.add('active');
    overlay?.setAttribute('aria-hidden', 'false');
  };

  gotItBtn?.addEventListener('click', () => { void hideOnboardingOverlay(); });
  closeBtn?.addEventListener('click', () => { void hideOnboardingOverlay(); });
  openSettingsBtn?.addEventListener('click', () => {
    void hideOnboardingOverlay();
    void openSettingsModal({ section: 'openrouter' });
  });
  connectBtn?.addEventListener('click', async () => {
    await hideOnboardingOverlay();
    const result = await window.electronAPI.startOpenRouterOAuth();
    if (!result?.success) showNotification(result?.error || 'OpenRouter login failed.', 'error');
    else showNotification('OpenRouter connected.', 'success');
    await refreshConnectStatus();
  });

  overlay?.addEventListener('click', (event) => {
    if (event.target === overlay) void hideOnboardingOverlay();
  });

  window.electronAPI.onShowOnboarding(async (payload) => {
    const fallbackHotkey = await window.electronAPI.getHotkey().catch(() => null);
    showOnboardingOverlay(payload?.hotkey || fallbackHotkey);
  });
}

/**
 * Initialize app runtime.
 * @returns {Promise<void>}
 */
async function init() {
  setupDebugLogging({ label: 'MainWindow' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();
  await loadModalPartials();

  setupTemplateModalListeners();
  setupSettingsModalListeners();
  initCatalogModal();
  setupWorkspaceListeners();
  setupOnboardingListeners();

  try {
    const settings = await window.electronAPI.getLlmSettings();
    if (settings?.selectedModel) setSelectedModel(settings.selectedModel);
    if (typeof settings?.temperature === 'number') setTemperature(settings.temperature);
    if (typeof settings?.maxTokens === 'number') setMaxTokens(settings.maxTokens);
  } catch (_error) {
  }

  await refreshTemplates();
  await refreshHistoryList('');
  await refreshConnectStatus();

  initModelSelector();
  setWorkspaceView('tools');

  window.electronAPI.onSelectedTextCaptured((text) => {
    setCurrentSelectedText(text);
    hideNotification();
  });

  window.electronAPI.onTextCaptureFailed(() => {
    showNotification('Could not capture selected text. Please try the global hotkey again.', 'error');
  });

  window.electronAPI.onProcessTemplateBackground((payload) => {
    void handleProcessTemplateBackground(payload);
  });

  window.electronAPI.onMainResponseUpdate?.((payload) => {
    handleMainStreamUpdate(payload);
  });

  window.electronAPI.onMainResponseComplete?.((payload) => {
    handleMainStreamComplete(payload);
  });

  window.electronAPI.onLlmError((payload) => {
    if (isMainStreaming) {
      isMainStreaming = false;
      pendingRequestMessages = [];
      pendingAssistantText = '';
      renderDetailChat();
    }
    showNotification(payload?.message || 'OpenRouter request failed.', 'error');
  });

  window.electronAPI.onOpenRouterAuthChanged(() => {
    void refreshConnectStatus();
  });

  window.addEventListener('history-bulk-deleted', () => {
    void refreshHistoryList(activeHistoryQuery);
  });
  window.addEventListener('history-imported', () => {
    void refreshHistoryList(activeHistoryQuery);
  });
  window.addEventListener('templates-changed', () => {
    void refreshTemplates();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void init();
  });
} else {
  void init();
}

