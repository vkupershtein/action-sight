/**
 * Renders main-window UI surfaces from explicit view models.
 */
export class MainWindowRenderer {
  /**
   * Create one presenter/renderer instance.
   * @param {{documentRef?: Document, renderMarkdownToSafeHtml: Function}} deps
   */
  constructor(deps = {}) {
    this.documentRef = deps.documentRef || document;
    this.renderMarkdownToSafeHtml = deps.renderMarkdownToSafeHtml || ((value) => String(value || ''));
  }

  /**
   * Render context panel details.
   * @param {{name: string, prompt: string, tags: Array<{label: string, active: boolean}>}} viewModel
   * @returns {void}
   */
  renderContextPanel(viewModel) {
    const nameEl = this.documentRef.getElementById('contextToolName');
    const promptEl = this.documentRef.getElementById('contextPromptPreview');
    const tagsEl = this.documentRef.getElementById('contextMetaTags');
    const chipsEl = this.documentRef.getElementById('contextCollapsedChips');
    if (!nameEl || !promptEl || !tagsEl || !chipsEl) return;

    const name = String(viewModel?.name || 'Action');
    const prompt = String(viewModel?.prompt || '');
    const tags = Array.isArray(viewModel?.tags) ? viewModel.tags : [];

    nameEl.textContent = name;
    promptEl.textContent = prompt;
    const renderTag = (tag) => `<span class="template-tag${tag.active ? ' is-active' : ''}">${String(tag.label || '')}</span>`;
    tagsEl.innerHTML = tags.map(renderTag).join('');
    chipsEl.innerHTML = tags.map(renderTag).join('');
  }

  /**
   * Render toolbar new-chat button enabled state.
   * @param {{enabled: boolean}} viewModel
   * @returns {void}
   */
  renderToolbarNewChatButton(viewModel) {
    const button = this.documentRef.getElementById('newChatToolbarBtn');
    if (!button) return;
    button.disabled = !viewModel?.enabled;
  }

  /**
   * Render attachment chips.
   * @param {{attachments: Array<{type: string, name: string}>}} viewModel
   * @returns {void}
   */
  renderAttachmentList(viewModel) {
    const listEl = this.documentRef.getElementById('detailAttachmentList');
    if (!listEl) return;

    const attachments = Array.isArray(viewModel?.attachments) ? viewModel.attachments : [];
    listEl.innerHTML = '';

    attachments.forEach((attachment, index) => {
      const chip = this.documentRef.createElement('div');
      chip.className = 'attachment-chip';

      const label = this.documentRef.createElement('span');
      const type = String(attachment?.type || '').toUpperCase();
      const name = String(attachment?.name || 'attachment');
      label.textContent = `${type}: ${name}`;

      const removeBtn = this.documentRef.createElement('button');
      removeBtn.type = 'button';
      removeBtn.setAttribute('aria-label', 'Remove attachment');
      removeBtn.textContent = '\u00D7';
      removeBtn.dataset.attachmentIndex = String(index);

      chip.appendChild(label);
      chip.appendChild(removeBtn);
      listEl.appendChild(chip);
    });
  }

  /**
   * Render attach-options popover visibility state.
   * @param {{visible: boolean}} viewModel
   * @returns {void}
   */
  renderAttachOptionsPopover(viewModel) {
    const popoverEl = this.documentRef.getElementById('attachOptionsPopover');
    if (!popoverEl) return;

    const visible = Boolean(viewModel?.visible);
    popoverEl.hidden = !visible;
    popoverEl.classList.toggle('is-visible', visible);
  }

  /**
   * Render review replace action button state.
   * @param {{show: boolean, disabled: boolean}} viewModel
   * @returns {void}
   */
  renderReviewReplaceBar(viewModel) {
    const button = this.documentRef.getElementById('reviewReplaceBtn');
    if (!button) return;

    const show = Boolean(viewModel?.show);
    button.hidden = !show;
    if (!show) return;

    button.disabled = Boolean(viewModel?.disabled);
  }

  /**
   * Render composer send/stop button state.
   * @param {{streaming: boolean}} viewModel
   * @returns {void}
   */
  renderComposerSendButton(viewModel) {
    const sendBtn = this.documentRef.getElementById('detailSendBtn');
    if (!sendBtn) return;

    const streaming = Boolean(viewModel?.streaming);
    sendBtn.classList.toggle('is-stop', streaming);
    sendBtn.innerHTML = streaming ? '&#9632;' : '&#8593;';
    sendBtn.setAttribute('aria-label', streaming ? 'Stop streaming' : 'Send');
    sendBtn.title = streaming ? 'Stop streaming' : 'Send';
  }

  /**
   * Render sidebar tool list.
   * @param {{items: Array<object>}} viewModel
   * @returns {void}
   */
  renderToolsList(viewModel) {
    const listEl = this.documentRef.getElementById('toolsList');
    if (!listEl) return;

    const items = Array.isArray(viewModel?.items) ? viewModel.items : [];
    if (!items.length) {
      listEl.innerHTML = '<div class="history-item-meta" style="padding:10px 12px;">No actions yet.</div>';
      return;
    }

    listEl.innerHTML = '';
    items.forEach((itemModel) => {
      const item = this.documentRef.createElement('div');
      const isActive = Boolean(itemModel?.isActive);
      const isPinned = Boolean(itemModel?.isPinned);
      const toolId = Number(itemModel?.id || 0);
      item.className = `tool-item${isActive ? ' is-active' : ''}${isPinned ? ' is-pinned' : ''}`;
      item.dataset.toolId = String(toolId);

      const left = this.documentRef.createElement('div');
      left.className = 'tool-item-left';
      const nameEl = this.documentRef.createElement('div');
      nameEl.className = 'tool-item-name';
      nameEl.textContent = String(itemModel?.name || '');
      left.appendChild(nameEl);

      const right = this.documentRef.createElement('div');
      right.className = 'tool-item-right';

      const actionsEl = this.documentRef.createElement('span');
      actionsEl.className = 'tool-item-actions';

      const pinBtn = this.documentRef.createElement('button');
      pinBtn.className = `tool-item-icon-btn tool-pin-btn ${isPinned ? 'is-pinned' : ''}`.trim();
      pinBtn.type = 'button';
      pinBtn.title = isPinned ? 'Unpin default' : 'Pin as default';
      pinBtn.setAttribute('aria-label', isPinned ? 'Unpin default' : 'Pin as default');
      pinBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 22 12 18.27 5.82 22 7 14.14l-5-4.87 6.91-1.01z"/></svg>';
      pinBtn.dataset.toolPinId = String(toolId);

      const editBtn = this.documentRef.createElement('button');
      editBtn.className = 'tool-item-icon-btn tool-edit-btn';
      editBtn.type = 'button';
      editBtn.title = 'Edit action';
      editBtn.setAttribute('aria-label', 'Edit action');
      editBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
      editBtn.dataset.toolEditId = String(toolId);

      const deleteBtn = this.documentRef.createElement('button');
      deleteBtn.className = 'tool-item-icon-btn tool-delete-btn';
      deleteBtn.type = 'button';
      deleteBtn.title = 'Delete action';
      deleteBtn.setAttribute('aria-label', 'Delete action');
      deleteBtn.innerHTML = '&#10005;';
      deleteBtn.dataset.toolDeleteId = String(toolId);

      actionsEl.appendChild(pinBtn);
      actionsEl.appendChild(editBtn);
      if (!itemModel?.isChat) {
        actionsEl.appendChild(deleteBtn);
      }
      right.appendChild(actionsEl);

      const shortcutLabel = String(itemModel?.shortcutLabel || '').trim();
      if (shortcutLabel) {
        const shortcutEl = this.documentRef.createElement('span');
        shortcutEl.className = 'tool-item-shortcut';
        shortcutEl.textContent = shortcutLabel;
        right.appendChild(shortcutEl);
      }

      item.appendChild(left);
      item.appendChild(right);
      listEl.appendChild(item);
    });
  }

  /**
   * Render sidebar history list.
   * @param {{items: Array<object>}} viewModel
   * @returns {void}
   */
  renderHistoryRail(viewModel) {
    const listEl = this.documentRef.getElementById('railHistoryList');
    if (!listEl) return;

    const items = Array.isArray(viewModel?.items) ? viewModel.items : [];
    if (!items.length) {
      listEl.innerHTML = '<div class="history-item-meta" style="padding:10px 12px;">No chats found.</div>';
      return;
    }

    listEl.innerHTML = '';
    items.forEach((itemModel) => {
      const item = this.documentRef.createElement('div');
      item.className = `history-item${itemModel?.isActive ? ' is-active' : ''}`;
      const conversationId = String(itemModel?.id || '');
      item.dataset.conversationId = conversationId;

      const infoEl = this.documentRef.createElement('div');
      infoEl.className = 'history-item-info';

      const titleEl = this.documentRef.createElement('div');
      titleEl.className = 'history-item-title';
      titleEl.textContent = String(itemModel?.title || 'Untitled Chat');
      infoEl.appendChild(titleEl);

      const metaEl = this.documentRef.createElement('div');
      metaEl.className = 'history-item-meta';
      metaEl.textContent = String(itemModel?.meta || 'Unknown model');
      infoEl.appendChild(metaEl);

      const deleteBtn = this.documentRef.createElement('button');
      deleteBtn.className = 'history-item-dismiss history-delete-btn';
      deleteBtn.type = 'button';
      deleteBtn.title = 'Delete chat';
      deleteBtn.setAttribute('aria-label', 'Delete chat');
      deleteBtn.innerHTML = '&#10005;';
      deleteBtn.dataset.conversationDeleteId = conversationId;
      deleteBtn.dataset.conversationTitle = String(itemModel?.title || 'Untitled Chat');

      item.appendChild(infoEl);
      item.appendChild(deleteBtn);
      listEl.appendChild(item);
    });
  }

  /**
   * Render web-search toggle active state.
   * @param {{enabled: boolean}} viewModel
   * @returns {void}
   */
  renderWebSearchToggle(viewModel) {
    const webBtn = this.documentRef.getElementById('webSearchToggleBtn');
    if (!webBtn) return;
    webBtn.classList.toggle('is-active', Boolean(viewModel?.enabled));
  }

  /**
   * Render web-fetch toggle active state.
   * @param {{enabled: boolean}} viewModel
   * @returns {void}
   */
  renderWebFetchToggle(viewModel) {
    const fetchBtn = this.documentRef.getElementById('webFetchToggleBtn');
    if (!fetchBtn) return;
    fetchBtn.classList.toggle('is-active', Boolean(viewModel?.enabled));
  }

  /**
   * Render voice input button state.
   * @param {{recording: boolean}} viewModel
   * @returns {void}
   */
  renderMicButton(viewModel) {
    const micBtn = this.documentRef.getElementById('detailMicBtn');
    if (!micBtn) return;

    const recording = Boolean(viewModel?.recording);
    micBtn.classList.toggle('is-recording', recording);
    micBtn.title = recording ? 'Stop recording voice' : 'Record voice';
    micBtn.innerHTML = recording ? '&#128308;' : '&#127897;';
  }

  /**
   * Render footer status counters.
   * @param {{toolsCount: number, chatsCount: number}} viewModel
   * @returns {void}
   */
  renderStatusBar(viewModel) {
    const toolsEl = this.documentRef.getElementById('statusbarToolsCount');
    const chatsEl = this.documentRef.getElementById('statusbarChatsCount');
    if (toolsEl) toolsEl.textContent = String(Number(viewModel?.toolsCount || 0));
    if (chatsEl) chatsEl.textContent = String(Number(viewModel?.chatsCount || 0));
  }

  /**
   * Render transcript messages and empty-state visibility.
   * @param {{messages: Array<object>, activeMessageEditId: string, hasMessages: boolean, formatTimeLabel: Function}} viewModel
   * @returns {void}
   */
  renderChatView(viewModel) {
    const emptyEl = this.documentRef.getElementById('emptyState');
    const messagesEl = this.documentRef.getElementById('chatMessages');
    if (!emptyEl || !messagesEl) return;

    const messages = Array.isArray(viewModel?.messages) ? viewModel.messages : [];
    const hasMessages = Boolean(viewModel?.hasMessages);
    const activeMessageEditId = String(viewModel?.activeMessageEditId || '');
    const formatTimeLabel = typeof viewModel?.formatTimeLabel === 'function'
      ? viewModel.formatTimeLabel
      : (() => '');

    emptyEl.hidden = hasMessages;
    messagesEl.hidden = !hasMessages;

    if (!hasMessages) {
      messagesEl.innerHTML = '';
      return;
    }

    messagesEl.innerHTML = '';
    messages.forEach((message, index) => {
      if (index > 0) {
        const previous = messages[index - 1];
        if (previous?.role === 'assistant' && message?.role === 'user') {
          const separator = this.documentRef.createElement('div');
          separator.className = 'chat-turn-separator';
          messagesEl.appendChild(separator);
        }
      }

      const isStatusMessage = message?.role === 'status';
      const isEditing = !isStatusMessage && activeMessageEditId === String(message?.id || '');
      const wrapper = this.documentRef.createElement('div');
      wrapper.className = `chat-msg ${isStatusMessage ? 'status' : (message?.role === 'assistant' ? 'assistant' : 'user')}`;

      const body = this.documentRef.createElement('div');
      body.className = 'chat-msg-body';
      if (isStatusMessage) {
        const content = this.documentRef.createElement('div');
        content.className = 'chat-msg-content chat-msg-status';
        content.textContent = String(message?.content || '');
        body.appendChild(content);
      } else if (isEditing) {
        const editor = this.documentRef.createElement('textarea');
        editor.className = 'chat-msg-editor';
        editor.value = String(message?.content || '');
        editor.rows = 3;
        editor.dataset.messageId = String(message?.id || '');
        body.appendChild(editor);
      } else {
        const content = this.documentRef.createElement('div');
        content.className = 'chat-msg-content';
        content.innerHTML = this.renderMarkdownToSafeHtml(String(message?.content || ''));
        body.appendChild(content);
      }

      wrapper.appendChild(body);
      if (!isStatusMessage) {
        const toolbar = this.documentRef.createElement('div');
        toolbar.className = 'chat-msg-toolbar';
        const messageId = String(message?.id || '');
        const toggleLabel = isEditing ? 'Read mode' : 'Edit mode';
        toolbar.innerHTML = `
          <button class="msg-toolbar-btn msg-edit-btn" type="button" data-message-id="${messageId}" title="${toggleLabel}" aria-label="${toggleLabel}">${isEditing ? '&#10003;' : '&#9998;'}</button>
          <button class="msg-toolbar-btn msg-copy-btn" type="button" data-message-id="${messageId}" title="Copy message" aria-label="Copy message">&#128203;</button>
          <span class="msg-toolbar-time">${formatTimeLabel(String(message?.timestampIso || ''))}</span>
        `;
        wrapper.appendChild(toolbar);
      }
      messagesEl.appendChild(wrapper);
    });
  }

  /**
   * Render main-header theme toggle button state.
   * @param {{isDark: boolean}} viewModel
   * @returns {void}
   */
  renderThemeToggle(viewModel) {
    const themeToggleBtn = this.documentRef.getElementById('themeToggleBtn');
    if (!themeToggleBtn) return;

    const isDark = Boolean(viewModel?.isDark);
    const nextThemeLabel = isDark ? 'light' : 'dark';
    themeToggleBtn.innerHTML = '&#9680;';
    themeToggleBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    themeToggleBtn.title = `Switch to ${nextThemeLabel} mode`;
    themeToggleBtn.setAttribute('aria-label', `Switch to ${nextThemeLabel} mode`);
  }
}
