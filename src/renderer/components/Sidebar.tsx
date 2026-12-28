import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { formatHotkeyForDisplay } from '../modules/utils.js';
import { useVanillaStore } from '../stores/use-store';
import type { ModelCatalogState, ModelCatalogStore } from '../stores/model-catalog-store';
import type { WorkspaceStore } from '../stores/workspace-store';
import {
  formatHistoryRailTimestamp,
  formatOneOffPreviewText,
  getConversationDisplayTitle,
  getConversationTimestamp,
  getOrderedToolsForSidebar,
  isChatTool,
  isConversationUntitledOneOff,
  resolveConversationActionLabel,
  type ConversationSummary,
  type NormalizedTemplate
} from '../stores/workspace-utils';

export interface SidebarProps {
  workspaceStore: WorkspaceStore;
  modelCatalogStore: ModelCatalogStore;
  onSelectTool: (tool: NormalizedTemplate) => void;
  onOpenHistoryConversation: (conversationId: string) => void;
  onOpenAddAction: () => void;
  onOpenEditAction: (tool: NormalizedTemplate) => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
}

/**
 * Format one template shortcut label for sidebar display.
 * @param {NormalizedTemplate} tool - Template record.
 * @returns {string}
 */
function formatToolShortcut(tool: NormalizedTemplate): string {
  const hotkey = String(tool.templateHotkey ?? tool.template_hotkey ?? '').trim();
  if (!hotkey) {
    return '';
  }
  const formatted = formatHotkeyForDisplay(hotkey).trim();
  return /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/.test(formatted) ? formatted : '';
}

const selectChatGptModels = (state: ModelCatalogState) => state.chatGptModels;

/**
 * Render the unified main-window sidebar containing Actions, Chats, inline search, and Settings.
 * @param {SidebarProps} props - Stores and interaction callbacks.
 * @returns {JSX.Element}
 */
export function Sidebar({
  workspaceStore,
  modelCatalogStore,
  onSelectTool,
  onOpenHistoryConversation,
  onOpenAddAction,
  onOpenEditAction,
  onOpenLibrary,
  onOpenSettings
}: SidebarProps): JSX.Element {
  const templates = useVanillaStore(workspaceStore, (s) => s.templates);
  const defaultTemplateId = useVanillaStore(workspaceStore, (s) => s.defaultTemplateId);
  const selectedToolId = useVanillaStore(workspaceStore, (s) => s.selectedToolId);
  const actionDisplayLimit = useVanillaStore(workspaceStore, (s) => s.actionDisplayLimit);
  const historyConversations = useVanillaStore(workspaceStore, (s) => s.historyConversations);
  const activeHistoryQuery = useVanillaStore(workspaceStore, (s) => s.activeHistoryQuery);
  const selectedHistoryConversationId = useVanillaStore(workspaceStore, (s) => s.selectedHistoryConversationId);
  const chatDisplayLimit = useVanillaStore(workspaceStore, (s) => s.chatDisplayLimit);
  const historyConversationsTotalCount = useVanillaStore(workspaceStore, (s) => s.historyConversationsTotalCount);
  const inlineSearchOpen = useVanillaStore(workspaceStore, (s) => s.inlineSearchOpen);
  const sidebarCollapsed = useVanillaStore(workspaceStore, (s) => s.sidebarCollapsed);
  const oneOffFolders = useVanillaStore(workspaceStore, (s) => s.oneOffFolders);
  const folderDisplayLimit = useVanillaStore(workspaceStore, (s) => s.folderDisplayLimit);
  const expandedFolderKeys = useVanillaStore(workspaceStore, (s) => s.expandedFolderKeys);
  const folderItemsByKey = useVanillaStore(workspaceStore, (s) => s.folderItemsByKey);
  const folderItemDisplayLimits = useVanillaStore(workspaceStore, (s) => s.folderItemDisplayLimits);
  const folderLoadingByKey = useVanillaStore(workspaceStore, (s) => s.folderLoadingByKey);
  useVanillaStore(modelCatalogStore, selectChatGptModels);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const wasSearchOpenRef = useRef(false);
  const toolsListRef = useRef<HTMLDivElement>(null);
  const historyListRef = useRef<HTMLDivElement>(null);
  const toolsPanelRef = useRef<HTMLElement>(null);
  const historyPanelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (inlineSearchOpen) {
      searchInputRef.current?.focus();
    } else if (wasSearchOpenRef.current) {
      searchTriggerRef.current?.focus();
    }
    wasSearchOpenRef.current = inlineSearchOpen;
  }, [inlineSearchOpen]);

  const orderedTools = getOrderedToolsForSidebar(templates, defaultTemplateId);
  const visibleTools = orderedTools.slice(0, actionDisplayLimit);
  const canExpandTools = actionDisplayLimit < orderedTools.length;
  const canCollapseTools = actionDisplayLimit > 7;

  const isSearching = activeHistoryQuery.trim().length > 0;
  const visibleChats = historyConversations.slice(0, chatDisplayLimit);
  const effectiveChatTotal = isSearching
    ? historyConversations.length
    : Math.max(historyConversationsTotalCount, historyConversations.length);
  const canExpandChats = chatDisplayLimit < effectiveChatTotal;
  const canCollapseChats = chatDisplayLimit > 10;

  const visibleFolders = oneOffFolders.slice(0, folderDisplayLimit);
  const canExpandFolders = folderDisplayLimit < oneOffFolders.length;
  const canCollapseFolders = folderDisplayLimit > 5;

  /**
   * Render one conversation row shared by normal chats, search matches, and folder child items.
   * @param {ConversationSummary} conversation - Conversation summary to display.
   * @param {{ title: string, metaPrefix?: string, extraClassName?: string }} options - Display overrides.
   * @returns {JSX.Element}
   */
  const renderConversationRow = (
    conversation: ConversationSummary,
    options: { title: string; metaPrefix?: string; extraClassName?: string }
  ): JSX.Element => {
    const isActive = conversation.id === selectedHistoryConversationId;
    const modelId = String(conversation.latest?.model || '').trim();
    const modelLabel = modelId
      ? modelCatalogStore.getState().resolveLabel(modelId, modelId)
      : 'Unknown model';
    const timeLabel = formatHistoryRailTimestamp(getConversationTimestamp(conversation.latest));
    const meta = [options.metaPrefix, modelLabel, timeLabel].filter(Boolean).join(' • ');
    const className = `history-item${options.extraClassName ? ` ${options.extraClassName}` : ''}${isActive ? ' is-active' : ''}`;

    return (
      <div
        key={conversation.id}
        className={className}
        data-conversation-id={conversation.id}
        onClick={() => onOpenHistoryConversation(conversation.id)}
      >
        <div className="history-item-top">
          <div className="history-item-title">{options.title}</div>
        </div>
        <div className="history-item-meta">{meta}</div>
        <button
          className="history-item-dismiss history-delete-btn"
          type="button"
          title="Delete chat"
          aria-label="Delete chat"
          data-conversation-delete-id={conversation.id}
          data-conversation-title={options.title}
          onClick={(event) => {
            event.stopPropagation();
            void workspaceStore.getState().deleteHistoryConversation(conversation.id);
          }}
        >
          <svg width="6" height="6" viewBox="0 0 6 6" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M5.0176 0.16856C5.24234 -0.0561765 5.60671 -0.0561758 5.83145 0.16856C6.05618 0.393297 6.05618 0.757668 5.83145 0.982404L0.982408 5.83145C0.757671 6.05618 0.393301 6.05618 0.168565 5.83145C-0.0561719 5.60671 -0.0561719 5.24234 0.168565 5.0176L5.0176 0.16856Z" fill="currentColor" />
            <path d="M5.83144 5.0176C6.05617 5.24233 6.05617 5.6067 5.83144 5.83144C5.6067 6.05618 5.24233 6.05618 5.01759 5.83144L0.168552 0.982397C-0.0561841 0.75766 -0.0561842 0.39329 0.168552 0.168553C0.393289 -0.0561842 0.757662 -0.0561842 0.982399 0.168553L5.83144 5.0176Z" fill="currentColor" />
          </svg>
        </button>
      </div>
    );
  };

  const handleToggleCollapse = (): void => {
    const toolsScroll = toolsListRef.current?.scrollTop ?? 0;
    const historyScroll = historyListRef.current?.scrollTop ?? 0;
    workspaceStore.getState().toggleSidebarCollapsed();
    const restore = (): void => {
      if (toolsListRef.current) toolsListRef.current.scrollTop = toolsScroll;
      if (historyListRef.current) historyListRef.current.scrollTop = historyScroll;
    };
    requestAnimationFrame(restore);
    setTimeout(restore, 260);
  };

  const handleHistoryScroll = (): void => {
    const el = historyListRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 20) {
      void workspaceStore.getState().loadMoreHistory();
    }
  };

  const handleSearchKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void workspaceStore.getState().closeInlineSearch();
    }
  };

  return (
    <aside className="sidebar" id="leftRail" data-collapsed={sidebarCollapsed ? 'true' : 'false'}>
      <button
        id="railToolsBtn"
        style={{ display: 'none' }}
        data-tab="tools"
        type="button"
        onClick={() => {
          workspaceStore.getState().setSidebarTab('tools');
          toolsPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }}
      />
      <button
        id="railHistoryBtn"
        style={{ display: 'none' }}
        data-tab="history"
        type="button"
        onClick={() => {
          workspaceStore.getState().setSidebarTab('history');
          historyPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }}
      />

      <div className="sidebar-header-tabs" id="sidebarHeaderTabs">
        <div className="sidebar-header-tabs-content">
          <button
            id="addTemplateBtn"
            className="tab-btn-new-action"
            type="button"
            onClick={onOpenAddAction}
          >
            New Action
          </button>
          <button
            id="catalogTemplateBtn"
            className="tab-btn-library"
            type="button"
            title="Browse action library"
            onClick={onOpenLibrary}
          >
            Library
          </button>
        </div>
        <button
          className="sidebar-collapse-toggle"
          id="sidebarCollapseToggle"
          type="button"
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={handleToggleCollapse}
        >
          <svg width="10" height="16" viewBox="0 0 10 16" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0.478209 9.13755C-0.159403 8.53091 -0.159403 7.54735 0.478209 6.94071C1.11582 6.33406 2.1496 6.33406 2.78721 6.94071L9.52179 13.3482C10.1594 13.9548 10.1594 14.9384 9.52179 15.545C8.88418 16.1517 7.8504 16.1517 7.21279 15.545L0.478209 9.13755Z" fill="currentColor" />
            <path d="M0.478209 6.86245C-0.159403 7.46909 -0.159403 8.45265 0.478209 9.05929C1.11582 9.66594 2.1496 9.66594 2.78721 9.05929L9.52179 2.65183C10.1594 2.04519 10.1594 1.06162 9.52179 0.454982C8.88418 -0.151661 7.8504 -0.151661 7.21279 0.454982L3.8455 3.65871L0.478209 6.86245Z" fill="currentColor" />
          </svg>
        </button>
      </div>

      <div className="sidebar-scroll-area" id="sidebarScrollArea">
        <section className="sidebar-section" id="toolsTabPanel" ref={toolsPanelRef}>
          <div className="sidebar-section-header">
            <div className="section-title-wrap">
              <span className="section-icon">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M4.25537 0.802533H2.46879C2.02662 0.802544 1.60244 0.981854 1.28957 1.30122C0.976679 1.62061 0.800768 2.05397 0.800768 2.50595V4.32949M11.3083 0.762695H13.0949C13.537 0.762706 13.9612 0.942016 14.2741 1.26138C14.587 1.58077 14.7629 2.01413 14.7629 2.46611V4.28965M4.21748 14.7229H2.4309C1.98873 14.7228 1.56455 14.5435 1.25168 14.2242C0.938789 13.9048 0.762878 13.4714 0.762878 13.0194V11.1959M11.2704 14.7627H13.057C13.4991 14.7627 13.9233 14.5834 14.2362 14.264C14.5491 13.9446 14.725 13.5113 14.725 13.0593V11.2357" stroke="#FF822E" strokeWidth="1.52575" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="section-title">Actions</span>
            </div>
          </div>

          <div id="toolsList" className="sidebar-list" ref={toolsListRef}>
            {visibleTools.length === 0 ? (
              <div className="history-item-meta" style={{ padding: '10px 12px' }}>No actions yet.</div>
            ) : (
              visibleTools.map((tool) => {
                const isActive = Number(tool.id) === Number(selectedToolId);
                const isPinned = defaultTemplateId !== null && Number(tool.id) === Number(defaultTemplateId);
                const isBuiltInChat = isChatTool(tool);
                const shortcutLabel = formatToolShortcut(tool);

                return (
                  <div
                    key={tool.id}
                    className={`tool-item${isActive ? ' is-active' : ''}${isPinned ? ' is-pinned' : ''}`}
                    data-tool-id={String(tool.id)}
                    onClick={() => onSelectTool(tool)}
                  >
                    <div className="tool-item-left">
                      <div className="tool-item-name">{tool.name}</div>
                    </div>
                    <div className="tool-item-right">
                      <span className="tool-item-actions">
                        <button
                          className="tool-item-icon-btn tool-edit-btn"
                          type="button"
                          title="Edit action"
                          aria-label="Edit action"
                          data-tool-edit-id={String(tool.id)}
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenEditAction(tool);
                          }}
                        >
                          <img className="theme-icon-light" src="../../assets/icons/day/ic_list-hover_edit.svg" alt="" aria-hidden="true" />
                          <img className="theme-icon-dark" src="../../assets/icons/night/ic_list-hover_edit.svg" alt="" aria-hidden="true" />
                        </button>
                        <button
                          className="tool-item-icon-btn tool-new-chat-btn"
                          type="button"
                          title="New chat with action"
                          aria-label="New chat with action"
                          data-tool-new-chat-id={String(tool.id)}
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectTool(tool);
                          }}
                        >
                          <img className="theme-icon-light" src="../../assets/icons/day/ic_list-hover_new_chat.svg" alt="" aria-hidden="true" />
                          <img className="theme-icon-dark" src="../../assets/icons/night/ic_list-hover_new_chat.svg" alt="" aria-hidden="true" />
                        </button>
                        <button
                          className={`tool-item-icon-btn tool-pin-btn${isPinned ? ' is-pinned' : ''}`}
                          type="button"
                          title={isPinned ? 'Unpin default' : 'Pin as default'}
                          aria-label={isPinned ? 'Unpin default' : 'Pin as default'}
                          data-tool-pin-id={String(tool.id)}
                          onClick={(event) => {
                            event.stopPropagation();
                            void workspaceStore.getState().toggleDefaultTemplate(tool.id);
                          }}
                        >
                          {isPinned ? (
                            <>
                              <img className="theme-icon-light" src="../../assets/icons/day/ic_list-hover_star-act.svg" alt="" aria-hidden="true" />
                              <img className="theme-icon-dark" src="../../assets/icons/night/ic_list-hover_star-act.svg" alt="" aria-hidden="true" />
                            </>
                          ) : (
                            <>
                              <img className="theme-icon-light" src="../../assets/icons/day/ic_list-hoiver_star-inact.svg" alt="" aria-hidden="true" />
                              <img className="theme-icon-dark" src="../../assets/icons/night/ic_list-hover_star-inact.svg" alt="" aria-hidden="true" />
                            </>
                          )}
                        </button>
                      </span>
                      {shortcutLabel ? (
                        <span className="tool-item-shortcut">{shortcutLabel}</span>
                      ) : null}
                    </div>
                    {!isBuiltInChat ? (
                      <button
                        className="tool-delete-btn"
                        type="button"
                        title="Delete action"
                        aria-label="Delete action"
                        data-tool-delete-id={String(tool.id)}
                        onClick={(event) => {
                          event.stopPropagation();
                          void workspaceStore.getState().deleteTool(tool.id);
                        }}
                      >
                        <svg width="6" height="6" viewBox="0 0 6 6" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M5.0176 0.16856C5.24234 -0.0561765 5.60671 -0.0561758 5.83145 0.16856C6.05618 0.393297 6.05618 0.757668 5.83145 0.982404L0.982408 5.83145C0.757671 6.05618 0.393301 6.05618 0.168565 5.83145C-0.0561719 5.60671 -0.0561719 5.24234 0.168565 5.0176L5.0176 0.16856Z" fill="currentColor" />
                          <path d="M5.83144 5.0176C6.05617 5.24233 6.05617 5.6067 5.83144 5.83144C5.6067 6.05618 5.24233 6.05618 5.01759 5.83144L0.168552 0.982397C-0.0561841 0.75766 -0.0561842 0.39329 0.168552 0.168553C0.393289 -0.0561842 0.757662 -0.0561842 0.982399 0.168553L5.83144 5.0176Z" fill="currentColor" />
                        </svg>
                      </button>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>

          <div
            id="toolsPaginationRow"
            className={`sidebar-pagination-row${!canExpandTools && !canCollapseTools ? ' hidden' : ''}`}
            hidden={!canExpandTools && !canCollapseTools}
          >
            <button
              id="toolsMoreBtn"
              className={`sidebar-more-link${!canExpandTools ? ' hidden' : ''}`}
              hidden={!canExpandTools}
              type="button"
              onClick={() => workspaceStore.getState().showMoreActions()}
            >
              more...
            </button>
            <span
              id="toolsPaginationDivider"
              className={`sidebar-pagination-divider${!canExpandTools || !canCollapseTools ? ' hidden' : ''}`}
              hidden={!canExpandTools || !canCollapseTools}
            >
              •
            </span>
            <button
              id="toolsLessBtn"
              className={`sidebar-less-link${!canCollapseTools ? ' hidden' : ''}`}
              hidden={!canCollapseTools}
              type="button"
              onClick={() => workspaceStore.getState().showLessActions()}
            >
              less...
            </button>
          </div>
        </section>

        <section className="sidebar-section" id="historyTabPanel" ref={historyPanelRef}>
          <div
            className={`sidebar-section-header chat-search-header${inlineSearchOpen ? ' is-searching' : ''}`}
            id="chatsHeaderWrap"
          >
            <div className="section-title-wrap">
              <span className="section-icon">
                <svg width="17" height="16" viewBox="0 0 17 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M0 9.93883V3.73478C4.62218e-06 2.73374 0.40497 1.78041 1.11479 1.08263C1.82352 0.38594 2.77801 8.27693e-06 3.76679 0V1.4083C3.13913 1.4083 2.53726 1.65348 2.09344 2.08977L2.01256 2.17345C1.61947 2.60022 1.40019 3.15633 1.40018 3.73478V9.93883L1.40309 10.0541C1.4321 10.6292 1.67733 11.1748 2.09344 11.5838C2.50954 11.9929 3.06458 12.2339 3.64955 12.2624L3.76679 12.2653H7.71132L11.6556 14.5918V12.2653H13.2335L13.3507 12.2624C13.8967 12.2358 14.4167 12.0241 14.8219 11.6634L14.9069 11.5838C15.3229 11.1748 15.5682 10.6291 15.5972 10.0541L15.6001 9.93883V3.73478C15.6001 3.15635 15.3808 2.60021 14.9877 2.17345L14.9069 2.08977C14.4908 1.68074 13.9357 1.43975 13.3507 1.41122L13.2335 1.4083V0C14.2223 3.3403e-05 15.1768 0.385942 15.8855 1.08263C16.5953 1.78041 17 2.73374 17 3.73478V9.93883C17 10.9399 16.5953 11.8932 15.8855 12.591C15.1768 13.2877 14.2223 13.6736 13.2335 13.6736H13.0558V14.5918C13.0558 15.0966 12.787 15.5628 12.3514 15.8137C11.916 16.0646 11.3804 16.0619 10.9475 15.8067L7.3308 13.6736H3.76679C2.77802 13.6736 1.82352 13.2877 1.11479 12.591C0.404973 11.8932 9.24414e-06 10.9399 0 9.93883ZM13.2335 0V1.4083H3.76679V0H13.2335Z" fill="#FF822E" />
                  <circle cx="8.5" cy="6.8" r="0.9" fill="#FF822E" />
                  <circle cx="12.1" cy="6.8" r="0.9" fill="#FF822E" />
                  <circle cx="4.9" cy="6.8" r="0.9" fill="#FF822E" />
                </svg>
              </span>
              <span className="section-title">Chats</span>
            </div>
            <button
              ref={searchTriggerRef}
              className="section-search-trigger"
              id="sidebarHistorySearchBtn"
              type="button"
              title="Search chats"
              aria-label="Search chats"
              aria-expanded={inlineSearchOpen ? 'true' : 'false'}
              aria-controls="chatSearchInlineWrap"
              onClick={() => workspaceStore.getState().openInlineSearch()}
            >
              <span className="search-icon-default">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_search.svg" alt="" aria-hidden="true" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_search.svg" alt="" aria-hidden="true" />
              </span>
              <span className="search-icon-hover">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_search-hover.svg" alt="" aria-hidden="true" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_search-hover.svg" alt="" aria-hidden="true" />
              </span>
            </button>
            <div
              className={`chat-search-bar-inline${!inlineSearchOpen ? ' hidden' : ''}`}
              id="chatSearchInlineWrap"
            >
              <input
                ref={searchInputRef}
                id="railHistorySearchInput"
                className="chat-search-input-inline"
                type="search"
                placeholder="Search chats..."
                aria-label="Search chats"
                value={activeHistoryQuery}
                onInput={(event) => {
                  const target = event.currentTarget as HTMLInputElement;
                  void workspaceStore.getState().refreshHistoryList(target.value);
                }}
                onKeyDown={handleSearchKeyDown}
              />
              <button
                id="chatSearchCloseBtn"
                className="chat-search-close-btn"
                type="button"
                title="Close search"
                aria-label="Close search"
                onClick={() => void workspaceStore.getState().closeInlineSearch()}
              >
                &#10005;
              </button>
            </div>
          </div>

          <div
            id="railHistoryList"
            className="sidebar-list"
            ref={historyListRef}
            onScroll={handleHistoryScroll}
          >
            {isSearching ? (
              visibleChats.length === 0 ? (
                <div className="history-item-meta" style={{ padding: '10px 12px' }}>No chats found.</div>
              ) : (
                visibleChats.map((conversation) => {
                  const isOneOff = isConversationUntitledOneOff(conversation.latest, templates);
                  const title = isOneOff
                    ? formatOneOffPreviewText(conversation.latest)
                    : getConversationDisplayTitle(conversation);
                  const actionLabel = isOneOff
                    ? resolveConversationActionLabel(conversation.latest, templates)
                    : undefined;
                  return renderConversationRow(conversation, {
                    title,
                    metaPrefix: actionLabel
                  });
                })
              )
            ) : (
              <>
                {oneOffFolders.length > 0 ? (
                  <div className="history-folders-group" id="actionHistoryFolders">
                    {visibleFolders.map((folder) => {
                      const isExpanded = expandedFolderKeys.includes(folder.folderKey);
                      const items = folderItemsByKey[folder.folderKey] || [];
                      const itemLimit = folderItemDisplayLimits[folder.folderKey] ?? 5;
                      const visibleItems = items.slice(0, itemLimit);
                      const isLoading = Boolean(folderLoadingByKey[folder.folderKey]);
                      const canExpandItems = itemLimit < folder.count;
                      const canCollapseItems = itemLimit > 5;

                      return (
                        <div
                          key={folder.folderKey}
                          className={`history-folder${isExpanded ? ' is-expanded' : ''}${folder.isDeletedGroup ? ' is-deleted-group' : ''}`}
                          data-folder-key={folder.folderKey}
                        >
                          <button
                            type="button"
                            className="history-folder-header"
                            aria-expanded={isExpanded ? 'true' : 'false'}
                            onClick={() => void workspaceStore.getState().toggleFolderExpanded(folder.folderKey)}
                          >
                            <svg
                              className="history-folder-chevron"
                              width="8"
                              height="8"
                              viewBox="0 0 8 8"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M2.5 1.5L5.5 4L2.5 6.5"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <svg
                              className="history-folder-icon"
                              width="13"
                              height="11"
                              viewBox="0 0 13 11"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M1 2C1 1.44772 1.44772 1 2 1H4.58579C4.851 1 5.10536 1.10536 5.29289 1.29289L6 2H11C11.5523 2 12 2.44772 12 3V9C12 9.55228 11.5523 10 11 10H2C1.44772 10 1 9.55228 1 9V2Z"
                                stroke="currentColor"
                                strokeWidth="1.2"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <span className="history-folder-name">{folder.name}</span>
                            <span className="history-folder-count">{folder.count}</span>
                          </button>

                          {isExpanded ? (
                            <div className="history-folder-items">
                              {isLoading && visibleItems.length === 0 ? (
                                <div className="history-item-meta history-folder-empty">Loading...</div>
                              ) : visibleItems.length === 0 ? (
                                <div className="history-item-meta history-folder-empty">No items.</div>
                              ) : (
                                visibleItems.map((conversation) => {
                                  const previewTitle = formatOneOffPreviewText(conversation.latest);
                                  const savedActionName = folder.isDeletedGroup
                                    ? String(conversation.latest?.template_name || '').trim()
                                    : undefined;
                                  return renderConversationRow(conversation, {
                                    title: previewTitle,
                                    metaPrefix: savedActionName,
                                    extraClassName: 'history-folder-item'
                                  });
                                })
                              )}

                              {canExpandItems || canCollapseItems ? (
                                <div className="sidebar-pagination-row history-folder-pagination">
                                  <button
                                    className={`sidebar-more-link${!canExpandItems ? ' hidden' : ''}`}
                                    hidden={!canExpandItems}
                                    type="button"
                                    onClick={() => void workspaceStore.getState().showMoreFolderItems(folder.folderKey)}
                                  >
                                    more...
                                  </button>
                                  <span
                                    className={`sidebar-pagination-divider${!canExpandItems || !canCollapseItems ? ' hidden' : ''}`}
                                    hidden={!canExpandItems || !canCollapseItems}
                                  >
                                    •
                                  </span>
                                  <button
                                    className={`sidebar-less-link${!canCollapseItems ? ' hidden' : ''}`}
                                    hidden={!canCollapseItems}
                                    type="button"
                                    onClick={() => workspaceStore.getState().showLessFolderItems(folder.folderKey)}
                                  >
                                    less...
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}

                    {canExpandFolders || canCollapseFolders ? (
                      <div className="sidebar-pagination-row history-folders-pagination" id="foldersPaginationRow">
                        <button
                          id="foldersMoreBtn"
                          className={`sidebar-more-link${!canExpandFolders ? ' hidden' : ''}`}
                          hidden={!canExpandFolders}
                          type="button"
                          onClick={() => workspaceStore.getState().showMoreFolders()}
                        >
                          more...
                        </button>
                        <span
                          id="foldersPaginationDivider"
                          className={`sidebar-pagination-divider${!canExpandFolders || !canCollapseFolders ? ' hidden' : ''}`}
                          hidden={!canExpandFolders || !canCollapseFolders}
                        >
                          •
                        </span>
                        <button
                          id="foldersLessBtn"
                          className={`sidebar-less-link${!canCollapseFolders ? ' hidden' : ''}`}
                          hidden={!canCollapseFolders}
                          type="button"
                          onClick={() => workspaceStore.getState().showLessFolders()}
                        >
                          less...
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {oneOffFolders.length > 0 && visibleChats.length > 0 ? (
                  <div className="history-folders-divider" aria-hidden="true" />
                ) : null}

                {visibleChats.length === 0 && oneOffFolders.length === 0 ? (
                  <div className="history-item-meta" style={{ padding: '10px 12px' }}>No chats found.</div>
                ) : (
                  visibleChats.map((conversation) => renderConversationRow(conversation, {
                    title: getConversationDisplayTitle(conversation)
                  }))
                )}
              </>
            )}
          </div>

          <div
            id="chatsPaginationRow"
            className={`sidebar-pagination-row${!canExpandChats && !canCollapseChats ? ' hidden' : ''}`}
            hidden={!canExpandChats && !canCollapseChats}
          >
            <button
              id="chatsMoreBtn"
              className={`sidebar-more-link${!canExpandChats ? ' hidden' : ''}`}
              hidden={!canExpandChats}
              type="button"
              onClick={() => void workspaceStore.getState().showMoreChats()}
            >
              more...
            </button>
            <span
              id="chatsPaginationDivider"
              className={`sidebar-pagination-divider${!canExpandChats || !canCollapseChats ? ' hidden' : ''}`}
              hidden={!canExpandChats || !canCollapseChats}
            >
              •
            </span>
            <button
              id="chatsLessBtn"
              className={`sidebar-less-link${!canCollapseChats ? ' hidden' : ''}`}
              hidden={!canCollapseChats}
              type="button"
              onClick={() => workspaceStore.getState().showLessChats()}
            >
              less...
            </button>
          </div>
        </section>
      </div>

      <div className="sidebar-bottom">
        <button
          id="settingsBtn"
          className="settings-btn"
          type="button"
          aria-label="Settings"
          title="Settings"
          onClick={onOpenSettings}
        >
          <span className="settings-btn-icon" aria-hidden="true">
            <span className="settings-icon-expanded">
              <span className="settings-icon-default">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_settings-entry.svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_settings-entry.svg" alt="" />
              </span>
              <span className="settings-icon-hover">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_settings-entry-hover.svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_settings-entry-hover.svg" alt="" />
              </span>
            </span>
            <span className="settings-icon-collapsed">
              <span className="settings-icon-default">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_settings-entry-collapsed.svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_settings-entry-collapsed.svg" alt="" />
              </span>
              <span className="settings-icon-hover">
                <img className="theme-icon-light" src="../../assets/icons/day/ic_settings-entry-collapsed-hover.svg" alt="" />
                <img className="theme-icon-dark" src="../../assets/icons/night/ic_settings-entry-collapsed-hover.svg" alt="" />
              </span>
            </span>
          </span>
          <span className="settings-btn-text">Settings</span>
        </button>
      </div>
    </aside>
  );
}
