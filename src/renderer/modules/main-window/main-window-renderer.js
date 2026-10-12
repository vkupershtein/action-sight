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
   * Render context panel and menubar active chat header details.
   * @param {{name: string, prompt: string, tags: Array<{label: string, active: boolean}>, shortcutLabel?: string}} viewModel
   * @returns {void}
   */
  renderContextPanel(viewModel) {
    const nameEl = this.documentRef.getElementById('contextToolName');
    const promptEl = this.documentRef.getElementById('contextPromptPreview');
    const tagsEl = this.documentRef.getElementById('contextMetaTags');
    const chipsEl = this.documentRef.getElementById('contextCollapsedChips');
    const activeTitleEl = this.documentRef.getElementById('activeChatTitle');
    const activeHotkeyEl = this.documentRef.getElementById('activeChatHotkey');
    const activeDividerEl = this.documentRef.getElementById('activeChatHotkeyDivider');

    const name = String(viewModel?.name || 'Chat');
    const prompt = String(viewModel?.prompt || '');
    const tags = Array.isArray(viewModel?.tags) ? viewModel.tags : [];
    const shortcutLabel = String(viewModel?.shortcutLabel || '').trim();

    if (nameEl) nameEl.textContent = name;
    if (promptEl) promptEl.textContent = prompt;
    const renderTag = (tag) => `<span class="template-tag${tag.active ? ' is-active' : ''}">${String(tag.label || '')}</span>`;
    if (tagsEl) tagsEl.innerHTML = tags.map(renderTag).join('');
    if (chipsEl) chipsEl.innerHTML = tags.map(renderTag).join('');

    if (activeTitleEl) {
      activeTitleEl.textContent = name;
    }
    if (activeHotkeyEl && activeDividerEl) {
      if (shortcutLabel) {
        activeHotkeyEl.textContent = shortcutLabel;
        activeHotkeyEl.classList.remove('hidden');
        activeHotkeyEl.hidden = false;
        activeDividerEl.classList.remove('hidden');
        activeDividerEl.hidden = false;
      } else {
        activeHotkeyEl.textContent = '';
        activeHotkeyEl.classList.add('hidden');
        activeHotkeyEl.hidden = true;
        activeDividerEl.classList.add('hidden');
        activeDividerEl.hidden = true;
      }
    }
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
    } else {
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

        const editBtn = this.documentRef.createElement('button');
        editBtn.className = 'tool-item-icon-btn tool-edit-btn';
        editBtn.type = 'button';
        editBtn.title = 'Edit action';
        editBtn.setAttribute('aria-label', 'Edit action');
        editBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
        editBtn.dataset.toolEditId = String(toolId);

        const newChatBtn = this.documentRef.createElement('button');
        newChatBtn.className = 'tool-item-icon-btn tool-new-chat-btn';
        newChatBtn.type = 'button';
        newChatBtn.title = 'New chat with action';
        newChatBtn.setAttribute('aria-label', 'New chat with action');
        newChatBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="12" y1="8" x2="12" y2="14"/><line x1="9" y1="11" x2="15" y2="11"/></svg>';
        newChatBtn.dataset.toolNewChatId = String(toolId);

        const pinBtn = this.documentRef.createElement('button');
        pinBtn.className = `tool-item-icon-btn tool-pin-btn ${isPinned ? 'is-pinned' : ''}`.trim();
        pinBtn.type = 'button';
        pinBtn.title = isPinned ? 'Unpin default' : 'Pin as default';
        pinBtn.setAttribute('aria-label', isPinned ? 'Unpin default' : 'Pin as default');
        pinBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="${isPinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
        pinBtn.dataset.toolPinId = String(toolId);

        const deleteBtn = this.documentRef.createElement('button');
        deleteBtn.className = 'tool-delete-btn';
        deleteBtn.type = 'button';
        deleteBtn.title = 'Delete action';
        deleteBtn.setAttribute('aria-label', 'Delete action');
        deleteBtn.innerHTML = '<svg width="6" height="6" viewBox="0 0 6 6" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5.0176 0.16856C5.24234 -0.0561765 5.60671 -0.0561758 5.83145 0.16856C6.05618 0.393297 6.05618 0.757668 5.83145 0.982404L0.982408 5.83145C0.757671 6.05618 0.393301 6.05618 0.168565 5.83145C-0.0561719 5.60671 -0.0561719 5.24234 0.168565 5.0176L5.0176 0.16856Z" fill="currentColor"/><path d="M5.83144 5.0176C6.05617 5.24233 6.05617 5.6067 5.83144 5.83144C5.6067 6.05618 5.24233 6.05618 5.01759 5.83144L0.168552 0.982397C-0.0561841 0.75766 -0.0561842 0.39329 0.168552 0.168553C0.393289 -0.0561842 0.757662 -0.0561842 0.982399 0.168553L5.83144 5.0176Z" fill="currentColor"/></svg>';
        deleteBtn.dataset.toolDeleteId = String(toolId);

        actionsEl.appendChild(editBtn);
        actionsEl.appendChild(newChatBtn);
        actionsEl.appendChild(pinBtn);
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
        if (!itemModel?.isChat) {
          item.appendChild(deleteBtn);
        }
        listEl.appendChild(item);
      });
    }

    const paginationRow = this.documentRef.getElementById('toolsPaginationRow');
    const moreBtn = this.documentRef.getElementById('toolsMoreBtn');
    const lessBtn = this.documentRef.getElementById('toolsLessBtn');
    const divider = this.documentRef.getElementById('toolsPaginationDivider');
    if (paginationRow) {
      const totalCount = Number(viewModel?.totalCount || 0);
      const displayLimit = Number(viewModel?.displayLimit || 7);
      const initialLimit = 7;
      const canExpand = displayLimit < totalCount;
      const canCollapse = displayLimit > initialLimit;

      if (!canExpand && !canCollapse) {
        paginationRow.classList.add('hidden');
        paginationRow.hidden = true;
      } else {
        paginationRow.classList.remove('hidden');
        paginationRow.hidden = false;
        if (moreBtn) {
          moreBtn.classList.toggle('hidden', !canExpand);
          moreBtn.hidden = !canExpand;
        }
        if (lessBtn) {
          lessBtn.classList.toggle('hidden', !canCollapse);
          lessBtn.hidden = !canCollapse;
        }
        if (divider) {
          divider.classList.toggle('hidden', !canExpand || !canCollapse);
          divider.hidden = !canExpand || !canCollapse;
        }
      }
    }
  }

  /**
   * Render sidebar history list.
   * @param {{items: Array<object>, totalCount?: number, displayLimit?: number}} viewModel
   * @returns {void}
   */
  renderHistoryRail(viewModel) {
    const listEl = this.documentRef.getElementById('railHistoryList');
    if (!listEl) return;

    const items = Array.isArray(viewModel?.items) ? viewModel.items : [];
    if (!items.length) {
      listEl.innerHTML = '<div class="history-item-meta" style="padding:10px 12px;">No chats found.</div>';
    } else {
      listEl.innerHTML = '';
      items.forEach((itemModel) => {
        const item = this.documentRef.createElement('div');
        item.className = `history-item${itemModel?.isActive ? ' is-active' : ''}`;
        const conversationId = String(itemModel?.id || '');
        item.dataset.conversationId = conversationId;

        const topRow = this.documentRef.createElement('div');
        topRow.className = 'history-item-top';

        const titleEl = this.documentRef.createElement('div');
        titleEl.className = 'history-item-title';
        titleEl.textContent = String(itemModel?.title || 'Untitled Chat');
        topRow.appendChild(titleEl);

        const deleteBtn = this.documentRef.createElement('button');
        deleteBtn.className = 'history-item-dismiss history-delete-btn';
        deleteBtn.type = 'button';
        deleteBtn.title = 'Delete chat';
        deleteBtn.setAttribute('aria-label', 'Delete chat');
        deleteBtn.innerHTML = '<svg width="6" height="6" viewBox="0 0 6 6" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5.0176 0.16856C5.24234 -0.0561765 5.60671 -0.0561758 5.83145 0.16856C6.05618 0.393297 6.05618 0.757668 5.83145 0.982404L0.982408 5.83145C0.757671 6.05618 0.393301 6.05618 0.168565 5.83145C-0.0561719 5.60671 -0.0561719 5.24234 0.168565 5.0176L5.0176 0.16856Z" fill="currentColor"/><path d="M5.83144 5.0176C6.05617 5.24233 6.05617 5.6067 5.83144 5.83144C5.6067 6.05618 5.24233 6.05618 5.01759 5.83144L0.168552 0.982397C-0.0561841 0.75766 -0.0561842 0.39329 0.168552 0.168553C0.393289 -0.0561842 0.757662 -0.0561842 0.982399 0.168553L5.83144 5.0176Z" fill="currentColor"/></svg>';
        deleteBtn.dataset.conversationDeleteId = conversationId;
        deleteBtn.dataset.conversationTitle = String(itemModel?.title || 'Untitled Chat');

        const metaEl = this.documentRef.createElement('div');
        metaEl.className = 'history-item-meta';
        metaEl.textContent = String(itemModel?.meta || 'Unknown model');

        item.appendChild(topRow);
        item.appendChild(metaEl);
        item.appendChild(deleteBtn);
        listEl.appendChild(item);
      });
    }

    const paginationRow = this.documentRef.getElementById('chatsPaginationRow');
    const moreBtn = this.documentRef.getElementById('chatsMoreBtn');
    const lessBtn = this.documentRef.getElementById('chatsLessBtn');
    const divider = this.documentRef.getElementById('chatsPaginationDivider');
    if (paginationRow) {
      const totalCount = Number(viewModel?.totalCount || 0);
      const displayLimit = Number(viewModel?.displayLimit || 10);
      const initialLimit = 10;
      const canExpand = displayLimit < totalCount;
      const canCollapse = displayLimit > initialLimit;

      if (!canExpand && !canCollapse) {
        paginationRow.classList.add('hidden');
        paginationRow.hidden = true;
      } else {
        paginationRow.classList.remove('hidden');
        paginationRow.hidden = false;
        if (moreBtn) {
          moreBtn.classList.toggle('hidden', !canExpand);
          moreBtn.hidden = !canExpand;
        }
        if (lessBtn) {
          lessBtn.classList.toggle('hidden', !canCollapse);
          lessBtn.hidden = !canCollapse;
        }
        if (divider) {
          divider.classList.toggle('hidden', !canExpand || !canCollapse);
          divider.hidden = !canExpand || !canCollapse;
        }
      }
    }
  }

  /**
   * Toggle inline chat search bar visibility.
   * @param {boolean} visible
   * @returns {void}
   */
  setChatSearchInlineVisible(visible) {
    const wrap = this.documentRef.getElementById('chatSearchInlineWrap');
    const header = this.documentRef.getElementById('chatsHeaderWrap');
    const input = this.documentRef.getElementById('railHistorySearchInput');
    if (wrap) wrap.classList.toggle('hidden', !visible);
    if (header) header.style.display = visible ? 'none' : 'flex';
    if (visible && input instanceof HTMLInputElement) {
      input.focus();
    }
  }

  /**
   * Render web-search toggle active state.
   * @param {{enabled: boolean}} viewModel
   * @returns {void}
   */
  renderWebSearchToggle(viewModel) {
    const webAccessBtn = this.documentRef.getElementById('webAccessToggleBtn') || this.documentRef.getElementById('webSearchToggleBtn');
    if (!webAccessBtn) return;
    webAccessBtn.classList.toggle('is-active', Boolean(viewModel?.enabled));
  }

  /**
   * Render web-fetch toggle active state.
   * @param {{enabled: boolean}} viewModel
   * @returns {void}
   */
  renderWebFetchToggle(viewModel) {
    this.renderWebSearchToggle(viewModel);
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
