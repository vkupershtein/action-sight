import { getDomElements } from './dom.js';

let interactions = [];
let selectedId = null;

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

function getTitle(interaction) {
  return interaction?.template_name || 'Untitled template';
}

function getSnippet(text) {
  if (!text) return '';
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= 120) return trimmed;
  return trimmed.slice(0, 120) + '...';
}

function renderDetail(interaction) {
  const dom = getDomElements();
  if (!dom.historyDetail) return;

  if (!interaction) {
    dom.historyDetail.innerHTML = '<div class="history-empty">Select a run to see details.</div>';
    return;
  }

  const status = interaction.status || 'unknown';
  const statusLabel = escapeHtml(status);

  dom.historyDetail.innerHTML = `
    <div class="history-detail-header">
      <div class="history-detail-title">${escapeHtml(getTitle(interaction))}</div>
      <div class="history-detail-meta">
        <span>${escapeHtml(interaction.model)}</span>
        <span class="history-dot">&middot;</span>
        <span>${formatTimestamp(interaction.created_at)}</span>
        <span class="history-dot">&middot;</span>
        <span class="history-status status-${status}">${statusLabel}</span>
      </div>
    </div>
    <div class="history-detail-section">
      <h4>Prompt</h4>
      <pre>${escapeHtml(interaction.prompt_text || '')}</pre>
    </div>
    <div class="history-detail-section">
      <h4>Response</h4>
      <pre>${escapeHtml(interaction.response_text || '')}</pre>
    </div>
    ${interaction.error ? `<div class="history-detail-section">
      <h4>Error</h4>
      <pre class="history-error">${escapeHtml(interaction.error)}</pre>
    </div>` : ''}
  `;
}

function renderList() {
  const dom = getDomElements();
  if (!dom.historyList) return;

  if (!interactions.length) {
    dom.historyList.innerHTML = '<div class="history-empty">No runs yet. Trigger a template to start.</div>';
    renderDetail(null);
    return;
  }

  dom.historyList.innerHTML = '';

  interactions.forEach((interaction) => {
    const item = document.createElement('button');
    item.className = 'history-item';
    if (interaction.id === selectedId) {
      item.classList.add('selected');
    }

    const status = interaction.status || 'unknown';
    const statusLabel = escapeHtml(status);

    item.innerHTML = `
      <div class="history-item-header">
        <span class="history-item-title">${escapeHtml(getTitle(interaction))}</span>
        <div class="history-item-actions">
          <span class="history-item-status status-${status}">${statusLabel}</span>
          <button class="history-delete" title="Delete">×</button>
        </div>
      </div>
      <div class="history-item-meta">
        <span>${escapeHtml(interaction.model)}</span>
        <span class="history-dot">&middot;</span>
        <span>${formatTimestamp(interaction.created_at)}</span>
      </div>
      <div class="history-item-snippet">${escapeHtml(getSnippet(interaction.response_text || interaction.prompt_text))}</div>
    `;

    item.addEventListener('click', () => {
      selectedId = interaction.id;
      renderList();
      renderDetail(interaction);
    });

    const deleteBtn = item.querySelector('.history-delete');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          const res = await window.electronAPI.deleteInteraction(interaction.id);
          if (!res?.success) {
            console.warn('[History] Failed to delete interaction:', res?.error || 'unknown error');
            return;
          }

          interactions = interactions.filter((item) => item.id !== interaction.id);
          if (selectedId === interaction.id) {
            selectedId = interactions[0]?.id || null;
          }
          renderList();
          renderDetail(interactions.find((item) => item.id === selectedId) || null);
        } catch (err) {
          console.warn('[History] Delete failed:', err?.message || err);
        }
      });
    }

    dom.historyList.appendChild(item);
  });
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
    interactions = await window.electronAPI.getInteractions(60);
  } catch (err) {
    console.warn('[History] Failed to load history:', err?.message || err);
    interactions = [];
  }

  selectedId = interactions[0]?.id || null;
  renderList();
  renderDetail(interactions.find((item) => item.id === selectedId) || null);

  window.electronAPI.onInteractionCreated((interaction) => {
    upsertInteraction(interaction);
    if (!selectedId) {
      selectedId = interaction.id;
    }
    renderList();
    if (interaction.id === selectedId) {
      renderDetail(interaction);
    }
  });

  window.electronAPI.onInteractionUpdated((interaction) => {
    upsertInteraction(interaction);
    renderList();
    if (interaction.id === selectedId) {
      renderDetail(interaction);
    }
  });
}
