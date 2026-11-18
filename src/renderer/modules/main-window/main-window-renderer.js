import { populateDropdown, getModelOptionsWithCurrent } from '../models.js';
import { renderThemeIcon } from '../theme-assets.js';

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
        editBtn.innerHTML = renderThemeIcon('ic_list-hover_edit');
        editBtn.dataset.toolEditId = String(toolId);

        const newChatBtn = this.documentRef.createElement('button');
        newChatBtn.className = 'tool-item-icon-btn tool-new-chat-btn';
        newChatBtn.type = 'button';
        newChatBtn.title = 'New chat with action';
        newChatBtn.setAttribute('aria-label', 'New chat with action');
        newChatBtn.innerHTML = renderThemeIcon('ic_list-hover_new_chat');
        newChatBtn.dataset.toolNewChatId = String(toolId);

        const pinBtn = this.documentRef.createElement('button');
        pinBtn.className = `tool-item-icon-btn tool-pin-btn ${isPinned ? 'is-pinned' : ''}`.trim();
        pinBtn.type = 'button';
        pinBtn.title = isPinned ? 'Unpin default' : 'Pin as default';
        pinBtn.setAttribute('aria-label', isPinned ? 'Unpin default' : 'Pin as default');
        pinBtn.innerHTML = isPinned
          ? renderThemeIcon('ic_list-hover_star-act')
          : renderThemeIcon('ic_list-hoiver_star-inact', 'ic_list-hover_star-inact');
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
   * @param {{recording?: boolean, processing?: boolean}} viewModel
   * @returns {void}
   */
  renderMicButton(viewModel) {
    const micBtn = this.documentRef.getElementById('detailMicBtn');
    if (!micBtn) return;

    const recording = Boolean(viewModel?.recording);
    const processing = Boolean(viewModel?.processing);

    micBtn.classList.toggle('is-recording', recording);
    micBtn.classList.toggle('is-processing', processing);
    micBtn.disabled = processing;

    if (processing) {
      micBtn.title = 'Transcribing audio...';
      micBtn.innerHTML = `
        <svg class="icon-thinking-spin" width="20" height="20" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M22.8644 10.1835C23.3547 9.85904 24.0153 9.99356 24.3398 10.4839C25.4184 12.1143 25.9959 14.025 26 15.9799C26.004 17.9349 25.4345 19.8491 24.3625 21.484C23.2905 23.1188 21.7627 24.4036 19.9683 25.1793C18.1738 25.955 16.1913 26.1875 14.266 25.8484C13.687 25.7464 13.3 25.1945 13.4018 24.6156C13.5038 24.0367 14.0557 23.6497 14.6346 23.7514C16.15 24.0183 17.7113 23.8354 19.1237 23.2248C20.5361 22.6142 21.7388 21.603 22.5825 20.3163C23.4262 19.0296 23.8741 17.5236 23.871 15.985C23.8678 14.4463 23.4129 12.9422 22.5639 11.6589C22.2396 11.1686 22.3743 10.508 22.8644 10.1835ZM12.0358 6.81862C13.8309 6.04365 15.8138 5.81244 17.7392 6.15266C18.3182 6.25499 18.7047 6.80746 18.6023 7.38648C18.4998 7.96521 17.9474 8.3509 17.3685 8.24861C15.8531 7.98088 14.2922 8.16413 12.8794 8.77414C11.4665 9.38421 10.2638 10.395 9.41955 11.6816C8.57532 12.9682 8.12623 14.474 8.12897 16.0129C8.13179 17.5518 8.5861 19.0565 9.43504 20.34C9.75936 20.8304 9.6248 21.491 9.13459 21.8155C8.64419 22.1398 7.98358 22.0054 7.65919 21.515C6.58044 19.8841 6.00361 17.9724 6.00002 16.017C5.99647 14.0617 6.56583 12.1477 7.63855 10.5128C8.71129 8.87805 10.2407 7.59371 12.0358 6.81862Z" fill="currentColor"/>
          <path d="M24.8878 9.72164C24.8878 10.8524 23.9711 11.7691 22.8404 11.7691C21.7096 11.7691 20.793 10.8524 20.793 9.72164C20.793 8.59088 21.7096 7.67422 22.8404 7.67422C23.9711 7.67422 24.8878 8.59088 24.8878 9.72164Z" fill="currentColor"/>
          <path d="M11.152 21.7919C11.152 22.9226 10.2354 23.8393 9.10464 23.8393C7.9739 23.8393 7.05725 22.9226 7.05725 21.7919C7.05725 20.6611 7.9739 19.7444 9.10464 19.7444C10.2354 19.7444 11.152 20.6611 11.152 21.7919Z" fill="currentColor"/>
          <path d="M15.9995 19.3333C17.8406 19.3333 19.3333 17.8406 19.3333 15.9995C19.3333 14.1586 17.8406 12.6667 15.9995 12.6667C14.1586 12.6668 12.6667 14.1587 12.6667 15.9995C12.6667 17.8405 14.1586 19.3332 15.9995 19.3333Z" fill="var(--accent)"/>
        </svg>
      `;
    } else {
      micBtn.title = recording ? 'Stop recording voice' : 'Record voice';
      micBtn.innerHTML = `
        <svg width="18" height="21" viewBox="0 0 18 21" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M13.8214 10.0756C13.8214 12.6049 11.6628 14.6554 9 14.6554C6.3372 14.6554 4.17857 12.6049 4.17857 10.0756V4.5798C4.17857 2.05045 6.3372 0 9 0C11.6628 0 13.8214 2.05045 13.8214 4.5798V10.0756Z" fill="currentColor"/>
          <path d="M10.7986 16.1608H7.20137C4.39705 16.1608 2.12619 14.0175 2.12619 11.3769V6.82818C2.12618 6.28988 1.67816 5.85272 1.11764 5.82593L1.0631 5.82443C0.477396 5.82445 8.74463e-06 6.27254 0 6.82818V11.3769C0 15.1288 3.2256 18.168 7.20137 18.168H7.9369V19.9981L7.93815 20.0465V20.048C7.96585 20.5623 8.40302 20.9729 8.94546 20.9988H8.94702L8.99844 21H9C9.56745 21 10.0332 20.5795 10.0618 20.048V20.0465L10.0631 19.9981V18.168H10.7986C14.7744 18.168 18 15.1288 18 11.3769V6.82818C18 6.27254 17.5226 5.82445 16.9369 5.82443C16.3512 5.82443 15.8738 6.27253 15.8738 6.82818V11.3769L15.8719 11.5005C15.8025 14.0841 13.5591 16.1608 10.7986 16.1608Z" fill="currentColor"/>
        </svg>
      `;
    }
  }

  /**
   * Render reasoning effort popover and pill button.
   * @param {{effort: string|null, modelName?: string, rawModelId?: string, visible?: boolean}} viewModel
   * @returns {void}
   */
  renderReasoningEffort(viewModel) {
    const pillBtn = this.documentRef.getElementById('reasoningEffortPillBtn');
    const pillLabel = this.documentRef.getElementById('reasoningPillLabel');
    const popover = this.documentRef.getElementById('reasoningEffortPopover');
    const titleEl = this.documentRef.getElementById('reasoningTitle');
    const subtitleEl = this.documentRef.getElementById('reasoningSubtitle');
    const modelTextEl = this.documentRef.getElementById('reasoningModelText');
    const effortDescEl = this.documentRef.getElementById('reasoningEffortDesc');
    const fillEl = this.documentRef.getElementById('reasoningFill');
    const thumbEl = this.documentRef.getElementById('reasoningThumb');
    const modelDropdownEl = this.documentRef.getElementById('reasoningModelDropdown');

    const rawEffort = String(viewModel?.effort || '').toLowerCase().trim();
    let levelIndex = 0;
    let label = 'Default';
    let title = 'Default';
    let subtitle = "Default reasoning effort";

    if (rawEffort === 'low') {
      levelIndex = 1;
      label = 'Low';
      title = 'Low';
      subtitle = 'Fast response, basic reasoning';
    } else if (rawEffort === 'medium') {
      levelIndex = 2;
      label = 'Medium';
      title = 'Medium';
      subtitle = 'Balanced speed and depth';
    } else if (rawEffort === 'high') {
      levelIndex = 3;
      label = 'High';
      title = 'High';
      subtitle = 'Max depth and insight';
    }

    if (pillLabel) {
      pillLabel.textContent = label;
      pillLabel.classList.toggle('is-active', levelIndex > 0);
    }
    if (pillBtn) {
      pillBtn.title = `Reasoning Effort: ${title}`;
      pillBtn.setAttribute('aria-expanded', String(viewModel?.visible ?? !popover?.classList.contains('hidden')));
    }

    if (titleEl) titleEl.textContent = title;

    if (modelTextEl) {
      modelTextEl.textContent = viewModel?.modelName || 'Select Model';
    }
    if (effortDescEl) {
      effortDescEl.textContent = subtitle;
    } else if (subtitleEl) {
      subtitleEl.textContent = viewModel?.modelName ? `${viewModel.modelName} • ${subtitle}` : subtitle;
    }

    if (modelDropdownEl && typeof viewModel?.rawModelId === 'string') {
      const options = getModelOptionsWithCurrent(viewModel.rawModelId);
      populateDropdown(modelDropdownEl, options, viewModel.rawModelId);
    }

    const fillWidths = ['0%', '33.3%', '66.6%', '100%'];
    const thumbLefts = ['0px', 'calc(33.333% - 10.667px)', 'calc(66.667% - 21.333px)', 'calc(100% - 32px)'];
    const track = this.documentRef.getElementById('reasoningTrack');
    track?.setAttribute('aria-valuenow', String(levelIndex));
    track?.setAttribute('aria-valuetext', label);
    if (track) track.title = subtitle;
    if (popover) popover.setAttribute('aria-label', `${title}: ${subtitle}`);

    if (fillEl) fillEl.style.width = fillWidths[levelIndex];
    if (thumbEl) thumbEl.style.left = thumbLefts[levelIndex];

    if (popover && typeof viewModel?.visible === 'boolean') {
      popover.classList.toggle('hidden', !viewModel.visible);
    }
    this.positionReasoningPopover();
  }

  /** Keep the reasoning panel beside its trigger and inside the viewport. */
  positionReasoningPopover() {
    const panel = this.documentRef.getElementById('reasoningEffortPopover');
    const trigger = this.documentRef.getElementById('reasoningEffortPillBtn');
    if (!panel || !trigger || panel.classList.contains('hidden')) return;
    const rect = trigger.getBoundingClientRect();
    const view = this.documentRef.defaultView;
    const left = Math.max(8, Math.min(rect.left, view.innerWidth - panel.offsetWidth - 8));
    const above = rect.top - panel.offsetHeight - 8;
    const top = above >= 8 ? above : Math.min(rect.bottom + 8, view.innerHeight - panel.offsetHeight - 8);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(8, top)}px`;
  }

  /**
   * Toggle the reasoning model dropdown visibility.
   * @param {boolean} [force]
   * @returns {void}
   */
  toggleReasoningModelDropdown(force) {
    const dropdown = this.documentRef.getElementById('reasoningModelDropdown');
    if (!dropdown) return;
    if (typeof force === 'boolean') {
      dropdown.classList.toggle('hidden', !force);
    } else {
      dropdown.classList.toggle('hidden');
    }
  }

  /**
   * Close the reasoning model dropdown.
   * @returns {void}
   */
  closeReasoningModelDropdown() {
    const dropdown = this.documentRef.getElementById('reasoningModelDropdown');
    if (dropdown) dropdown.classList.add('hidden');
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
        const editIconSvg = isEditing
          ? '<svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12.7 4.2C13.1 3.8 13.7 3.8 14 4.2C14.4 4.6 14.4 5.2 14 5.6L6.5 13.1C6.1 13.5 5.5 13.5 5.1 13.1L1 9C0.6 8.6 0.6 8 1 7.6C1.4 7.2 2 7.2 2.4 7.6L5.8 11L12.7 4.2Z" fill="currentColor"/></svg>'
          : '<svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M0 12.8525V5.44141C0 4.87197 0.226256 4.3255 0.628906 3.92285C1.03154 3.52028 1.57809 3.29395 2.14746 3.29395H2.9707C3.2467 3.29402 3.47057 3.51796 3.4707 3.79395C3.4707 4.07004 3.24679 4.29387 2.9707 4.29395H2.14746C1.8433 4.29395 1.55104 4.41485 1.33594 4.62988C1.12082 4.845 1 5.13719 1 5.44141V12.8525C1 13.1568 1.12082 13.4489 1.33594 13.6641C1.55105 13.8792 1.84325 14 2.14746 14H9.55859C9.86281 14 10.155 13.8792 10.3701 13.6641C10.5852 13.449 10.7061 13.1567 10.7061 12.8525V12.0293C10.7061 11.7532 10.93 11.5293 11.2061 11.5293C11.482 11.5294 11.706 11.7533 11.7061 12.0293V12.8525C11.7061 13.4219 11.4797 13.9685 11.0771 14.3711C10.6745 14.7737 10.128 15 9.55859 15H2.14746C1.57803 15 1.03156 14.7737 0.628906 14.3711C0.226257 13.9684 0 13.422 0 12.8525ZM14 2.22949C14 1.90341 13.8702 1.59093 13.6396 1.36035C13.4091 1.12978 13.0966 1 12.7705 1C12.4444 1 12.1319 1.12978 11.9014 1.36035H11.9004L11.0996 2.15723L12.8418 3.89941L13.6396 3.09961V3.09863C13.8702 2.86806 14 2.55557 14 2.22949ZM5.11719 8.11914V9.88281H6.87988L12.1357 4.6084L10.3906 2.86328L5.11719 8.11914ZM15 2.22949C15 2.82056 14.7645 3.38662 14.3467 3.80469L13.2764 4.87988C13.2565 4.91199 13.2339 4.94381 13.2061 4.97168C13.1786 4.99911 13.1478 5.02131 13.1162 5.04102L7.44238 10.7354C7.34857 10.8295 7.22079 10.8828 7.08789 10.8828H4.61719C4.34139 10.8826 4.11743 10.6586 4.11719 10.3828V7.91211C4.11719 7.7792 4.17051 7.65143 4.26465 7.55762L9.95801 1.88281C9.97768 1.8513 10.001 1.82136 10.0283 1.79395C10.0561 1.76615 10.0871 1.74254 10.1191 1.72266L11.1943 0.652344C11.6124 0.234538 12.1794 7.57397e-07 12.7705 0C13.3618 0 13.9286 0.23521 14.3467 0.65332C14.7648 1.07143 15 1.6382 15 2.22949Z" fill="currentColor"/></svg>';
        const copyIconSvg = '<svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14 6.09961C13.9998 5.60273 13.5965 5.2002 13.0996 5.2002H6.09961C5.60286 5.20041 5.20041 5.60286 5.2002 6.09961V13.0996C5.2002 13.5965 5.60273 13.9998 6.09961 14H13.0996C13.5967 14 14 13.5967 14 13.0996V6.09961ZM9.7998 1.90039C9.7998 1.40666 9.39407 1.00021 8.90039 1H1.90039C1.40653 1 1 1.40653 1 1.90039V8.90039C1.00021 9.39407 1.40666 9.7998 1.90039 9.7998C2.17629 9.80002 2.40029 10.0239 2.40039 10.2998C2.40039 10.5758 2.17635 10.7996 1.90039 10.7998C0.854379 10.7998 0.000212727 9.94635 0 8.90039V1.90039C0 0.854248 0.854248 0 1.90039 0H8.90039C9.94635 0.000212727 10.7998 0.854379 10.7998 1.90039C10.7996 2.17635 10.5758 2.40039 10.2998 2.40039C10.0239 2.40029 9.80002 2.17629 9.7998 1.90039ZM15 13.0996C15 14.149 14.149 15 13.0996 15H6.09961C5.05045 14.9998 4.2002 14.1488 4.2002 13.0996V6.09961C4.20041 5.05058 5.05058 4.20041 6.09961 4.2002H13.0996C14.1488 4.2002 14.9998 5.05045 15 6.09961V13.0996Z" fill="currentColor"/></svg>';
        toolbar.innerHTML = `
          <button class="msg-toolbar-btn msg-edit-btn" type="button" data-message-id="${messageId}" title="${toggleLabel}" aria-label="${toggleLabel}">${editIconSvg}</button>
          <button class="msg-toolbar-btn msg-copy-btn" type="button" data-message-id="${messageId}" title="Copy message" aria-label="Copy message">${copyIconSvg}</button>
          <span class="msg-toolbar-time">${formatTimeLabel(String(message?.timestampIso || ''))}</span>
        `;
        if (message?.role === 'assistant') {
          const supportButton = this.documentRef.createElement('button');
          supportButton.className = 'msg-support-btn';
          supportButton.type = 'button';
          supportButton.textContent = 'Support the Project';
          supportButton.title = 'Sponsor the Development';
          toolbar.appendChild(supportButton);
        }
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
    themeToggleBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    themeToggleBtn.title = `Switch to ${nextThemeLabel} mode`;
    themeToggleBtn.setAttribute('aria-label', `Switch to ${nextThemeLabel} mode`);
  }

  /**
   * Render state of the floating workspace controls.
   * @param {{canStartNewChat: boolean, hasParams: boolean, isParamsOpen: boolean}} viewModel
   * @returns {void}
   */
  renderFloatingControls(viewModel) {
    const newChatBtn = this.documentRef.getElementById('floatingNewChatBtn');
    if (newChatBtn) {
      const canStartNewChat = Boolean(viewModel?.canStartNewChat);
      newChatBtn.disabled = !canStartNewChat;
      newChatBtn.title = canStartNewChat ? 'Start New Chat' : 'New Chat (already in fresh conversation)';
    }

    const paramsBtn = this.documentRef.getElementById('floatingActionParamsBtn');
    if (paramsBtn) {
      const hasParams = Boolean(viewModel?.hasParams);
      paramsBtn.disabled = !hasParams;
      paramsBtn.title = hasParams ? 'Action Parameters' : 'Action Parameters (none for this action)';
      paramsBtn.setAttribute('aria-expanded', viewModel?.isParamsOpen ? 'true' : 'false');
    }
  }
}
