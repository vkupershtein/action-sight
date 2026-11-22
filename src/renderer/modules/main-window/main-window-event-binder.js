/**
 * Owns DOM and IPC listener registration for the main window lifecycle.
 */
import { UITourRunner } from './ui-tour-runner.js';
import { openProjectSupport } from '../project-support.js';
import { setModelDropdownOpen } from '../models.js';
import { maskEmail } from '../utils.js';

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
      const floatingNewChatBtn = this.documentRef.getElementById('floatingNewChatBtn');
      const floatingActionParamsBtn = this.documentRef.getElementById('floatingActionParamsBtn');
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
        void deps.handleAttachAction('file');
      });

      const screenshotBtn = this.documentRef.getElementById('screenshotBtn');
      if (screenshotBtn) {
        this._listen(screenshotBtn, 'click', () => {
          void deps.handleAttachAction('screenshot');
        });
      }

      const reasoningBtn = this.documentRef.getElementById('reasoningEffortPillBtn');
      const reasoningTrack = this.documentRef.getElementById('reasoningTrack');
      const reasoningPopover = this.documentRef.getElementById('reasoningEffortPopover');
      const reasoningModelTrigger = this.documentRef.getElementById('reasoningModelTrigger');
      const reasoningModelDropdown = this.documentRef.getElementById('reasoningModelDropdown');

      if (reasoningPopover) {
        this._listen(reasoningPopover, 'click', (event) => {
          event.stopPropagation();
          const target = event.target;
          if (target instanceof Element && !target.closest('#reasoningModelTrigger') && !target.closest('#reasoningModelDropdown')) {
            deps.closeReasoningModelDropdown?.();
          }
        });
      }

      if (reasoningModelTrigger) {
        this._listen(reasoningModelTrigger, 'click', (event) => {
          event.stopPropagation();
          deps.toggleReasoningModelDropdown?.();
        });
      }

      if (reasoningModelDropdown) {
        this._listen(reasoningModelDropdown, 'click', (event) => {
          event.stopPropagation();
          const target = event.target;
          const item = target instanceof Element ? target.closest('.model-dropdown-item') : null;
          if (!item) return;
          const modelId = item.dataset.modelId;
          if (!modelId) return;
          deps.applyModelSelection?.(modelId);
          deps.closeReasoningModelDropdown?.();
        });
      }

      if (reasoningBtn) {
        this._listen(reasoningBtn, 'click', (event) => {
          event.stopPropagation();
          deps.toggleReasoningPopover();
        });
      }

      const repositionReasoning = () => deps.renderReasoningEffort?.();
      this._listen(this.documentRef.defaultView, 'resize', repositionReasoning);
      if (composer && this.documentRef.defaultView.ResizeObserver) {
        const observer = new this.documentRef.defaultView.ResizeObserver(repositionReasoning);
        observer.observe(composer);
        this.teardownCallbacks.push(() => observer.disconnect());
      }

      if (reasoningTrack) {
        this._listen(reasoningTrack, 'keydown', (event) => {
          const current = Number(reasoningTrack.getAttribute('aria-valuenow') || 0);
          const next = { ArrowRight: current + 1, ArrowUp: current + 1,
            ArrowLeft: current - 1, ArrowDown: current - 1, Home: 0, End: 3 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          deps.setReasoningEffortIndex(Math.max(0, Math.min(3, next)));
        });
        let isDragging = false;

        const resolveStepFromEvent = (event) => {
          const rect = reasoningTrack.getBoundingClientRect();
          if (rect.width <= 0) return 0;
          const clickX = event.clientX - rect.left;
          const ratio = Math.max(0, Math.min(1, clickX / rect.width));
          if (ratio < 0.16) return 0;
          if (ratio < 0.5) return 1;
          if (ratio < 0.83) return 2;
          return 3;
        };

        const handlePointerMove = (event) => {
          if (!isDragging) return;
          event.preventDefault();
          const step = resolveStepFromEvent(event);
          deps.setReasoningEffortIndex(step);
        };

        const handlePointerUp = (event) => {
          if (!isDragging) return;
          isDragging = false;
          reasoningTrack.classList.remove('is-dragging');
          try {
            if (typeof reasoningTrack.releasePointerCapture === 'function' && event.pointerId !== undefined) {
              reasoningTrack.releasePointerCapture(event.pointerId);
            }
          } catch { /* empty */ }
          const step = resolveStepFromEvent(event);
          deps.setReasoningEffortIndex(step);
        };

        this._listen(reasoningTrack, 'pointerdown', (event) => {
          event.stopPropagation();
          isDragging = true;
          reasoningTrack.classList.add('is-dragging');
          try {
            if (typeof reasoningTrack.setPointerCapture === 'function' && event.pointerId !== undefined) {
              reasoningTrack.setPointerCapture(event.pointerId);
            }
          } catch { /* empty */ }
          const step = resolveStepFromEvent(event);
          deps.setReasoningEffortIndex(step);
        });

        this._listen(reasoningTrack, 'pointermove', handlePointerMove);
        this._listen(reasoningTrack, 'pointerup', handlePointerUp);
        this._listen(reasoningTrack, 'pointercancel', handlePointerUp);
      }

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

      if (paramsBtn) {
        this._listen(paramsBtn, 'click', () => {
          deps.toggleParamsPopover();
        });
      }

      if (floatingActionParamsBtn) {
        this._listen(floatingActionParamsBtn, 'click', () => {
          deps.toggleParamsPopover();
        });
      }

      if (floatingNewChatBtn) {
        this._listen(floatingNewChatBtn, 'click', () => {
          if (typeof deps.onFloatingNewChat === 'function') {
            deps.onFloatingNewChat();
          }
        });
      }

      this._listen(paramsPopover, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;

        const pill = target.closest('.param-dropdown-pill');
        if (pill) {
          event.stopPropagation();
          const wrap = pill.closest('.param-dropdown-wrap');
          const menu = wrap ? wrap.querySelector('.param-dropdown-menu') : null;
          const isCurrentlyOpen = Boolean(menu && menu.classList.contains('is-open'));

          paramsPopover.querySelectorAll('.param-dropdown-menu.is-open').forEach((otherMenu) => {
            otherMenu.classList.remove('is-open');
          });
          paramsPopover.querySelectorAll('.param-dropdown-pill[aria-expanded="true"]').forEach((otherPill) => {
            otherPill.setAttribute('aria-expanded', 'false');
          });

          if (!isCurrentlyOpen && menu) {
            menu.classList.add('is-open');
            pill.setAttribute('aria-expanded', 'true');
          }
          return;
        }

        const item = target.closest('.param-dropdown-item');
        if (item) {
          event.stopPropagation();
          const wrap = item.closest('.param-dropdown-wrap');
          const pillEl = wrap ? wrap.querySelector('.param-dropdown-pill') : null;
          const valueEl = wrap ? wrap.querySelector('.param-dropdown-value') : null;
          const menu = wrap ? wrap.querySelector('.param-dropdown-menu') : null;
          const paramName = String(item.dataset.paramName || '').trim();
          const value = String(item.dataset.value || '').trim();

          if (valueEl) {
            valueEl.textContent = value;
          }
          if (pillEl) {
            pillEl.setAttribute('aria-expanded', 'false');
          }
          if (menu) {
            menu.querySelectorAll('.param-dropdown-item').forEach((sibling) => {
              sibling.classList.remove('is-selected');
            });
            item.classList.add('is-selected');
            menu.classList.remove('is-open');
          }

          if (paramName) {
            void deps.handleParamSelectChange(paramName, value);
          }
          return;
        }

        if (!target.closest('.param-dropdown-wrap')) {
          paramsPopover.querySelectorAll('.param-dropdown-menu.is-open').forEach((openMenu) => {
            openMenu.classList.remove('is-open');
          });
          paramsPopover.querySelectorAll('.param-dropdown-pill[aria-expanded="true"]').forEach((expandedPill) => {
            expandedPill.setAttribute('aria-expanded', 'false');
          });
        }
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
      const contextToggleBtn = this.documentRef.getElementById('templateContextToggleBtn');
      const modelPill = this.documentRef.getElementById('modelPill');
      const modelDropdown = this.documentRef.getElementById('modelDropdown');
      const toolsList = this.documentRef.getElementById('toolsList');
      const historyList = this.documentRef.getElementById('railHistoryList');
      const sidebarHistorySearchBtn = this.documentRef.getElementById('sidebarHistorySearchBtn');
      const chatSearchCloseBtn = this.documentRef.getElementById('chatSearchCloseBtn');
      const toolsMoreBtn = this.documentRef.getElementById('toolsMoreBtn');
      const toolsLessBtn = this.documentRef.getElementById('toolsLessBtn');
      const chatsMoreBtn = this.documentRef.getElementById('chatsMoreBtn');
      const chatsLessBtn = this.documentRef.getElementById('chatsLessBtn');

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

      this._listen(historySearchInput, 'keydown', (event) => {
        if (event.key === 'Escape' && typeof deps.onCloseInlineChatSearch === 'function') {
          deps.onCloseInlineChatSearch();
        }
      });

      this._listen(sidebarHistorySearchBtn, 'click', () => {
        if (typeof deps.onOpenInlineChatSearch === 'function') {
          deps.onOpenInlineChatSearch();
        }
      });

      this._listen(chatSearchCloseBtn, 'click', () => {
        if (typeof deps.onCloseInlineChatSearch === 'function') {
          deps.onCloseInlineChatSearch();
        }
      });

      this._listen(toolsMoreBtn, 'click', () => {
        if (typeof deps.onToolsMore === 'function') {
          deps.onToolsMore();
        }
      });

      this._listen(toolsLessBtn, 'click', () => {
        if (typeof deps.onToolsLess === 'function') {
          deps.onToolsLess();
        }
      });

      this._listen(chatsMoreBtn, 'click', () => {
        if (typeof deps.onChatsMore === 'function') {
          deps.onChatsMore();
        }
      });

      this._listen(chatsLessBtn, 'click', () => {
        if (typeof deps.onChatsLess === 'function') {
          deps.onChatsLess();
        }
      });

      this._listen(settingsBtn, 'click', () => {
        void deps.openSettingsModal();
      });

      const supportProjectPill = this.documentRef.getElementById('supportProjectPill');

      this._listen(syncStatusPill, 'click', () => {
        void deps.openSettingsModal({ section: 'cloud-sync' });
      });

      this._listen(connectStatusPill, 'click', () => {
        void deps.openSettingsModal({ section: 'openrouter' });
      });

      this._listen(supportProjectPill, 'click', () => {
        void openProjectSupport(this.electronAPI, deps.showNotification);
      });

      this._listen(themeToggleBtn, 'pointerenter', () => {
        themeToggleBtn.dataset.themePreview = this.documentRef.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      });

      this._listen(themeToggleBtn, 'pointerleave', () => {
        delete themeToggleBtn.dataset.themePreview;
      });

      this._listen(themeToggleBtn, 'click', () => {
        void deps.toggleHeaderTheme();
      });

      this._listen(newChatToolbarBtn, 'click', () => {
        deps.onNewChatForActiveAction();
      });

      this._listen(contextToggleBtn, 'click', () => {
        deps.toggleContextPanel(true);
      });

      this._listen(modelPill, 'click', (event) => {
        event.stopPropagation();
        if (!modelDropdown) return;
        const isVisible = modelDropdown.classList.contains('visible');
        setModelDropdownOpen(!isVisible);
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

        const newChatBtn = target.closest('button[data-tool-new-chat-id]');
        if (newChatBtn instanceof HTMLElement) {
          const toolId = Number(newChatBtn.dataset.toolNewChatId);
          if (Number.isInteger(toolId) && toolId > 0 && typeof deps.onToolNewChat === 'function') {
            deps.onToolNewChat(toolId);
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
        if (dropdown) setModelDropdownOpen(false);
      });

      this._listen(this.documentRef, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#paramsPopover') || target.closest('#floatingActionParamsBtn') || target.closest('#paramsBtn')) return;
        deps.closeParamsPopover();
      });

      this._listen(this.documentRef, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#attachOptionsPopover') || target.closest('#detailAddAttachmentBtn')) return;
        deps.closeAttachOptionsPopover();
      });

      this._listen(this.documentRef, 'click', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('#reasoningEffortPopover') || target.closest('#reasoningEffortPillBtn')) return;
        if (typeof deps.closeReasoningPopover === 'function') {
          deps.closeReasoningPopover();
        }
      });

      this._listen(this.documentRef, 'keydown', (event) => {
        if (event.key !== 'Escape') return;
        deps.closeAttachOptionsPopover();
        deps.closeReasoningModelDropdown?.();
        if (typeof deps.closeReasoningPopover === 'function') {
          deps.closeReasoningPopover();
        }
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

        if (target.closest('.msg-support-btn')) {
          void openProjectSupport(this.electronAPI, deps.showNotification);
          return;
        }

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

      // Step 1 Controls (ChatGPT and OpenRouter)
      const connectChatGptBtn = this.documentRef.getElementById('onboardingConnectChatGptBtn');
      const chatGptBadge = this.documentRef.getElementById('onboardingChatGptStatusBadge');
      const connectOpenRouterBtn = this.documentRef.getElementById('onboardingConnectOpenRouterBtn');
      const saveApiKeyBtn = this.documentRef.getElementById('onboardingSaveApiKeyBtn');
      const apiKeyInput = this.documentRef.getElementById('onboardingApiKeyInput');
      const openRouterBadge = this.documentRef.getElementById('onboardingOpenRouterStatusBadge');

      // Step 2 Controls (Cloud Sync)
      const connectSyncBtn = this.documentRef.getElementById('onboardingConnectSyncBtn');
      const syncBadge = this.documentRef.getElementById('onboardingSyncStatusBadge');

      // Step 3 Controls (Guided Tour)
      const startTourBtn = this.documentRef.getElementById('onboardingStartTourBtn');

      const supportBtn = this.documentRef.getElementById('onboardingSupportProjectBtn');
      let currentStepIndex = 0;

      if (supportBtn) {
        void this.electronAPI.getSupportCheckoutUrl().then((url) => {
          if (url) supportBtn.href = url;
        }).catch((error) => {
          console.error('[Onboarding] Failed to load the project support link:', error);
        });
      }

      /** Refresh the OpenRouter connection badge. */
      const updateOpenRouterStatus = async () => {
        if (!openRouterBadge) return;
        try {
          const status = await this.electronAPI.getOpenRouterKeyStatus?.();
          if (status?.hasKey) {
            openRouterBadge.textContent = 'Connected (Key Saved)';
            openRouterBadge.className = 'status-badge connected';
          } else {
            openRouterBadge.textContent = 'Not Connected';
            openRouterBadge.className = 'status-badge disconnected';
          }
        } catch {
          openRouterBadge.textContent = 'Not Connected';
          openRouterBadge.className = 'status-badge disconnected';
        }
      };

      /** Refresh the ChatGPT connection badge. */
      const updateChatGptStatus = async () => {
        if (!chatGptBadge) return;
        try {
          const status = await this.electronAPI.getChatGptStatus?.();
          if (status?.connected) {
            chatGptBadge.style.display = 'inline-block';
            chatGptBadge.textContent = status.hasPlanUse ? `Connected (${maskEmail(status.email) || 'ChatGPT Plan'})` : 'Signed in (plan usage not enabled)';
            chatGptBadge.className = 'status-badge connected';
            if (connectChatGptBtn) {
              connectChatGptBtn.textContent = status.hasPlanUse ? 'ChatGPT Connected' : 'Enable ChatGPT plan usage';
              connectChatGptBtn.disabled = Boolean(status.hasPlanUse || status.authInProgress);
            }
          } else {
            chatGptBadge.style.display = 'none';
            if (connectChatGptBtn) {
              connectChatGptBtn.textContent = status?.authInProgress ? 'Connecting...' : 'Continue with ChatGPT';
              connectChatGptBtn.disabled = Boolean(status?.authInProgress);
            }
          }
        } catch {
          chatGptBadge.style.display = 'none';
        }
      };

      /** Refresh the cloud sync connection badge. */
      const updateSyncStatus = async () => {
        if (!syncBadge) return;
        try {
          const status = await this.electronAPI.getSyncStatus?.();
          if (status?.connected) {
            syncBadge.textContent = `Connected (${maskEmail(status?.userEmail) || 'Google Drive'})`;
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

      /** Display one onboarding step and update navigation controls. */
      const goToStep = (index) => {
        currentStepIndex = Math.max(0, Math.min(3, index));

        stepNavs.forEach((nav, i) => {
          nav.classList.toggle('active', i === currentStepIndex);
          nav.classList.toggle('completed', i < currentStepIndex);
          nav.setAttribute('aria-selected', String(i === currentStepIndex));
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

        if (currentStepIndex === 0) {
          void updateOpenRouterStatus();
          void updateChatGptStatus();
        } else if (currentStepIndex === 1) {
          void updateSyncStatus();
        }
      };

      /** Complete onboarding independently of optional project support. */
      const hideOnboardingOverlay = async () => {
        if (dontShow instanceof HTMLInputElement && dontShow.checked) {
          await this.electronAPI.setOnboardingSeen(true);
        }
        overlay?.classList.remove('active');
        overlay?.setAttribute('aria-hidden', 'true');
        await this.electronAPI.checkAccessibilityPermission();
      };

      /** Start onboarding and show the active global shortcut. */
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

      // ChatGPT and OpenRouter Actions
      if (connectChatGptBtn) {
        this._listen(connectChatGptBtn, 'click', async () => {
          try {
            const result = await this.electronAPI.startChatGptAuth?.();
            if (!result?.success && result?.code !== 'AUTH_CANCELLED') deps.showNotification(result?.error || 'ChatGPT sign-in failed.', 'error');
          } catch (err) {
            deps.showNotification(err?.message || 'Failed to start ChatGPT authorization.', 'error');
          }
        });
      }

      if (this.electronAPI?.onChatGptStatusChanged) {
        this.electronAPI.onChatGptStatusChanged(() => {
          void updateChatGptStatus();
        });
      }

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

      this._listen(supportBtn, 'click', (event) => {
        event.preventDefault();
        void openProjectSupport(this.electronAPI, deps.showNotification);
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
   * @returns {void}
   */
  runGuidedUITour(options = {}) {
    const runner = new UITourRunner(this.documentRef);
    void runner.start(options);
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
