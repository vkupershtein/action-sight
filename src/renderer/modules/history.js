import { getDomElements } from './dom.js';

let interactions = [];
let selectedConversationId = null;

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value ?? '';
  return div.innerHTML;
}

function formatTimestamp(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function getConversationId(interaction) {
  if (typeof interaction?.conversation_id === 'string' && interaction.conversation_id.trim().length > 0) {
    return interaction.conversation_id;
  }

  return `legacy-${interaction?.id}`;
}

function getTurnIndex(interaction) {
  return Number.isInteger(interaction?.turn_index) && interaction.turn_index > 0
    ? interaction.turn_index
    : 1;
}

function getTitle(interaction) {
  return interaction?.template_name || 'Untitled template';
}

function getSnippet(text) {
  if (!text) return '';
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= 120) return trimmed;
  return trimmed.slice(0, 120) + '...';
}

function toSortableTime(value) {
  if (!value) return 0;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function buildConversations(rows) {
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
    const rightTime = toSortableTime(right.latestTurn?.created_at);
    const leftTime = toSortableTime(left.latestTurn?.created_at);
    if (rightTime !== leftTime) return rightTime - leftTime;
    return (right.latestTurn?.id || 0) - (left.latestTurn?.id || 0);
  });

  return conversations;
}

/**
 * Request conversation resume for a history item.
 * @param {string} conversationId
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
    const responseText = escapeHtml(turn.response_text || '');
    const errorMarkup = turn.error
      ? `<div class="history-message history-message-error"><pre class="history-message-body history-error">${escapeHtml(turn.error)}</pre></div>`
      : '';

    return `
      <div class="history-message history-message-user">
        <pre class="history-message-body">${promptText}</pre>
      </div>
      <div class="history-message history-message-ai">
        <pre class="history-message-body">${responseText}</pre>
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
}

function renderList() {
  const dom = getDomElements();
  if (!dom.historyList) return;
  const conversations = buildConversations(interactions);

  if (!conversations.length) {
    dom.historyList.innerHTML = '<div class="history-empty">No chats yet. Trigger a template to start.</div>';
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
      <div class="history-item-snippet">${escapeHtml(getSnippet(latest.response_text || latest.prompt_text))}</div>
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
          const res = await window.electronAPI.deleteInteractionConversation(conversation.id);
          if (!res?.success) {
            console.warn('[History] Failed to delete conversation:', res?.error || 'unknown error');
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

function upsertInteraction(updated) {
  if (!updated || !updated.id) return;
  const idx = interactions.findIndex((item) => item.id === updated.id);
  if (idx === -1) {
    interactions = [updated, ...interactions];
  } else {
    interactions[idx] = { ...interactions[idx], ...updated };
  }
}

export async function initHistory() {
  const dom = getDomElements();
  if (!dom.historyList || !dom.historyDetail) return;

  try {
    interactions = await window.electronAPI.getInteractions(200);
  } catch (err) {
    console.warn('[History] Failed to load history:', err?.message || err);
    interactions = [];
  }

  const conversations = buildConversations(interactions);
  selectedConversationId = conversations[0]?.id || null;
  renderList();

  window.electronAPI.onInteractionCreated((interaction) => {
    upsertInteraction(interaction);
    if (!selectedConversationId) {
      selectedConversationId = getConversationId(interaction);
    }
    renderList();
  });

  window.electronAPI.onInteractionUpdated((interaction) => {
    upsertInteraction(interaction);
    renderList();
  });
}
