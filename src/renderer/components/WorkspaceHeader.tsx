import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { formatHotkeyForDisplay } from '../modules/utils.js';
import type { ChatSessionStore } from '../stores/chat-session-store';
import type { ModelCatalogStore } from '../stores/model-catalog-store';
import { useVanillaStore } from '../stores/use-store';
import type { WorkspaceStore } from '../stores/workspace-store';
import {
  extractTemplateParameters,
  type NormalizedTemplate
} from '../stores/workspace-utils';

export interface WorkspaceHeaderProps {
  workspaceStore: WorkspaceStore;
  chatSessionStore: ChatSessionStore;
  modelCatalogStore: ModelCatalogStore;
  activeTool: NormalizedTemplate | null;
  isParamsOpen: boolean;
  onToggleParamsPopover: () => void;
  onStartNewChat: () => void;
}

/**
 * Format one template shortcut for the active action header.
 * @param {NormalizedTemplate | null} tool - Active template.
 * @returns {string}
 */
function getActiveToolHotkeyLabel(tool: NormalizedTemplate | null): string {
  const hotkey = String(tool?.templateHotkey ?? tool?.template_hotkey ?? '').trim();
  if (!hotkey) {
    return '';
  }
  const formatted = formatHotkeyForDisplay(hotkey).trim();
  return /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/.test(formatted) ? formatted : '';
}

/**
 * Render the main workspace menubar (New Chat, Parameters, Model Selector, Theme Switcher) and Prompt Preview panel.
 * @param {WorkspaceHeaderProps} props - Stores and UI handlers.
 * @returns {JSX.Element}
 */
export function WorkspaceHeader({
  workspaceStore,
  chatSessionStore,
  modelCatalogStore,
  activeTool,
  isParamsOpen,
  onToggleParamsPopover,
  onStartNewChat
}: WorkspaceHeaderProps): JSX.Element {
  const theme = useVanillaStore(workspaceStore, (s) => s.theme);
  const themePreview = useVanillaStore(workspaceStore, (s) => s.themePreview);
  const globalHotkey = useVanillaStore(workspaceStore, (s) => s.globalHotkey);
  const contextCollapsed = useVanillaStore(workspaceStore, (s) => s.contextCollapsed);

  const detailTemplateName = useVanillaStore(chatSessionStore, (s) => s.detailTemplateName);
  const detailMessages = useVanillaStore(chatSessionStore, (s) => s.detailMessages);
  const detailConversationId = useVanillaStore(chatSessionStore, (s) => s.detailConversationId);
  const isMainStreaming = useVanillaStore(chatSessionStore, (s) => s.isMainStreaming);
  const isReviewStreaming = useVanillaStore(chatSessionStore, (s) => s.isReviewStreaming);

  const selectedModelId = useVanillaStore(modelCatalogStore, (s) => s.selectedModelId);
  const groupedOptions = useVanillaStore(modelCatalogStore, (s) => s.groupedOptions);
  const chatGptModels = useVanillaStore(modelCatalogStore, (s) => s.chatGptModels);

  const [isModelOpen, setIsModelOpen] = useState(false);
  const [focusedModelIndex, setFocusedModelIndex] = useState<number | null>(null);
  const modelWrapRef = useRef<HTMLDivElement>(null);
  const modelPillRef = useRef<HTMLButtonElement>(null);
  const modelDropdownRef = useRef<HTMLDivElement>(null);

  const flatModels = groupedOptions.flatMap((group) => group.items);
  const selectedModelLabel = modelCatalogStore.getState().resolveLabel(selectedModelId, 'Select Model');
  void chatGptModels;

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent): void => {
      if (!isModelOpen) return;
      const target = event.target as Node | null;
      if (target && modelWrapRef.current && !modelWrapRef.current.contains(target)) {
        setIsModelOpen(false);
        setFocusedModelIndex(null);
      }
    };
    document.addEventListener('click', handleOutsideClick);
    return () => document.removeEventListener('click', handleOutsideClick);
  }, [isModelOpen]);

  useLayoutEffect(() => {
    if (!isModelOpen || focusedModelIndex === null || !modelDropdownRef.current) {
      return;
    }
    const items = modelDropdownRef.current.querySelectorAll<HTMLButtonElement>('.model-dropdown-item');
    const targetItem = items[focusedModelIndex];
    if (targetItem) {
      targetItem.focus();
      targetItem.scrollIntoView({ block: 'nearest' });
    }
  }, [isModelOpen, focusedModelIndex]);

  const handleModelKeyDown = (event: KeyboardEvent): void => {
    const count = flatModels.length;
    if (event.key === 'Escape') {
      if (isModelOpen) {
        event.preventDefault();
        event.stopPropagation();
        setIsModelOpen(false);
        setFocusedModelIndex(null);
        modelPillRef.current?.focus();
      }
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      if (count === 0) return;
      event.preventDefault();
      const activeIdx = Math.max(0, flatModels.findIndex((item) => item.id === selectedModelId));
      let nextIdx = focusedModelIndex ?? activeIdx;
      if (!isModelOpen) {
        setIsModelOpen(true);
        nextIdx = event.key === 'Home' ? 0 : (event.key === 'End' ? count - 1 : activeIdx);
      } else if (event.key === 'ArrowDown') {
        nextIdx = (nextIdx + 1) % count;
      } else if (event.key === 'ArrowUp') {
        nextIdx = (nextIdx - 1 + count) % count;
      } else if (event.key === 'Home') {
        nextIdx = 0;
      } else if (event.key === 'End') {
        nextIdx = count - 1;
      }
      setFocusedModelIndex(nextIdx);
    }
  };

  const handleSelectModel = async (modelId: string, restoreFocus: boolean): Promise<void> => {
    setIsModelOpen(false);
    setFocusedModelIndex(null);
    await modelCatalogStore.getState().selectModel(modelId);
    if (restoreFocus) {
      modelPillRef.current?.focus();
    }
  };

  const isDark = theme === 'dark';
  const nextThemeLabel = isDark ? 'light' : 'dark';
  const canStartNewChat = detailMessages.length > 0 || isMainStreaming || isReviewStreaming || Boolean(detailConversationId);
  const toolParams = activeTool ? extractTemplateParameters(activeTool.prompt) : [];
  const hasParams = toolParams.length > 0;
  const activeTitle = detailTemplateName || activeTool?.name || 'Chat';
  const activeHotkey = getActiveToolHotkeyLabel(activeTool);
  const formattedGlobalHotkey = formatHotkeyForDisplay(globalHotkey || 'CommandOrControl+Space');

  return (
    <>
      <header className="menubar">
        <div className="menubar-left">
          <div className="active-chat-header" id="activeChatHeader">
            <button
              id="floatingNewChatBtn"
              className="header-icon-btn"
              type="button"
              disabled={!canStartNewChat}
              title={canStartNewChat ? 'Start New Chat' : 'New Chat (already in fresh conversation)'}
              aria-label="Start New Chat"
              onClick={onStartNewChat}
            >
              <svg width="18" height="16" viewBox="0 0 40 36" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path className="floating-icon-body" d="M16.1936 28.8237L22.5602 32.975V30C22.5602 28.9748 23.3848 28.1361 24.4109 28.136H25.6296C26.366 28.136 26.963 28.7366 26.963 29.4776C26.963 30.2186 26.366 30.8193 25.6296 30.8193H25.2269V33.7606C25.2268 35.4933 23.3528 36.5676 21.8715 35.684L14.8336 31.132C14.4906 30.9274 14.099 30.8193 13.7002 30.8193H7.01302C5.15196 30.8193 3.3676 30.0735 2.05266 28.7468C0.737834 27.4202 2.71267e-05 25.6214 0 23.747V7.07228C1.35634e-05 5.19784 0.737874 3.39941 2.05266 2.07277C3.36762 0.745984 5.15194 0 7.01302 0H31.8018C33.6629 0 35.4472 0.745983 36.7622 2.07277C38.0769 3.39941 38.8148 5.19784 38.8148 7.07228V15.8461C38.8148 16.5871 38.2179 17.1878 37.4815 17.1878C36.7451 17.1878 36.1481 16.5871 36.1481 15.8461V7.07228C36.1481 5.90699 35.6893 4.79013 34.8738 3.96735C34.0585 3.14475 32.9534 2.68333 31.8018 2.68333H19.4074H7.01302C5.86146 2.68333 4.7563 3.14475 3.94097 3.96735C3.12552 4.79013 2.66668 5.90699 2.66667 7.07228V23.747C2.66668 24.9123 3.12555 26.0292 3.94097 26.8519C4.75631 27.6746 5.86147 28.136 7.01302 28.136H13.7002C14.5775 28.136 15.4389 28.3735 16.1936 28.8237Z" fill="currentColor" />
                <path className="floating-icon-dots" d="M14.3704 15.2055C14.3704 16.6052 13.2428 17.7398 11.8519 17.7398C10.4609 17.7398 9.33333 16.6052 9.33333 15.2055C9.33333 13.8059 10.4609 12.6713 11.8519 12.6713C13.2428 12.6713 14.3704 13.8059 14.3704 15.2055Z" fill="currentColor" />
                <path className="floating-icon-dots" d="M21.7778 15.2055C21.7778 16.6052 20.6502 17.7398 19.2593 17.7398C17.8683 17.7398 16.7407 16.6052 16.7407 15.2055C16.7407 13.8059 17.8683 12.6713 19.2593 12.6713C20.6502 12.6713 21.7778 13.8059 21.7778 15.2055Z" fill="currentColor" />
                <path className="floating-icon-dots" d="M29.1852 15.2055C29.1852 16.6052 28.0576 17.7398 26.6667 17.7398C25.2757 17.7398 24.1481 16.6052 24.1481 15.2055C24.1481 13.8059 25.2757 12.6713 26.6667 12.6713C28.0576 12.6713 29.1852 13.8059 29.1852 15.2055Z" fill="currentColor" />
                <path className="floating-icon-accent" d="M31.1852 30.8583V26.0134H26.3704C25.634 26.0134 25.037 25.4127 25.037 24.6717C25.037 23.9308 25.634 23.3301 26.3704 23.3301H31.1852V18.4852C31.1852 17.7442 31.7821 17.1435 32.5185 17.1435C33.2549 17.1435 33.8519 17.7442 33.8519 18.4852V23.3301H38.6667C39.403 23.3301 40 23.9308 40 24.6717C40 25.4127 39.403 26.0134 38.6667 26.0134H33.8519V30.8583C33.8519 31.5993 33.2549 32.2 32.5185 32.2C31.7821 32.2 31.1852 31.5993 31.1852 30.8583Z" fill="var(--accent)" />
              </svg>
            </button>
            <button
              id="floatingActionParamsBtn"
              className="header-icon-btn"
              type="button"
              disabled={!hasParams}
              title={hasParams ? 'Action Parameters' : 'Action Parameters (none for this action)'}
              aria-label="Action Parameters"
              aria-expanded={isParamsOpen ? 'true' : 'false'}
              onClick={onToggleParamsPopover}
            >
              <span className="icon-enabled">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_param_active.svg" alt="" aria-hidden="true" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_params_active.svg" alt="" aria-hidden="true" />
              </span>
              <span className="icon-disabled">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_param_inactive.svg" alt="" aria-hidden="true" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_params_inactive.svg" alt="" aria-hidden="true" />
              </span>
            </button>
            <span className="active-chat-title" id="activeChatTitle">{activeTitle}</span>
            <span
              className={`action-hotkey-divider${!activeHotkey ? ' hidden' : ''}`}
              id="activeChatHotkeyDivider"
              hidden={!activeHotkey}
            >
              |
            </span>
            <span
              className={`action-hotkey-label${!activeHotkey ? ' hidden' : ''}`}
              id="activeChatHotkey"
              hidden={!activeHotkey}
            >
              {activeHotkey}
            </span>
          </div>
        </div>

        <div className="menubar-right">
          <span id="hotkeyChip" className="shortcut-chip">
            <svg className="shortcut-chip-icon" width="16" height="18" viewBox="0 0 16 20" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M13.9638 15.022V13.1987C13.9638 12.7775 14.3054 12.4353 14.7265 12.4351C15.1478 12.4351 15.4902 12.7774 15.4902 13.1987V15.022C15.4902 15.6712 15.2372 16.2967 14.7831 16.7603C14.3285 17.2243 13.7082 17.4878 13.0585 17.4878H11.2724C10.8511 17.4878 10.5097 17.1464 10.5097 16.7251C10.5098 16.3039 10.8511 15.9624 11.2724 15.9624H13.0585C13.2933 15.9624 13.5222 15.8675 13.6933 15.6929C13.8649 15.5177 13.9638 15.2766 13.9638 15.022ZM0.0399814 6.29248V4.46826C0.0400567 3.81906 0.292907 3.19352 0.747013 2.72998C1.20163 2.26604 1.82114 2.00247 2.47065 2.00244H4.25775C4.67886 2.0027 5.02045 2.34397 5.02045 2.76514C5.02045 3.1863 4.67886 3.52757 4.25775 3.52783H2.47065C2.23612 3.52786 2.00788 3.62299 1.83686 3.79736C1.66531 3.97248 1.56545 4.21372 1.56537 4.46826V6.29248C1.56516 6.71362 1.22387 7.05518 0.802677 7.05518C0.381484 7.05518 0.0401932 6.71362 0.0399814 6.29248Z" fill="#FF822E" />
              <path d="M13.9999 6.76508V4.51508C13.9999 4.32015 13.9219 4.13339 13.7841 3.99555C13.6462 3.85771 13.4595 3.77973 13.2645 3.77973H10.6112L11.5555 4.72406C11.8543 5.02281 11.8543 5.50734 11.5555 5.80609C11.2568 6.10485 10.7723 6.10485 10.4735 5.80609L8.22352 3.55609C7.92477 3.25734 7.92477 2.77281 8.22352 2.47406L10.4735 0.224063C10.7723 -0.0746878 11.2568 -0.0746878 11.5555 0.224063C11.8543 0.522814 11.8543 1.00734 11.5555 1.30609L10.6112 2.25043H13.2645C13.8652 2.25043 14.4413 2.48875 14.8661 2.91352C15.2909 3.33829 15.5292 3.91436 15.5292 4.51508V6.76508C15.5292 7.18758 15.187 7.52973 14.7645 7.52973C14.342 7.52973 13.9999 7.18758 13.9999 6.76508Z" fill="#FF822E" />
              <path d="M1.5293 12.7652V15.0152C1.5293 15.2101 1.60728 15.3969 1.74512 15.5347C1.88296 15.6726 2.06971 15.7505 2.26465 15.7505H4.91797L3.97363 14.8062C3.67488 14.5075 3.67488 14.0229 3.97363 13.7242C4.27238 13.4254 4.75691 13.4254 5.05566 13.7242L7.30566 15.9742C7.60441 16.2729 7.60441 16.7575 7.30566 17.0562L5.05566 19.3062C4.75691 19.605 4.27238 19.605 3.97363 19.3062C3.67488 19.0075 3.67488 18.5229 3.97363 18.2242L4.91797 17.2798H2.26465C1.66393 17.2798 1.08786 17.0415 0.663086 16.6168C0.238316 16.192 0 15.6159 0 15.0152V12.7652C0 12.3427 0.342151 12.0005 0.764648 12.0005C1.18715 12.0005 1.5293 12.3427 1.5293 12.7652Z" fill="#FF822E" />
            </svg>
            <span id="hotkeyChipText">{formattedGlobalHotkey}</span>
          </span>

          <div className="model-dropdown-wrap" ref={modelWrapRef}>
            <button
              ref={modelPillRef}
              className="model-pill"
              id="modelPill"
              type="button"
              aria-haspopup="listbox"
              aria-expanded={isModelOpen ? 'true' : 'false'}
              aria-controls="modelDropdown"
              aria-label="Select model"
              onClick={() => {
                setIsModelOpen((open) => !open);
                setFocusedModelIndex(null);
              }}
              onKeyDown={handleModelKeyDown}
            >
              <span id="modelPillText">{selectedModelLabel}</span>
              <span className="model-chevron" aria-hidden="true">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_model-chevron.svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_model-chevron.svg" alt="" />
              </span>
            </button>

            <div
              ref={modelDropdownRef}
              className={`model-dropdown${isModelOpen ? ' visible' : ''}`}
              id="modelDropdown"
              role="listbox"
              aria-label="Models"
              onKeyDown={handleModelKeyDown}
            >
              {groupedOptions.map((group) => (
                <div key={group.group ?? 'default'}>
                  {group.group ? (
                    <div className="model-dropdown-group-label">{group.group}</div>
                  ) : null}
                  {group.items.map((item) => {
                    const isActive = item.id === selectedModelId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={isActive ? 'true' : 'false'}
                        data-value={item.id}
                        className={`model-dropdown-item${isActive ? ' active' : ''}`}
                        onClick={() => {
                          const fromKeyboard = document.activeElement?.closest('#modelDropdown') !== null;
                          void handleSelectModel(item.id, fromKeyboard);
                        }}
                      >
                        <span className="model-dropdown-item-label">{item.label}</span>
                        {item.badge ? <span className="model-dropdown-item-badge">{item.badge}</span> : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <button
            id="themeToggleBtn"
            className="theme-toggle-btn"
            type="button"
            title={`Switch to ${nextThemeLabel} mode`}
            aria-label={`Switch to ${nextThemeLabel} mode`}
            aria-pressed={isDark ? 'true' : 'false'}
            data-theme-preview={themePreview ?? undefined}
            onPointerEnter={() => {
              workspaceStore.getState().setThemePreview(isDark ? 'light' : 'dark');
            }}
            onPointerLeave={() => {
              workspaceStore.getState().setThemePreview(null);
            }}
            onClick={() => void workspaceStore.getState().toggleTheme()}
          >
            <img className="theme-switcher-light" src="../../assets/icons/day/ic_theme-switcher.svg" alt="" aria-hidden="true" />
            <img className="theme-switcher-dark" src="../../assets/icons/night/ic_theme-switcher.svg" alt="" aria-hidden="true" />
            <img className="theme-switcher-preview-dark" src="../../assets/icons/day/ic_theme-switcher-hover.svg" alt="" aria-hidden="true" />
            <img className="theme-switcher-preview-light" src="../../assets/icons/night/ic_theme-switcher-hover.svg" alt="" aria-hidden="true" />
          </button>
        </div>
      </header>

      <section className="template-context-wrap" id="templateContextWrap">
        <span id="contextToolName" style={{ display: 'none' }} aria-hidden="true">{activeTitle}</span>
        <div id="contextCollapsedChips" style={{ display: 'none' }} aria-hidden="true" />
        <div id="contextMetaTags" style={{ display: 'none' }} aria-hidden="true" />

        <div
          className="template-context"
          id="templateContextPanel"
          data-collapsed={contextCollapsed ? 'true' : 'false'}
        >
          <div id="templateContextBody" className="template-context-body">
            <div id="contextPromptPreview" className="template-context-prompt">
              {activeTool?.prompt || ''}
            </div>
          </div>
          <div className="context-toggle-row">
            <button
              id="templateContextToggleBtn"
              className="context-toggle-btn"
              type="button"
              title={contextCollapsed ? 'Expand context' : 'Collapse context'}
              aria-label={contextCollapsed ? 'Expand context' : 'Collapse context'}
              onClick={() => workspaceStore.getState().toggleContextPanel(true)}
            >
              <svg width="16" height="11" viewBox="0 0 16 11" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M6.85444 9.56224C7.46037 10.2026 8.44279 10.2026 9.04872 9.56224C9.65466 8.92191 9.65466 7.88374 9.04872 7.24341L2.64873 0.480172C2.0428 -0.160153 1.06038 -0.160153 0.454451 0.480172C-0.151484 1.1205 -0.151484 2.15867 0.454451 2.799L6.85444 9.56224Z" fill="currentColor" />
                <path d="M9.12689 9.56224C8.52096 10.2026 7.53854 10.2026 6.93261 9.56224C6.32667 8.92191 6.32667 7.88374 6.93261 7.24341L13.3326 0.480172C13.9385 -0.160153 14.9209 -0.160153 15.5269 0.480172C16.1328 1.1205 16.1328 2.15867 15.5269 2.799L12.3269 6.18062L9.12689 9.56224Z" fill="currentColor" />
              </svg>
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
