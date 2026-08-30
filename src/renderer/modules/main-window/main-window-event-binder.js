/**
 * Owns DOM and IPC listener registration for the main window lifecycle.
 */
export class MainWindowEventBinder {
  /**
   * Create one event binder.
   * @param {{windowRef?: Window, documentRef?: Document, electronAPI?: object}} deps
   */
  constructor(deps = {}) {
    this.windowRef = deps.windowRef || window;
    this.documentRef = deps.documentRef || document;
    this.electronAPI = deps.electronAPI || window.electronAPI;
    this.teardownCallbacks = [];
    this.boundScopes = new Set();
  }

  /**
   * Register one composer listener group once.
   * @param {object} deps
   * @returns {void}
   */
  bindComposerListeners(deps) {
    this._bindOnce('composer', () => {
      const sendBtn = this.documentRef.getElementById('detailSendBtn');
      const inputEl = this.documentRef.getElementById('detailComposerInput');
      const addAttachmentBtn = this.documentRef.getElementById('detailAddAttachmentBtn');
      const attachmentInput = this.documentRef.getElementById('detailAttachmentInput');
      const attachmentList = this.documentRef.getElementById('detailAttachmentList');
      const attachOptionsPopover = this.documentRef.getElementById('attachOptionsPopover');
      const webAccessBtn = this.documentRef.getElementById('webAccessToggleBtn') || this.documentRef.getElementById('webSearchToggleBtn');
      const paramsBtn = this.documentRef.getElementById('paramsBtn');
      const paramsPopover = this.documentRef.getElementById('paramsPopover');
      const replaceBtn = this.documentRef.getElementById('reviewReplaceBtn');
      const composer = this.documentRef.querySelector('.panel-composer');
      const detailMicBtn = this.documentRef.getElementById('detailMicBtn');

      this._listen(sendBtn, 'click', () => {
        void deps.sendDetailMessage();
      });

      this._listen(inputEl, 'keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        void deps.sendDetailMessage();
      });

      this._listen(inputEl, 'input', () => {
        deps.autoResizeComposerInput(inputEl);
      });

      this._listen(addAttachmentBtn, 'click', () => {
        deps.toggleAttachOptionsPopover();
      });

      this._listen(attachOptionsPopover, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const actionBtn = target.closest('button[data-attach-action]');
        if (!(actionBtn instanceof HTMLButtonElement)) return;
        const action = String(actionBtn.dataset.attachAction || '').trim();
        void deps.handleAttachAction(action);
      });

      this._listen(attachmentInput, 'change', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;

        const files = Array.from(input.files || []);
        deps.appendAttachments(files);

        input.value = '';
        deps.renderAttachmentList();
      });

      this._listen(attachmentList, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const removeBtn = target.closest('button[data-attachment-index]');
        if (!(removeBtn instanceof HTMLElement)) return;
        const index = Number(removeBtn.dataset.attachmentIndex);
        if (!Number.isInteger(index) || index < 0) return;
        deps.removeAttachmentAt(index);
      });

      this._listen(composer, 'dragenter', (event) => {
        deps.preventDefaultDragBehavior(event);
        deps.state.composerDragDepth += 1;
        deps.setComposerDragState(true);
      });

      this._listen(composer, 'dragover', (event) => {
        deps.preventDefaultDragBehavior(event);
        deps.setComposerDragState(true);
      });

      this._listen(composer, 'dragleave', (event) => {
        deps.preventDefaultDragBehavior(event);
        deps.state.composerDragDepth = Math.max(0, deps.state.composerDragDepth - 1);
        if (deps.state.composerDragDepth === 0) {
          deps.setComposerDragState(false);
        }
      });

      this._listen(composer, 'drop', (event) => {
        deps.preventDefaultDragBehavior(event);
        deps.state.composerDragDepth = 0;
        deps.setComposerDragState(false);

        const files = Array.from(event.dataTransfer?.files || []);
        deps.appendAttachments(files);
        deps.renderAttachmentList();
      });

      this._listen(webAccessBtn, 'click', () => {
        const nextState = !(deps.state.chatWebSearchEnabled || deps.state.chatWebFetchEnabled);
        deps.state.chatWebSearchEnabled = nextState;
        deps.state.chatWebFetchEnabled = nextState;
        deps.renderWebSearchToggle();
      });

      this._listen(detailMicBtn, 'click', () => {
        void deps.toggleVoiceRecording();
      });

      this._listen(paramsBtn, 'click', () => {
        deps.toggleParamsPopover();
      });

      this._listen(paramsPopover, 'change', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLSelectElement)) return;
        if (!target.classList.contains('param-select')) return;
        const paramName = String(target.dataset.paramName || '').trim();
        void deps.handleParamSelectChange(paramName, target.value);
      });

      this._listen(replaceBtn, 'click', () => {
        if (!deps.state.isReviewSession || !deps.state.reviewAllowReplace || deps.isAnyStreaming()) return;
        if (deps.state.activeMessageEditId) {
          deps.commitMessageEdit(deps.state.activeMessageEditId);
        }
        const replaceText = deps.getLatestAssistantMessageText();
        if (!deps.normalizeMessageContent(replaceText)) return;
        void this.electronAPI.replaceTextAndClose(replaceText);
      });

      this._listen(this.windowRef, 'resize', () => {
        deps.positionParamsPopover();
        deps.positionAttachOptionsPopover();
      });

      deps.autoResizeComposerInput(inputEl);
      deps.renderComposerSendButton();
      deps.renderReviewReplaceBar();
    });
  }

  /**
   * Register one navigation listener group once.
   * @param {object} deps
   * @returns {void}
   */
  bindNavigationListeners(deps) {
    this._bindOnce('navigation', () => {
      const sidebarCollapseToggle = this.documentRef.getElementById('sidebarCollapseToggle');
      const railToolsBtn = this.documentRef.getElementById('railToolsBtn');
      const railHistoryBtn = this.documentRef.getElementById('railHistoryBtn');
      const historySearchInput = this.documentRef.getElementById('railHistorySearchInput');
      const settingsBtn = this.documentRef.getElementById('settingsBtn');
      const syncStatusPill = this.documentRef.getElementById('syncStatusPill');
      const connectStatusPill = this.documentRef.getElementById('connectStatusPill');
      const themeToggleBtn = this.documentRef.getElementById('themeToggleBtn');
      const newChatToolbarBtn = this.documentRef.getElementById('newChatToolbarBtn');
      const reviewModeToggleBtn = this.documentRef.getElementById('reviewModeToggleBtn');
      const contextToggleBtn = this.documentRef.getElementById('templateContextToggleBtn');
      const modelPill = this.documentRef.getElementById('modelPill');
      const modelDropdown = this.documentRef.getElementById('modelDropdown');
      const toolsList = this.documentRef.getElementById('toolsList');
      const historyList = this.documentRef.getElementById('railHistoryList');

      this._listen(sidebarCollapseToggle, 'click', () => {
        const sidebar = this.documentRef.getElementById('leftRail');
        if (!sidebar) return;
        const collapsed = sidebar.dataset.collapsed === 'true';
        deps.setSidebarCollapsed(!collapsed);
      });

      this._listen(railToolsBtn, 'click', () => {
        deps.setSidebarTab('tools');
      });

      this._listen(railHistoryBtn, 'click', () => {
        deps.setSidebarTab('history');
      });

      this._listen(historySearchInput, 'input', (event) => {
        const value = event.target instanceof HTMLInputElement ? event.target.value : '';
        void deps.refreshHistoryList(value);
      });

      this._listen(settingsBtn, 'click', () => {
        void deps.openSettingsModal();
      });

      const licenseStatusPill = this.documentRef.getElementById('licenseStatusPill');

      this._listen(syncStatusPill, 'click', () => {
        void deps.openSettingsModal({ section: 'cloud-sync' });
      });

      this._listen(connectStatusPill, 'click', () => {
        void deps.openSettingsModal({ section: 'openrouter' });
      });

      this._listen(licenseStatusPill, 'click', () => {
        void deps.openSettingsModal({ section: 'licensing' });
      });

      this._listen(themeToggleBtn, 'click', () => {
        void deps.toggleHeaderTheme();
      });

      this._listen(newChatToolbarBtn, 'click', () => {
        deps.onNewChatForActiveAction();
      });

      this._listen(reviewModeToggleBtn, 'click', () => {
        void deps.toggleReviewLayoutMode();
      });

      this._listen(contextToggleBtn, 'click', () => {
        deps.toggleContextPanel(true);
      });

      this._listen(modelPill, 'click', (event) => {
        event.stopPropagation();
        if (!modelDropdown) return;
        const isVisible = modelDropdown.classList.contains('visible');
        modelDropdown.classList.toggle('visible', !isVisible);
      });

      this._listen(toolsList, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        const pinBtn = target.closest('button[data-tool-pin-id]');
        if (pinBtn instanceof HTMLElement) {
          const toolId = Number(pinBtn.dataset.toolPinId);
          if (Number.isInteger(toolId) && toolId > 0) {
            deps.onToolPinToggle(toolId);
          }
          return;
        }

        const editBtn = target.closest('button[data-tool-edit-id]');
        if (editBtn instanceof HTMLElement) {
          const toolId = Number(editBtn.dataset.toolEditId);
          if (Number.isInteger(toolId) && toolId > 0) {
            deps.onToolEdit(toolId);
          }
          return;
        }

        const deleteBtn = target.closest('button[data-tool-delete-id]');
        if (deleteBtn instanceof HTMLElement) {
          const toolId = Number(deleteBtn.dataset.toolDeleteId);
          if (Number.isInteger(toolId) && toolId > 0) {
            deps.onToolDelete(toolId);
          }
          return;
        }

        const item = target.closest('.tool-item[data-tool-id]');
        if (!(item instanceof HTMLElement)) return;
        const toolId = Number(item.dataset.toolId);
        if (Number.isInteger(toolId) && toolId > 0) {
          deps.onToolSelect(toolId);
        }
      });

      this._listen(historyList, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        const deleteBtn = target.closest('button[data-conversation-delete-id]');
        if (deleteBtn instanceof HTMLElement) {
          const conversationId = String(deleteBtn.dataset.conversationDeleteId || '').trim();
          const title = String(deleteBtn.dataset.conversationTitle || 'Untitled Chat');
          if (conversationId) {
            deps.onHistoryDelete(conversationId, title);
          }
          return;
        }

        const item = target.closest('.history-item[data-conversation-id]');
        if (!(item instanceof HTMLElement)) return;
        const conversationId = String(item.dataset.conversationId || '').trim();
        if (conversationId) {
          deps.onHistoryOpen(conversationId);
        }
      });

      this._listen(historyList, 'scroll', () => {
        if (historyList.scrollTop + historyList.clientHeight >= historyList.scrollHeight - 20) {
          if (typeof deps.onHistoryScrollBottom === 'function') {
            void deps.onHistoryScrollBottom();
          }
        }
      });

      this._listen(this.documentRef, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#modelDropdown') || target.closest('#modelPill')) return;
        const dropdown = this.documentRef.getElementById('modelDropdown');
        if (dropdown) dropdown.classList.remove('visible');
      });

      this._listen(this.documentRef, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#paramsPopover') || target.closest('#paramsBtn')) return;
        deps.closeParamsPopover();
      });

      this._listen(this.documentRef, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#attachOptionsPopover') || target.closest('#detailAddAttachmentBtn')) return;
        deps.closeAttachOptionsPopover();
      });

      this._listen(this.documentRef, 'keydown', (event) => {
        if (event.key !== 'Escape') return;
        deps.closeAttachOptionsPopover();
      });
    });
  }

  /**
   * Register one chat-action listener group once.
   * @param {object} deps
   * @returns {void}
   */
  bindChatActionListeners(deps) {
    this._bindOnce('chat-actions', () => {
      const chatMessages = this.documentRef.getElementById('chatMessages');
      if (!chatMessages) return;

      this._listen(chatMessages, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;

        const editBtn = target.closest('.msg-edit-btn');
        if (editBtn instanceof HTMLElement) {
          const messageId = String(editBtn.dataset.messageId || '').trim();
          deps.toggleMessageEdit(messageId);
          return;
        }

        const copyBtn = target.closest('.msg-copy-btn');
        if (copyBtn instanceof HTMLElement) {
          const messageId = String(copyBtn.dataset.messageId || '').trim();
          void deps.copyMessage(messageId);
        }
      });

      this._listen(chatMessages, 'input', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLTextAreaElement)) return;
        if (!target.classList.contains('chat-msg-editor')) return;
        deps.autoResizeTextarea(target);
      });
    });
  }

  /**
   * Register one onboarding listener group once.
   * @param {object} deps
   * @returns {void}
   */
  /**
   * Register one onboarding listener group once.
   * @param {object} deps
   * @returns {void}
   */
  bindOnboardingListeners(deps) {
    this._bindOnce('onboarding', () => {
      const overlay = this.documentRef.getElementById('onboardingOverlay');
      const closeBtn = this.documentRef.getElementById('closeOnboardingBtn');
      const backBtn = this.documentRef.getElementById('onboardingBackBtn');
      const nextBtn = this.documentRef.getElementById('onboardingNextBtn');
      const gotItBtn = this.documentRef.getElementById('onboardingGotItBtn');
      const dontShow = this.documentRef.getElementById('dontShowOnboardingAgain');

      const stepNavs = Array.from(this.documentRef.querySelectorAll('.step-nav-item'));
      const stepPanes = Array.from(this.documentRef.querySelectorAll('.onboarding-step-pane'));

      // Step 1 Controls (OpenRouter)
      const connectOpenRouterBtn = this.documentRef.getElementById('onboardingConnectOpenRouterBtn');
      const saveApiKeyBtn = this.documentRef.getElementById('onboardingSaveApiKeyBtn');
      const apiKeyInput = this.documentRef.getElementById('onboardingApiKeyInput');
      const openRouterBadge = this.documentRef.getElementById('onboardingOpenRouterStatusBadge');

      // Step 2 Controls (Cloud Sync)
      const connectSyncBtn = this.documentRef.getElementById('onboardingConnectSyncBtn');
      const syncBadge = this.documentRef.getElementById('onboardingSyncStatusBadge');

      // Step 3 Controls (Guided Tour)
      const startTourBtn = this.documentRef.getElementById('onboardingStartTourBtn');

      // Step 4 Controls (Licensing)
      const getLicenseBtn = this.documentRef.getElementById('onboardingGetLicenseBtn');
      const activateLicenseBtn = this.documentRef.getElementById('onboardingActivateLicenseBtn');
      const licenseKeyInput = this.documentRef.getElementById('onboardingLicenseKeyInput');
      const licenseBadge = this.documentRef.getElementById('onboardingLicenseStatusBadge');

      let currentStepIndex = 0;
      let buyCheckoutUrl = 'https://polar.sh';

      const updateOpenRouterStatus = async () => {
        if (!openRouterBadge) return;
        try {
          const status = await this.electronAPI.getOpenRouterKeyStatus?.();
          if (status?.hasKey) {
            openRouterBadge.textContent = 'Connected (Key Saved)';
            openRouterBadge.className = 'status-badge connected';
          } else {
            openRouterBadge.textContent = 'Not Connected (Required for best speed)';
            openRouterBadge.className = 'status-badge disconnected';
          }
        } catch {
          openRouterBadge.textContent = 'Not Connected';
          openRouterBadge.className = 'status-badge disconnected';
        }
      };

      const updateSyncStatus = async () => {
        if (!syncBadge) return;
        try {
          const status = await this.electronAPI.getSyncStatus?.();
          if (status?.connected) {
            syncBadge.textContent = `Connected (${status?.userEmail || 'Google Drive'})`;
            syncBadge.className = 'status-badge connected';
          } else {
            syncBadge.textContent = 'Not Connected';
            syncBadge.className = 'status-badge disconnected';
          }
        } catch {
          syncBadge.textContent = 'Not Connected';
          syncBadge.className = 'status-badge disconnected';
        }
      };

      const updateLicenseStatus = async () => {
        if (!licenseBadge) return;
        try {
          const status = await this.electronAPI.getLicensingStatus?.();
          if (status?.buyCheckoutUrl) buyCheckoutUrl = status.buyCheckoutUrl;
          if (status?.isLicensed) {
            licenseBadge.textContent = 'Active License (Activated)';
            licenseBadge.className = 'status-badge connected';
          } else if (status?.trialStatus?.isTrial && !status?.trialStatus?.expired) {
            const days = status.trialStatus.daysRemaining ?? 14;
            licenseBadge.textContent = `${days} Day${days === 1 ? '' : 's'} Remaining (Free Trial)`;
            licenseBadge.className = 'status-badge trial';
          } else {
            licenseBadge.textContent = 'Trial Expired (License Required)';
            licenseBadge.className = 'status-badge disconnected';
          }
        } catch {
          licenseBadge.textContent = 'Free Trial';
          licenseBadge.className = 'status-badge trial';
        }
      };

      const goToStep = (index) => {
        currentStepIndex = Math.max(0, Math.min(3, index));

        stepNavs.forEach((nav, i) => {
          nav.classList.toggle('active', i === currentStepIndex);
          nav.classList.toggle('completed', i < currentStepIndex);
        });

        stepPanes.forEach((pane, i) => {
          pane.classList.toggle('active', i === currentStepIndex);
        });

        if (backBtn) backBtn.disabled = currentStepIndex === 0;

        if (currentStepIndex === 3) {
          if (nextBtn) nextBtn.style.display = 'none';
          if (gotItBtn) gotItBtn.style.display = 'inline-flex';
        } else {
          if (nextBtn) nextBtn.style.display = 'inline-flex';
          if (gotItBtn) gotItBtn.style.display = 'none';
        }

        if (currentStepIndex === 0) void updateOpenRouterStatus();
        else if (currentStepIndex === 1) void updateSyncStatus();
        else if (currentStepIndex === 3) void updateLicenseStatus();
      };

      const hideOnboardingOverlay = async () => {
        if (dontShow instanceof HTMLInputElement && dontShow.checked) {
          await this.electronAPI.setOnboardingSeen(true);
        }
        overlay?.classList.remove('active');
        overlay?.setAttribute('aria-hidden', 'true');
        await this.electronAPI.checkAccessibilityPermission();
      };

      const showOnboardingOverlay = (hotkey) => {
        const hotkeyEl = this.documentRef.getElementById('onboardingHotkey');
        if (hotkeyEl) hotkeyEl.textContent = hotkey ? deps.formatHotkeyForDisplay(hotkey) : 'your hotkey';
        goToStep(0);
        overlay?.classList.add('active');
        overlay?.setAttribute('aria-hidden', 'false');
      };

      // Navigation listeners
      this._listen(backBtn, 'click', () => goToStep(currentStepIndex - 1));
      this._listen(nextBtn, 'click', () => goToStep(currentStepIndex + 1));

      stepNavs.forEach((nav, i) => {
        this._listen(nav, 'click', () => goToStep(i));
      });

      this._listen(gotItBtn, 'click', () => void hideOnboardingOverlay());
      this._listen(closeBtn, 'click', () => void hideOnboardingOverlay());

      // OpenRouter Actions
      this._listen(connectOpenRouterBtn, 'click', async () => {
        const result = await this.electronAPI.startOpenRouterOAuth();
        if (!result?.success) deps.showNotification(result?.error || 'OpenRouter login failed.', 'error');
        else deps.showNotification('OpenRouter connected.', 'success');
        await updateOpenRouterStatus();
      });

      this._listen(saveApiKeyBtn, 'click', async () => {
        const key = apiKeyInput?.value?.trim();
        if (!key) {
          deps.showNotification('Please enter an OpenRouter API key.', 'error');
          return;
        }
        await this.electronAPI.setOpenRouterApiKey(key);
        if (apiKeyInput) apiKeyInput.value = '';
        deps.showNotification('OpenRouter API Key saved.', 'success');
        await updateOpenRouterStatus();
      });

      // Sync Action
      this._listen(connectSyncBtn, 'click', async () => {
        const result = await this.electronAPI.connectGoogleSync();
        if (!result?.success) deps.showNotification(result?.error || 'Google Sync connection failed.', 'error');
        else deps.showNotification('Google Drive Sync connected.', 'success');
        await updateSyncStatus();
      });

      // Licensing Actions
      this._listen(getLicenseBtn, 'click', () => {
        if (buyCheckoutUrl) this.windowRef.open(buyCheckoutUrl, '_blank');
      });

      this._listen(activateLicenseBtn, 'click', async () => {
        const key = licenseKeyInput?.value?.trim();
        if (!key) {
          deps.showNotification('Please enter a license key.', 'error');
          return;
        }
        const result = await this.electronAPI.activateLicenseKey(key);
        if (!result?.success) {
          deps.showNotification(result?.error || 'License key activation failed.', 'error');
        } else {
          if (licenseKeyInput) licenseKeyInput.value = '';
          deps.showNotification('License key activated successfully!', 'success');
          await updateLicenseStatus();
        }
      });

      // Guided UI Tour Engine
      this._listen(startTourBtn, 'click', () => {
        this.runGuidedUITour({
          onComplete: () => {
            if (overlay) overlay.style.display = '';
            goToStep(3);
          }
        });
        if (overlay) overlay.style.display = 'none';
      });

      this._listen(overlay, 'click', (event) => {
        if (event.target === overlay) void hideOnboardingOverlay();
      });

      this._bindIpcListener(() => this.electronAPI.onShowOnboarding, async (payload) => {
        const fallbackHotkey = await this.electronAPI.getHotkey().catch(() => null);
        showOnboardingOverlay(payload?.hotkey || fallbackHotkey);
      });
    });
  }

  /**
   * Launch interactive guided UI tour with glowing spotlight highlights and popover tooltips.
   * @param {{onComplete?: function}} options
   */
  runGuidedUITour(options = {}) {
    const doc = this.documentRef;
    const tourSteps = [
      {
        targetSelector: '#globalHotkeyBadge, #onboardingHotkey',
        title: '⚡ Global Hotkey & Individual Action Keys',
        body: 'Select text in ANY application and press your global hotkey to run actions or open review mode. You can also assign dedicated custom hotkeys to individual actions in settings!'
      },
      {
        targetSelector: '.sidebar-section, #sidebarTemplateList',
        title: '💬 Special Chat Action',
        body: 'Located right below your pinned actions in the sidebar. "Chat" is a built-in action that lets you start freeform conversations on any topic anytime without needing templates or hotkeys.'
      },
      {
        targetSelector: '.panel-composer, #detailComposerInput',
        title: '⚡ Rich Composer Workspace',
        body: 'Type follow-ups, attach files/images/PDFs, use screenshot capture, toggle Web Access (with embedded browser fallback for private/gated pages), or record voice instructions.'
      },
      {
        targetSelector: '#syncStatusChip, .titlebar-left',
        title: '☁️ Cloud Sync & Status Indicator',
        body: 'Check your Google Drive cloud sync status at a glance. Green indicates your prompt actions and chat history are synced across all your devices.'
      }
    ];

    let currentStep = 0;

    const overlayEl = doc.createElement('div');
    overlayEl.className = 'tour-spotlight-overlay';

    const boxEl = doc.createElement('div');
    boxEl.className = 'tour-spotlight-box';

    const tooltipEl = doc.createElement('div');
    tooltipEl.className = 'tour-tooltip-card';

    doc.body.appendChild(overlayEl);
    doc.body.appendChild(boxEl);
    doc.body.appendChild(tooltipEl);

    const cleanup = () => {
      overlayEl.remove();
      boxEl.remove();
      tooltipEl.remove();
    };

    const renderTourStep = (index) => {
      if (index < 0 || index >= tourSteps.length) {
        cleanup();
        options.onComplete?.();
        return;
      }
      currentStep = index;
      const step = tourSteps[index];
      const target = doc.querySelector(step.targetSelector) || doc.body;
      const rect = target.getBoundingClientRect();

      const padding = 6;
      boxEl.style.top = `${Math.max(0, rect.top - padding)}px`;
      boxEl.style.left = `${Math.max(0, rect.left - padding)}px`;
      boxEl.style.width = `${Math.min(window.innerWidth, rect.width + padding * 2)}px`;
      boxEl.style.height = `${Math.min(window.innerHeight, rect.height + padding * 2)}px`;

      tooltipEl.innerHTML = `
        <div class="tour-tooltip-title">${step.title}</div>
        <div class="tour-tooltip-body">${step.body}</div>
        <div class="tour-tooltip-footer">
          <span class="tour-step-counter">Step ${index + 1} of ${tourSteps.length}</span>
          <div class="tour-nav-btns">
            ${index > 0 ? '<button type="button" id="tourPrevBtn" class="btn btn-secondary btn-small">Back</button>' : ''}
            <button type="button" id="tourNextBtn" class="btn btn-primary btn-small">${index === tourSteps.length - 1 ? 'Finish Tour' : 'Next'}</button>
          </div>
        </div>
      `;

      let topPos = rect.bottom + 12;
      if (topPos + 180 > window.innerHeight) {
        topPos = Math.max(12, rect.top - 190);
      }
      let leftPos = Math.max(16, rect.left);
      if (leftPos + 330 > window.innerWidth) {
        leftPos = Math.max(16, window.innerWidth - 340);
      }

      tooltipEl.style.top = `${topPos}px`;
      tooltipEl.style.left = `${leftPos}px`;

      const prevBtn = doc.getElementById('tourPrevBtn');
      const nextBtn = doc.getElementById('tourNextBtn');

      if (prevBtn) {
        prevBtn.onclick = () => renderTourStep(currentStep - 1);
      }
      if (nextBtn) {
        nextBtn.onclick = () => renderTourStep(currentStep + 1);
      }
    };

    overlayEl.onclick = () => {
      cleanup();
      options.onComplete?.();
    };

    renderTourStep(0);
  }

  /**
   * Register one runtime-events listener group once.
   * @param {object} deps
   * @returns {void}
   */
  bindRuntimeEvents(deps) {
    this._bindOnce('runtime-events', () => {
      this._bindIpcListener(() => this.electronAPI.onSelectedTextCaptured, (text) => {
        deps.setCurrentSelectedText(text);
        deps.hideNotification();
      });

      this._bindIpcListener(() => this.electronAPI.onTextCaptureFailed, () => {
        deps.showNotification('Could not capture selected text. Please try the global hotkey again.', 'error');
      });

      this._bindIpcListener(() => this.electronAPI.onProcessTemplateBackground, (payload) => {
        void deps.handleProcessTemplateBackground(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onMainResponseUpdate, (payload) => {
        deps.handleMainStreamUpdate(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onMainResponseComplete, (payload) => {
        deps.handleMainStreamComplete(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onEnterReviewMode, (payload) => {
        void deps.handleEnterReviewMode(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onExitReviewMode, (payload) => {
        deps.handleExitReviewMode(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onReviewResponseUpdate, (payload) => {
        deps.handleReviewStreamUpdate(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onReviewResponseComplete, (payload) => {
        deps.handleReviewStreamComplete(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onReviewLayoutUpdated, (payload) => {
        deps.handleReviewLayoutUpdated(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onOpenConversationInMain, (payload) => {
        void deps.handleOpenConversationInMain(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onInteractionCreated, (interaction) => {
        void deps.handleInteractionCreated(interaction);
      });

      this._bindIpcListener(() => this.electronAPI.onInteractionUpdated, (interaction) => {
        void deps.handleInteractionUpdated(interaction);
      });

      this._bindIpcListener(() => this.electronAPI.onLlmError, (payload) => {
        deps.handleLlmError(payload);
      });

      this._bindIpcListener(() => this.electronAPI.onLicensingExpiredNotice, (payload) => {
        if (payload?.message) {
          deps.showNotification(payload.message, 'error');
        }
        void deps.openSettingsModal({ section: 'licensing' });
      });

      this._bindIpcListener(() => this.electronAPI.onOpenRouterAuthChanged, () => {
        void deps.refreshConnectStatus();
      });

      this._bindIpcListener(() => this.electronAPI.onSyncStatusChanged, (status) => {
        void deps.refreshSyncStatusPill(status);
      });

      this._bindIpcListener(() => this.electronAPI.onSyncDataChanged, () => {
        void deps.refreshTemplates();
        void deps.refreshHistoryList(deps.getActiveHistoryQuery());
      });

      this._bindIpcListener(() => this.electronAPI.onAppThemeChanged, () => {
        deps.renderThemeToggle();
      });

      this._listen(this.windowRef, 'history-bulk-deleted', () => {
        void deps.refreshHistoryList(deps.getActiveHistoryQuery());
      });

      this._listen(this.windowRef, 'history-imported', () => {
        void deps.refreshHistoryList(deps.getActiveHistoryQuery());
      });

      this._listen(this.windowRef, 'templates-changed', () => {
        void deps.refreshTemplates();
      });

      this._listen(this.windowRef, 'hotkey-updated', (event) => {
        const hotkey = String(event?.detail?.hotkey || '').trim();
        void deps.refreshHotkeyChip(hotkey);
      });

      this._listen(this.windowRef, deps.getModelSelectionUpdatedEventName(), (event) => {
        const modelId = String(event?.detail?.modelId || '').trim();
        if (!modelId) return;
        deps.handleModelSelectionUpdated(modelId);
      });
    });
  }

  /**
   * Remove registered DOM listeners and supported IPC listeners.
   * @returns {void}
   */
  teardown() {
    while (this.teardownCallbacks.length > 0) {
      const callback = this.teardownCallbacks.pop();
      try {
        callback?.();
      } catch { /* empty */ }
    }
    this.boundScopes.clear();
  }

  /**
   * Register one listener only once for one logical scope key.
   * @param {string} key
   * @param {Function} bindFn
   * @returns {void}
   */
  _bindOnce(key, bindFn) {
    if (this.boundScopes.has(key)) return;
    bindFn();
    this.boundScopes.add(key);
  }

  /**
   * Register one DOM listener with teardown support.
   * @param {EventTarget|null|undefined} target
   * @param {string} eventName
   * @param {Function} handler
   * @param {object|boolean} [options]
   * @returns {void}
   */
  _listen(target, eventName, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler, options);
    this.teardownCallbacks.push(() => {
      target.removeEventListener(eventName, handler, options);
    });
  }

  /**
   * Register one IPC callback and capture optional teardown when exposed.
   * @param {Function} accessor
   * @param {Function} handler
   * @returns {void}
   */
  _bindIpcListener(accessor, handler) {
    const register = typeof accessor === 'function' ? accessor() : null;
    if (typeof register !== 'function') return;
    const maybeTeardown = register(handler);
    if (typeof maybeTeardown === 'function') {
      this.teardownCallbacks.push(maybeTeardown);
    }
  }
}
