import { getDomElements } from './dom.js';
import { renderMarkdownToSafeHtml } from './markdown.js';

const SEARCH_DEBOUNCE_MS = 250;
const DEFAULT_HISTORY_LIMIT = 200;
const DEFAULT_SEARCH_LIMIT = 40;

let interactions = [];
let selectedConversationId = null;
let activeSearchQuery = '';
let searchDebounceTimer = null;
let searchMatchMap = new Map();

/**
 * Escape arbitrary text for safe HTML rendering.
 * @param {string} value - Raw text.
 * @returns {string}
 */
function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value ?? '';
  return div.innerHTML;
}

/**
 * Format timestamp strings for display.
 * @param {string} value - Timestamp value.
 * @returns {string}
 */
function formatTimestamp(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

/**
 * Resolve conversation id from one interaction.
 * @param {object} interaction - Interaction row.
 * @returns {string}
 */
function getConversationId(interaction) {
  if (typeof interaction?.conversation_id === 'string' && interaction.conversation_id.trim().length > 0) {
    return interaction.conversation_id;
  }
  return `legacy-${interaction?.id}`;
}

/**
 * Resolve turn index from one interaction.
 * @param {object} interaction - Interaction row.
 * @returns {number}
 */
function getTurnIndex(interaction) {
  return Number.isInteger(interaction?.turn_index) && interaction.turn_index > 0
    ? interaction.turn_index
    : 1;
}

/**
 * Resolve the conversation title for one interaction.
 * @param {object} interaction - Interaction row.
 * @returns {string}
 */
function getTitle(interaction) {
  return interaction?.template_name || 'Untitled template';
}

/**
 * Convert text to a compact preview snippet.
 * @param {string} text - Input text.
 * @returns {string}
 */
function getSnippet(text) {
  if (!text) return '';
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= 120) return trimmed;
  return `${trimmed.slice(0, 120)}...`;
}

/**
 * Convert timestamp input to sortable time value.
 * @param {string} value - Timestamp value.
 * @returns {number}
 */
function toSortableTime(value) {
  if (!value) return 0;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}


/**
 * Convert interactions into grouped conversation objects.
 * @param {Array<object>} rows - Interaction rows.
 * @param {Map<string, number>} rankMap - Optional rank map.
 * @returns {Array<object>}
 */
function buildConversations(rows, rankMap = new Map()) {
  const byConversation = new Map();

  rows.forEach((interaction) => {
    const conversationId = getConversationId(interaction);
    if (!byConversation.has(conversationId)) {
      byConversation.set(conversationId, { id: conversationId, turns: [] });
    }
    byConversation.get(conversationId).turns.push(interaction);
  });

  const conversations = Array.from(byConversation.values()).map((conversation) => {
    const turns = [...conversation.turns].sort((left, right) => {
      const turnDelta = getTurnIndex(left) - getTurnIndex(right);
      if (turnDelta !== 0) return turnDelta;
      const timeDelta = toSortableTime(left.created_at) - toSortableTime(right.created_at);
      if (timeDelta !== 0) return timeDelta;
      return (left.id || 0) - (right.id || 0);
    });

    return {
      id: conversation.id,
      turns,
      latestTurn: turns[turns.length - 1] || null
    };
  });

  conversations.sort((left, right) => {
    const rightScore = Number(rankMap.get(right.id));
    const leftScore = Number(rankMap.get(left.id));
    const rightHasScore = Number.isFinite(rightScore);
    const leftHasScore = Number.isFinite(leftScore);

    if (rightHasScore && leftHasScore && rightScore !== leftScore) {
      return rightScore - leftScore;
    }
    if (rightHasScore && !leftHasScore) return -1;
    if (!rightHasScore && leftHasScore) return 1;

    const rightTime = toSortableTime(right.latestTurn?.created_at);
    const leftTime = toSortableTime(left.latestTurn?.created_at);
    if (rightTime !== leftTime) return rightTime - leftTime;
    return (right.latestTurn?.id || 0) - (left.latestTurn?.id || 0);
  });

  return conversations;
}

/**
 * Request conversation resume for a history item.
 * @param {string} conversationId - Conversation identifier.
 * @returns {Promise<void>}
 */
async function resumeConversation(conversationId) {
  if (!conversationId) return;

  try {
    const result = await window.electronAPI.resumeInteractionConversation(conversationId);
    if (!result?.success) {
      console.warn('[History] Failed to resume conversation:', result?.error || 'unknown error');
    }
  } catch (error) {
    console.warn('[History] Conversation resume failed:', error?.message || error);
  }
}

/**
 * Resolve list snippet for one conversation.
 * @param {object} conversation - Conversation object.
 * @returns {string}
 */
function getConversationSnippet(conversation) {
  const fromSearch = searchMatchMap.get(conversation.id)?.snippet;
  if (typeof fromSearch === 'string' && fromSearch.trim()) {
    return fromSearch.trim();
  }

  const latest = conversation.latestTurn;
  return getSnippet(latest?.response_text || latest?.prompt_text || '');
}

/**
 * Open a clicked markdown link in the system browser and block in-window navigation.
 * @param {MouseEvent} event - Click event.
 * @returns {Promise<void>}
 */
async function handleHistoryLinkClick(event) {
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
    console.warn('[History] Failed to open external link:', error?.message || error);
  }
}

/**
 * Render one selected conversation detail view.
 * @param {object|null} conversation - Conversation object.
 * @returns {void}
 */
function renderDetail(conversation) {
  const dom = getDomElements();
  if (!dom.historyDetail) return;

  if (!conversation || !conversation.latestTurn) {
    dom.historyDetail.innerHTML = '<div class="history-empty">Select a chat to see details.</div>';
    return;
  }

  const latest = conversation.latestTurn;
  const status = latest.status || 'unknown';
  const statusLabel = escapeHtml(status);
  const turnsMarkup = conversation.turns.map((turn) => {
    const promptText = escapeHtml(turn.prompt_text || '');
    const responseText = renderMarkdownToSafeHtml(turn.response_text || '');
    const errorMarkup = turn.error
      ? `<div class="history-message history-message-error"><pre class="history-message-body history-error">${escapeHtml(turn.error)}</pre></div>`
      : '';

    return `
      <div class="history-message history-message-user">
        <pre class="history-message-body">${promptText}</pre>
      </div>
      <div class="history-message history-message-ai">
        <div class="history-message-body history-markdown-body">${responseText || '<p class="history-markdown-placeholder">No response.</p>'}</div>
      </div>
      ${errorMarkup}
    `;
  }).join('');

  dom.historyDetail.innerHTML = `
    <div class="history-detail-header">
      <div class="history-detail-title">${escapeHtml(getTitle(latest))}</div>
      <div class="history-detail-meta">
        <span>${escapeHtml(latest.model || '')}</span>
        <span class="history-dot">&middot;</span>
        <span>${formatTimestamp(latest.created_at)}</span>
        <span class="history-dot">&middot;</span>
        <span>${conversation.turns.length} turn${conversation.turns.length === 1 ? '' : 's'}</span>
        <span class="history-dot">&middot;</span>
        <span class="history-status status-${status}">${statusLabel}</span>
      </div>
      <div class="history-detail-actions">
        <button class="history-resume-btn" data-conversation-id="${escapeHtml(conversation.id)}" type="button" title="Resume chat" aria-label="Resume chat">&#9654;</button>
      </div>
    </div>
    ${turnsMarkup}
  `;

  const resumeBtn = dom.historyDetail.querySelector('.history-resume-btn');
  if (resumeBtn) {
    resumeBtn.addEventListener('click', () => {
      void resumeConversation(conversation.id);
    });
  }

  dom.historyDetail.onclick = (event) => {
    void handleHistoryLinkClick(event);
  };
}

/**
 * Render conversation list and active detail panel.
 * @returns {void}
 */
function renderList() {
  const dom = getDomElements();
  if (!dom.historyList) return;

  const rankMap = new Map();
  searchMatchMap.forEach((match, conversationId) => {
    rankMap.set(conversationId, Number(match?.score));
  });

  const conversations = buildConversations(interactions, rankMap);

  if (!conversations.length) {
    const emptyText = activeSearchQuery.trim()
      ? 'No chats matched your search.'
      : 'No chats yet. Trigger a template to start.';
    dom.historyList.innerHTML = `<div class="history-empty">${emptyText}</div>`;
    renderDetail(null);
    return;
  }

  if (!selectedConversationId || !conversations.some((conversation) => conversation.id === selectedConversationId)) {
    selectedConversationId = conversations[0].id;
  }

  dom.historyList.innerHTML = '';

  conversations.forEach((conversation) => {
    const latest = conversation.latestTurn;
    if (!latest) return;

    const item = document.createElement('div');
    item.className = 'history-item';
    item.tabIndex = 0;
    if (conversation.id === selectedConversationId) {
      item.classList.add('selected');
    }

    const status = latest.status || 'unknown';
    const statusLabel = escapeHtml(status);

    item.innerHTML = `
      <div class="history-item-header">
        <span class="history-item-title">${escapeHtml(getTitle(latest))}</span>
        <div class="history-item-actions">
          <span class="history-item-status status-${status}">${statusLabel}</span>
          <button class="history-delete" title="Delete chat">x</button>
        </div>
      </div>
      <div class="history-item-meta">
        <span>${escapeHtml(latest.model || '')}</span>
        <span class="history-dot">&middot;</span>
        <span>${formatTimestamp(latest.created_at)}</span>
        <span class="history-dot">&middot;</span>
        <span>${conversation.turns.length} turn${conversation.turns.length === 1 ? '' : 's'}</span>
      </div>
      <div class="history-item-snippet">${escapeHtml(getConversationSnippet(conversation))}</div>
    `;

    item.addEventListener('click', () => {
      selectedConversationId = conversation.id;
      renderList();
    });

    item.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      selectedConversationId = conversation.id;
      renderList();
    });

    const deleteBtn = item.querySelector('.history-delete');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', async (event) => {
        event.stopPropagation();
        try {
          const result = await window.electronAPI.deleteInteractionConversation(conversation.id);
          if (!result?.success) {
            console.warn('[History] Failed to delete conversation:', result?.error || 'unknown error');
            return;
          }
          if (activeSearchQuery.trim()) {
            await loadSearchHistory(activeSearchQuery);
            return;
          }
          interactions = interactions.filter((interaction) => getConversationId(interaction) !== conversation.id);
          const remaining = buildConversations(interactions);
          selectedConversationId = remaining[0]?.id || null;
          renderList();
        } catch (err) {
          console.warn('[History] Conversation delete failed:', err?.message || err);
        }
      });
    }

    dom.historyList.appendChild(item);
  });

  const selectedConversation = conversations.find((conversation) => conversation.id === selectedConversationId) || null;
  renderDetail(selectedConversation);
}

/**
 * Update or append one interaction row in local state.
 * @param {object} updated - Updated interaction row.
 * @returns {void}
 */
function upsertInteraction(updated) {
  if (!updated || !updated.id) return;
  const idx = interactions.findIndex((item) => item.id === updated.id);
  if (idx === -1) {
    interactions = [updated, ...interactions];
  } else {
    interactions[idx] = { ...interactions[idx], ...updated };
  }
}

/**
 * Load default history feed.
 * @returns {Promise<void>}
 */
async function loadDefaultHistory() {
  try {
    interactions = await window.electronAPI.getInteractions(DEFAULT_HISTORY_LIMIT);
  } catch (error) {
    console.warn('[History] Failed to load history:', error?.message || error);
    interactions = [];
  }
  searchMatchMap = new Map();
  const conversations = buildConversations(interactions);
  selectedConversationId = conversations[0]?.id || null;
  renderList();
}

/**
 * Convert search match rows to a map keyed by conversation id.
 * @param {Array<object>} matches - Search match array.
 * @returns {Map<string, object>}
 */
function toSearchMatchMap(matches) {
  const output = new Map();
  if (!Array.isArray(matches)) return output;
  matches.forEach((entry) => {
    if (typeof entry?.conversationId !== 'string' || !entry.conversationId.trim()) return;
    output.set(entry.conversationId, {
      score: Number(entry?.score),
      snippet: entry?.snippet || ''
    });
  });
  return output;
}

/**
 * Load search results for the provided query.
 * @param {string} query - Search text.
 * @returns {Promise<void>}
 */
async function loadSearchHistory(query) {
  const normalized = typeof query === 'string' ? query.trim() : '';
  if (!normalized) {
    await loadDefaultHistory();
    return;
  }

  try {
    const response = await window.electronAPI.searchInteractions({
      query: normalized,
      limit: DEFAULT_SEARCH_LIMIT,
      offset: 0
    });
    interactions = Array.isArray(response?.interactions) ? response.interactions : [];
    searchMatchMap = toSearchMatchMap(response?.matches || []);
  } catch (error) {
    console.warn('[History] Failed to search history:', error?.message || error);
    interactions = [];
    searchMatchMap = new Map();
  }

  const conversations = buildConversations(interactions, new Map(
    [...searchMatchMap.entries()].map(([conversationId, match]) => [conversationId, Number(match?.score)])
  ));
  selectedConversationId = conversations[0]?.id || null;
  renderList();
}

/**
 * Execute history search with current query state.
 * @returns {Promise<void>}
 */
async function refreshHistoryByCurrentQuery() {
  if (activeSearchQuery.trim()) {
    await loadSearchHistory(activeSearchQuery);
    return;
  }
  await loadDefaultHistory();
}

/**
 * Schedule search execution from user input.
 * @param {string} nextValue - Raw input value.
 * @returns {void}
 */
function scheduleSearch(nextValue) {
  activeSearchQuery = typeof nextValue === 'string' ? nextValue : '';
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }

  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null;
    void refreshHistoryByCurrentQuery();
  }, SEARCH_DEBOUNCE_MS);
}

/**
 * Attach history search input listener.
 * @returns {void}
 */
function initSearchInput() {
  const dom = getDomElements();
  if (!dom.historySearchInput) return;
  dom.historySearchInput.addEventListener('input', (event) => {
    scheduleSearch(event.target?.value || '');
  });
}

/**
 * Handle newly created interactions from main process.
 * @param {object} interaction - New interaction row.
 * @returns {void}
 */
function handleInteractionCreated(interaction) {
  if (activeSearchQuery.trim()) {
    void refreshHistoryByCurrentQuery();
    return;
  }

  upsertInteraction(interaction);
  if (!selectedConversationId) {
    selectedConversationId = getConversationId(interaction);
  }
  renderList();
}

/**
 * Handle updated interactions from main process.
 * @param {object} interaction - Updated interaction row.
 * @returns {void}
 */
function handleInteractionUpdated(interaction) {
  if (activeSearchQuery.trim()) {
    void refreshHistoryByCurrentQuery();
    return;
  }

  upsertInteraction(interaction);
  renderList();
}

/**
 * Initialize history module and wire events.
 * @returns {Promise<void>}
 */
export async function initHistory() {
  const dom = getDomElements();
  if (!dom.historyList || !dom.historyDetail) return;

  initSearchInput();
  await loadDefaultHistory();

  window.electronAPI.onInteractionCreated((interaction) => {
    handleInteractionCreated(interaction);
  });

  window.electronAPI.onInteractionUpdated((interaction) => {
    handleInteractionUpdated(interaction);
  });

  window.addEventListener('history-bulk-deleted', () => {
    void refreshHistoryByCurrentQuery();
  });

  window.addEventListener('history-imported', () => {
    void refreshHistoryByCurrentQuery();
  });
}
