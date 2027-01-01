import { Fragment, type JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  formatAttachmentTooltip,
  getAttachmentBadgeLabel,
  type StoredAttachmentMeta
} from '../../shared/attachments';
import { formatMediaDuration } from '../../shared/media';
import { renderMarkdownToSafeHtml } from '../modules/markdown.js';
import { parseRichMarkdownSegments } from '../modules/rich-markdown';
import { openProjectSupport } from '../modules/project-support.js';
import { formatHotkeyForDisplay } from '../modules/utils.js';
import {
  formatPerMessageUsageInline,
  formatPerMessageUsageTooltip
} from '../../shared/token-usage';
import type { ChatSessionStore } from '../stores/chat-session-store';
import type { ModelCatalogStore } from '../stores/model-catalog-store';
import { useVanillaStore } from '../stores/use-store';
import type { WorkspaceStore } from '../stores/workspace-store';
import { formatTimeLabel, type NormalizedTemplate } from '../stores/workspace-utils';
import { CodePreviewBlock, MermaidBlock } from './RichMarkdownBlocks';
import { ToolActivityPanel } from './ToolActivityPanel';
import { ToolApprovalCard } from './ToolApprovalCard';

export interface ChatStreamProps {
  workspaceStore: WorkspaceStore;
  chatSessionStore: ChatSessionStore;
  modelCatalogStore: ModelCatalogStore;
  activeTool: NormalizedTemplate | null;
}

/**
 * Split a formatted shortcut string into individual <kbd> key cap elements.
 * @param {string} hotkey - Raw accelerator string.
 * @returns {JSX.Element[]}
 */
function renderHotkeyHintParts(hotkey: string): JSX.Element[] {
  const formatted = formatHotkeyForDisplay(hotkey || 'CommandOrControl+Space');
  const parts = formatted.split('+').filter(Boolean);
  const nodes: JSX.Element[] = [];
  parts.forEach((part, idx) => {
    if (idx > 0) {
      nodes.push(<span key={`sep-${idx}`}>+</span>);
    }
    nodes.push(<kbd key={`kbd-${idx}`}>{part}</kbd>);
  });
  return nodes;
}

/**
 * Render sent attachment chips and optional image thumbnails inside a user message bubble.
 * @param {{ attachments?: StoredAttachmentMeta[] }} props - Sent attachments for the message.
 * @returns {JSX.Element | null}
 */
function UserAttachmentChips({ attachments }: { attachments?: StoredAttachmentMeta[] }): JSX.Element | null {
  const [previews, setPreviews] = useState<Record<string, string>>({});

  useEffect(() => {
    const list = Array.isArray(attachments) ? attachments : [];
    const missing = list.filter((att) => {
      const previewPath = att.thumbnailPath || (att.kind === 'image' || att.kind === 'gif' ? att.relativePath : '');
      return Boolean(
        (att.kind === 'image' || att.kind === 'gif' || att.kind === 'video')
        && !att.previewDataUrl
        && previewPath
        && !previews[previewPath]
      );
    });
    if (missing.length === 0 || !window.electronAPI?.readAttachmentPreview) {
      return undefined;
    }

    let cancelled = false;
    void Promise.all(
      missing.map(async (att) => {
        const previewPath = att.thumbnailPath || att.relativePath;
        const previewMime = att.thumbnailPath ? 'image/jpeg' : att.mimeType;
        try {
          const res = await window.electronAPI.readAttachmentPreview({
            relativePath: previewPath,
            mimeType: previewMime
          });
          if (!cancelled && res?.success && res.dataUrl) {
            setPreviews((prev) => ({ ...prev, [previewPath]: res.dataUrl as string }));
          }
        } catch {
          return;
        }
      })
    );

    return () => {
      cancelled = true;
    };
  }, [attachments, previews]);

  if (!Array.isArray(attachments) || attachments.length === 0) {
    return null;
  }

  return (
    <div className="chat-msg-attachments">
      {attachments.map((att, idx) => {
        const previewKey = att.thumbnailPath || att.relativePath;
        const thumbUrl = att.previewDataUrl || (previewKey ? previews[previewKey] : '');
        const badge = getAttachmentBadgeLabel(att.name, att.kind, att.mimeType);
        const durationLabel = typeof att.durationSec === 'number' && att.durationSec > 0
          ? formatMediaDuration(att.durationSec)
          : '';
        const tooltip = formatAttachmentTooltip(att);
        return (
          <div key={`${att.id || att.name}-${idx}`} className="chat-msg-attachment-chip" title={tooltip}>
            {thumbUrl ? (
              <img className="chat-msg-attachment-thumb" src={thumbUrl} alt={att.name} />
            ) : (
              <span className="chat-msg-attachment-badge">{badge}</span>
            )}
            <span className="chat-msg-attachment-name">{att.name}</span>
            {durationLabel ? <span className="chat-msg-attachment-meta">{durationLabel}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Render the chat transcript area, empty state, inline message editor, and message action toolbars.
 * @param {ChatStreamProps} props - Store props.
 * @returns {JSX.Element}
 */
export function ChatStream({
  workspaceStore,
  chatSessionStore,
  modelCatalogStore,
  activeTool
}: ChatStreamProps): JSX.Element {
  const globalHotkey = useVanillaStore(workspaceStore, (s) => s.globalHotkey);
  const theme = useVanillaStore(workspaceStore, (s) => s.theme);
  const showPerMessageUsage = useVanillaStore(workspaceStore, (s) => s.usageDisplaySettings.showPerMessageUsage);
  const detailConversationId = useVanillaStore(chatSessionStore, (s) => s.detailConversationId);
  const detailMessages = useVanillaStore(chatSessionStore, (s) => s.detailMessages);
  const pendingRequestMessages = useVanillaStore(chatSessionStore, (s) => s.pendingRequestMessages);
  const pendingAssistantText = useVanillaStore(chatSessionStore, (s) => s.pendingAssistantText);
  const pendingStatusText = useVanillaStore(chatSessionStore, (s) => s.pendingStatusText);
  const pendingToolActivity = useVanillaStore(chatSessionStore, (s) => s.pendingToolActivity);
  const pendingApprovalQueue = useVanillaStore(chatSessionStore, (s) => s.pendingApprovalQueue);
  const resolvingApprovalIds = useVanillaStore(chatSessionStore, (s) => s.resolvingApprovalIds);
  const isMainStreaming = useVanillaStore(chatSessionStore, (s) => s.isMainStreaming);
  const isReviewStreaming = useVanillaStore(chatSessionStore, (s) => s.isReviewStreaming);
  const activeMessageEditId = useVanillaStore(chatSessionStore, (s) => s.activeMessageEditId);
  const activeMessageEditDraft = useVanillaStore(chatSessionStore, (s) => s.activeMessageEditDraft);
  const selectedModelId = useVanillaStore(modelCatalogStore, (s) => s.selectedModelId);

  const containerRef = useRef<HTMLElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  void detailMessages;
  void pendingRequestMessages;
  void pendingAssistantText;
  void pendingStatusText;
  void isMainStreaming;
  void isReviewStreaming;

  const isStreaming = isMainStreaming || isReviewStreaming;
  const messages = chatSessionStore.getState().getDisplayMessages();
  const hasMessages = messages.length > 0 || pendingToolActivity.length > 0 || pendingApprovalQueue.length > 0;
  const activeApprovalRequest = pendingApprovalQueue.length > 0 ? pendingApprovalQueue[0] : null;
  let lastAssistantMessageId = '';
  for (let i = detailMessages.length - 1; i >= 0; i -= 1) {
    if (detailMessages[i].role === 'assistant') {
      lastAssistantMessageId = detailMessages[i].id;
      break;
    }
  }

  useEffect(() => {
    if (containerRef.current && hasMessages) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [hasMessages, messages.length, pendingAssistantText, pendingStatusText, pendingToolActivity.length, pendingApprovalQueue.length]);

  useEffect(() => {
    if (!activeMessageEditId) {
      return;
    }
    requestAnimationFrame(() => {
      const textarea = editorRef.current;
      if (textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = `${textarea.scrollHeight}px`;
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      }
    });
  }, [activeMessageEditId]);

  const handleMarkdownClick = (event: MouseEvent): void => {
    const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]');
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    const href = anchor.getAttribute('href') || '';
    if (href) {
      void window.electronAPI?.openExternalUrl?.(href);
    }
  };

  return (
    <section id="chatContainer" className="chat-container" aria-label="Chat messages" ref={containerRef}>
      <div id="emptyState" className="empty-state" hidden={hasMessages}>
        <div className="empty-state-icon">
          <svg width="61" height="62" viewBox="0 0 61 62" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M56.8663 0.00603438C59.0573 -0.117849 60.8437 1.68249 60.7185 3.86133C60.1953 12.9677 56.6408 26.7977 41.186 37.1441C41.1764 37.1505 41.1666 37.1568 41.1568 37.163C37.0761 39.7382 32.7472 41.8992 28.2355 43.6137C27.7604 43.7942 27.2235 43.6794 26.864 43.3205L17.3459 33.8171C16.9851 33.4568 16.8706 32.918 17.0542 32.4425C18.7737 27.9883 20.939 23.7186 23.517 19.6984C27.33 13.6156 32.6371 8.60696 38.9346 5.14866C44.4618 2.1134 50.5906 0.360881 56.8663 0.00603438ZM57.0123 2.57903C51.1209 2.91214 45.3674 4.55744 40.1786 7.40685C34.2629 10.6555 29.278 15.3613 25.698 21.0765C25.6956 21.0804 25.6931 21.0843 25.6906 21.0881C23.3568 24.7277 21.374 28.5794 19.7685 32.5915L28.0941 40.9042C32.1605 39.3032 36.0678 37.3242 39.7644 34.9927C54.3445 25.224 57.6499 12.27 58.1415 3.71368C58.1789 3.06296 57.6553 2.54267 57.0123 2.57903Z" fill="var(--rocket-body)" />
            <path d="M24.4884 19.1099C24.9789 19.0659 25.4519 19.3044 25.7074 19.7249C25.9628 20.1453 25.9562 20.674 25.6906 21.0881C23.9865 23.7442 20.6005 30.426 19.4625 33.3699C19.2625 33.8874 18.7532 34.219 18.1983 34.1931L8.46207 33.7399C6.92255 33.6682 5.70799 32.2284 6.13249 30.6226C6.41755 29.5443 6.89509 28.0018 7.6092 26.5152C8.30871 25.059 9.31046 23.4947 10.7223 22.5512L10.7239 22.5502C11.7749 21.8503 13.1899 21.3089 14.6305 20.8834C16.0923 20.4517 17.6766 20.1121 19.1264 19.8517C20.5793 19.5907 21.9162 19.4058 22.889 19.286C23.3759 19.2261 23.7731 19.1822 24.0497 19.1533C24.1881 19.1389 24.2964 19.128 24.3707 19.1208C24.4079 19.1172 24.4367 19.1145 24.4564 19.1127C24.4663 19.1118 24.4739 19.1111 24.4793 19.1106C24.4819 19.1104 24.4855 19.11 24.4855 19.11L24.4884 19.1099ZM41.153 34.9821C41.5738 35.2456 41.8057 35.7268 41.7496 36.2196L40.4673 36.0738C41.7496 36.2196 41.7496 36.2196 41.7496 36.2196L41.7494 36.2206L41.7493 36.2225C41.7493 36.2225 41.7488 36.226 41.7485 36.2286C41.7479 36.2339 41.7471 36.2415 41.746 36.2513C41.7437 36.2709 41.7403 36.2993 41.7359 36.3361C41.727 36.4098 41.7137 36.517 41.6961 36.6541C41.6609 36.9282 41.6082 37.3219 41.5375 37.8046C41.3962 38.7691 41.1826 40.0945 40.8928 41.5356C40.6037 42.9738 40.2351 44.5449 39.7817 45.9952C39.3485 47.3807 38.8132 48.7383 38.1478 49.7684L38.0829 49.867L38.0819 49.8686C37.1381 51.2765 35.5741 52.276 34.1174 52.9742C32.6305 53.6869 31.0873 54.1639 30.0065 54.4491C28.3919 54.8751 26.947 53.6524 26.8836 52.1093L26.487 42.4622C26.4643 41.9087 26.7985 41.4025 27.317 41.2052C30.3014 40.0696 37.0792 36.6884 39.7775 34.9846L39.8173 34.9606C40.2307 34.7199 40.7454 34.7269 41.153 34.9821ZM22.1704 21.9792C21.4042 22.0852 20.5177 22.2204 19.5835 22.3882C18.1867 22.6391 16.7021 22.959 15.3626 23.3546C14.0017 23.7565 12.8824 24.2106 12.1562 24.6942C11.3209 25.2532 10.5675 26.3162 9.93654 27.6297C9.34243 28.8665 8.92301 30.1842 8.65783 31.169L17.4067 31.5762C18.4971 28.9959 20.5359 24.9056 22.1704 21.9792ZM38.8147 38.5231C35.8447 40.1545 31.7088 42.183 29.1034 43.2662L29.4593 51.9274C30.446 51.6621 31.7639 51.2436 33.0004 50.6509C34.3139 50.0213 35.3765 49.2698 35.9356 48.4369L36.0272 48.295C36.4839 47.5626 36.9208 46.4974 37.3178 45.2273C37.735 43.8928 38.083 42.416 38.362 41.0283C38.5434 40.1262 38.6939 39.269 38.8147 38.5231Z" fill="var(--rocket-body)" />
            <path d="M45.779 15.1698C43.1156 12.5105 39.1421 11.9623 35.9383 13.5182C35.8445 13.5638 35.7513 13.6111 35.6588 13.6603C35.0297 13.9948 34.7914 14.7753 35.1265 15.4034C35.4615 16.0315 36.2432 16.2695 36.8723 15.9349C36.9368 15.9006 37.0019 15.8675 37.0673 15.8357C39.3119 14.7457 42.0924 15.1336 43.9539 16.9922C45.8152 18.8507 46.2037 21.6268 45.112 23.868C45.0801 23.9333 45.047 23.9983 45.0126 24.0627C44.6775 24.6908 44.9158 25.4713 45.5449 25.8058C46.174 26.1404 46.9557 25.9024 47.2908 25.2743C47.34 25.182 47.3874 25.0889 47.4331 24.9952C48.9913 21.7964 48.4424 17.8292 45.779 15.1698Z" fill="var(--rocket-body)" />
            <path d="M33.6456 27.2846C30.9821 24.6253 30.4331 20.658 31.9914 17.4591C32.037 17.3654 32.0844 17.2723 32.1336 17.18C32.4687 16.5519 33.2504 16.3139 33.8795 16.6485C34.5086 16.983 34.7469 17.7635 34.4118 18.3916C34.3775 18.456 34.3443 18.521 34.3125 18.5863C33.2207 20.8275 33.6093 23.6037 35.4707 25.4623C37.3321 27.3207 40.1125 27.7086 42.3571 26.6186C42.4226 26.5868 42.4876 26.5537 42.5521 26.5194C43.1812 26.1848 43.9629 26.4228 44.298 27.0509C44.6331 27.679 44.3947 28.4595 43.7656 28.794C43.6732 28.8432 43.5799 28.8905 43.4861 28.9361C40.2823 30.492 36.309 29.9439 33.6456 27.2846Z" fill="var(--rocket-body)" />
            <path d="M36.8601 18.4561C35.3203 19.9935 35.3318 22.4977 36.8857 24.0492C38.4397 25.6008 40.9477 25.6122 42.4875 24.0748C44.0273 22.5373 44.0159 20.0332 42.4619 18.4816C40.908 16.9301 38.4 16.9186 36.8601 18.4561Z" fill="var(--accent)" />
            <path d="M2.20316 60.6524C1.69916 61.1556 0.882007 61.1556 0.378003 60.6524C-0.126001 60.1492 -0.126001 59.3333 0.378003 58.8301L16.9565 42.2771C17.4605 41.7739 18.2777 41.7739 18.7817 42.2771C19.2857 42.7803 19.2857 43.5962 18.7817 44.0994L2.20316 60.6524Z" fill="var(--rocket-body)" />
            <path d="M7.62552 47.648C7.12152 48.1512 6.30437 48.1512 5.80036 47.648C5.29636 47.1448 5.29636 46.3289 5.80036 45.8256L13.002 38.6324C13.506 38.1292 14.3232 38.1292 14.8272 38.6324C15.3312 39.1356 15.3312 39.9515 14.8272 40.4548L7.62552 47.648Z" fill="var(--rocket-body)" />
            <path d="M11.8242 58.1828C11.3202 58.686 10.503 58.686 9.99903 58.1828C9.49502 57.6795 9.49502 56.8636 9.99903 56.3604L20.4548 46.0737C20.9588 45.5704 21.7759 45.5704 22.2799 46.0737C22.7839 46.5769 22.7839 47.3928 22.2799 47.896L11.8242 58.1828Z" fill="var(--rocket-body)" />
          </svg>
        </div>
        <div className="empty-state-title">Run an action from anywhere</div>
        <div className="empty-state-desc">
          Press <span id="emptyStateHotkeyHint">{renderHotkeyHintParts(globalHotkey)}</span> to open actions globally, or pick an action from the sidebar to begin here.
        </div>
      </div>

      <div id="chatMessages" className="chat-messages" hidden={!hasMessages} onClick={handleMarkdownClick}>
        {messages.map((message, index) => {
          const previous = index > 0 ? messages[index - 1] : null;
          const showTurnSeparator = previous?.role === 'assistant' && message.role === 'user';
          const isStatus = message.role === 'status';
          const isAssistant = message.role === 'assistant';
          const isEditing = !isStatus && activeMessageEditId === message.id;
          const roleClass = isStatus ? 'status' : (isAssistant ? 'assistant' : 'user');
          const toggleLabel = isEditing ? 'Read mode' : 'Edit mode';

          return (
            <Fragment key={message.id}>
              {showTurnSeparator ? <div className="chat-turn-separator" /> : null}
              <div className={`chat-msg ${roleClass}`}>
                <div className="chat-msg-body">
                  {isStatus ? (
                    <div className="chat-msg-content chat-msg-status">{message.content}</div>
                  ) : isEditing ? (
                    <textarea
                      ref={editorRef}
                      className="chat-msg-editor"
                      rows={3}
                      data-message-id={message.id}
                      value={activeMessageEditDraft}
                      onInput={(event) => {
                        const target = event.currentTarget as HTMLTextAreaElement;
                        chatSessionStore.getState().setActiveMessageEditDraft(target.value);
                        target.style.height = 'auto';
                        target.style.height = `${target.scrollHeight}px`;
                      }}
                    />
                  ) : isAssistant ? (
                    <>
                      {message.id === 'stream-assistant' && pendingToolActivity.length > 0 ? (
                        <ToolActivityPanel entries={pendingToolActivity} isLive />
                      ) : (message.toolActivity && message.toolActivity.length > 0 ? (
                        <ToolActivityPanel entries={message.toolActivity} />
                      ) : null)}
                      <div className="chat-msg-content">
                        {parseRichMarkdownSegments(message.content).map((segment, segmentIndex) => {
                          if (segment.type === 'mermaid') {
                            return (
                              <MermaidBlock
                                key={`seg-mermaid-${segmentIndex}`}
                                code={segment.code}
                                isComplete={segment.isComplete}
                                theme={theme}
                              />
                            );
                          }
                          if (segment.type === 'code-preview') {
                            return (
                              <CodePreviewBlock
                                key={`seg-preview-${segmentIndex}`}
                                language={segment.language}
                                code={segment.code}
                                isComplete={segment.isComplete}
                                theme={theme}
                              />
                            );
                          }
                          return (
                            <div
                              key={`seg-md-${segmentIndex}`}
                              className="chat-msg-markdown-segment"
                              dangerouslySetInnerHTML={{ __html: renderMarkdownToSafeHtml(segment.content) }}
                            />
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <>
                      <UserAttachmentChips attachments={message.attachments} />
                      {message.content ? (
                        <div
                          className="chat-msg-content"
                          dangerouslySetInnerHTML={{ __html: renderMarkdownToSafeHtml(message.content) }}
                        />
                      ) : null}
                    </>
                  )}
                </div>

                {!isStatus ? (
                  <div className="chat-msg-toolbar">
                    <button
                      className="msg-toolbar-btn msg-edit-btn"
                      type="button"
                      data-message-id={message.id}
                      title={toggleLabel}
                      aria-label={toggleLabel}
                      onClick={() => {
                        chatSessionStore.getState().toggleMessageEdit(message.id, undefined, {
                          activeTool,
                          selectedModelId
                        });
                      }}
                    >
                      {isEditing ? (
                        <svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M12.7 4.2C13.1 3.8 13.7 3.8 14 4.2C14.4 4.6 14.4 5.2 14 5.6L6.5 13.1C6.1 13.5 5.5 13.5 5.1 13.1L1 9C0.6 8.6 0.6 8 1 7.6C1.4 7.2 2 7.2 2.4 7.6L5.8 11L12.7 4.2Z" fill="currentColor" />
                        </svg>
                      ) : (
                        <svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M0 12.8525V5.44141C0 4.87197 0.226256 4.3255 0.628906 3.92285C1.03154 3.52028 1.57809 3.29395 2.14746 3.29395H2.9707C3.2467 3.29402 3.47057 3.51796 3.4707 3.79395C3.4707 4.07004 3.24679 4.29387 2.9707 4.29395H2.14746C1.8433 4.29395 1.55104 4.41485 1.33594 4.62988C1.12082 4.845 1 5.13719 1 5.44141V12.8525C1 13.1568 1.12082 13.4489 1.33594 13.6641C1.55105 13.8792 1.84325 14 2.14746 14H9.55859C9.86281 14 10.155 13.8792 10.3701 13.6641C10.5852 13.449 10.7061 13.1567 10.7061 12.8525V12.0293C10.7061 11.7532 10.93 11.5293 11.2061 11.5293C11.482 11.5294 11.706 11.7533 11.7061 12.0293V12.8525C11.7061 13.4219 11.4797 13.9685 11.0771 14.3711C10.6745 14.7737 10.128 15 9.55859 15H2.14746C1.57803 15 1.03156 14.7737 0.628906 14.3711C0.226257 13.9684 0 13.422 0 12.8525ZM14 2.22949C14 1.90341 13.8702 1.59093 13.6396 1.36035C13.4091 1.12978 13.0966 1 12.7705 1C12.4444 1 12.1319 1.12978 11.9014 1.36035H11.9004L11.0996 2.15723L12.8418 3.89941L13.6396 3.09961V3.09863C13.8702 2.86806 14 2.55557 14 2.22949ZM5.11719 8.11914V9.88281H6.87988L12.1357 4.6084L10.3906 2.86328L5.11719 8.11914ZM15 2.22949C15 2.82056 14.7645 3.38662 14.3467 3.80469L13.2764 4.87988C13.2565 4.91199 13.2339 4.94381 13.2061 4.97168C13.1786 4.99911 13.1478 5.02131 13.1162 5.04102L7.44238 10.7354C7.34857 10.8295 7.22079 10.8828 7.08789 10.8828H4.61719C4.34139 10.8826 4.11743 10.6586 4.11719 10.3828V7.91211C4.11719 7.7792 4.17051 7.65143 4.26465 7.55762L9.95801 1.88281C9.97768 1.8513 10.001 1.82136 10.0283 1.79395C10.0561 1.76615 10.0871 1.74254 10.1191 1.72266L11.1943 0.652344C11.6124 0.234538 12.1794 7.57397e-07 12.7705 0C13.3618 0 13.9286 0.23521 14.3467 0.65332C14.7648 1.07143 15 1.6382 15 2.22949Z" fill="currentColor" />
                        </svg>
                      )}
                    </button>
                    <button
                      className="msg-toolbar-btn msg-copy-btn"
                      type="button"
                      data-message-id={message.id}
                      title="Copy message"
                      aria-label="Copy message"
                      onClick={() => void chatSessionStore.getState().copyMessage(message.id)}
                    >
                      <svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M14 6.09961C13.9998 5.60273 13.5965 5.2002 13.0996 5.2002H6.09961C5.60286 5.20041 5.20041 5.60286 5.2002 6.09961V13.0996C5.2002 13.5965 5.60273 13.9998 6.09961 14H13.0996C13.5967 14 14 13.5967 14 13.0996V6.09961ZM9.7998 1.90039C9.7998 1.40666 9.39407 1.00021 8.90039 1H1.90039C1.40653 1 1 1.40653 1 1.90039V8.90039C1.00021 9.39407 1.40666 9.7998 1.90039 9.7998C2.17629 9.80002 2.40029 10.0239 2.40039 10.2998C2.40039 10.5758 2.17635 10.7996 1.90039 10.7998C0.854379 10.7998 0.000212727 9.94635 0 8.90039V1.90039C0 0.854248 0.854248 0 1.90039 0H8.90039C9.94635 0.000212727 10.7998 0.854379 10.7998 1.90039C10.7996 2.17635 10.5758 2.40039 10.2998 2.40039C10.0239 2.40029 9.80002 2.17629 9.7998 1.90039ZM15 13.0996C15 14.149 14.149 15 13.0996 15H6.09961C5.05045 14.9998 4.2002 14.1488 4.2002 13.0996V6.09961C4.20041 5.05058 5.05058 4.20041 6.09961 4.2002H13.0996C14.1488 4.2002 14.9998 5.05045 15 6.09961V13.0996Z" fill="currentColor" />
                      </svg>
                    </button>
                    {message.id !== 'pending-user' && message.id !== 'stream-assistant' ? (
                      <button
                        className="msg-toolbar-btn msg-quote-btn"
                        type="button"
                        data-message-id={message.id}
                        title="Quote into composer"
                        aria-label="Quote into composer"
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        onClick={(event) => {
                          const msgEl = (event.currentTarget as HTMLElement).closest('.chat-msg');
                          const selection = window.getSelection();
                          let selectedText = '';
                          if (selection && !selection.isCollapsed && msgEl && selection.rangeCount > 0) {
                            const range = selection.getRangeAt(0);
                            if (msgEl.contains(range.commonAncestorContainer)) {
                              selectedText = selection.toString().trim();
                            }
                          }
                          chatSessionStore.getState().quoteMessage(message.id, selectedText);
                        }}
                      >
                        <svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M6.2 3.2C6.2 2.65 5.75 2.2 5.2 2.2H2.5C1.67 2.2 1 2.87 1 3.7V6.4C1 7.23 1.67 7.9 2.5 7.9H4.7V8.6C4.7 9.82 3.72 10.8 2.5 10.8H2.1C1.71 10.8 1.4 11.11 1.4 11.5C1.4 11.89 1.71 12.2 2.1 12.2H2.5C4.49 12.2 6.1 10.59 6.1 8.6V3.2H6.2ZM14 3.2C14 2.65 13.55 2.2 13 2.2H10.3C9.47 2.2 8.8 2.87 8.8 3.7V6.4C8.8 7.23 9.47 7.9 10.3 7.9H12.5V8.6C12.5 9.82 11.52 10.8 10.3 10.8H9.9C9.51 10.8 9.2 11.11 9.2 11.5C9.2 11.89 9.51 12.2 9.9 12.2H10.3C12.29 12.2 13.9 10.59 13.9 8.6V3.2H14Z" fill="currentColor" />
                        </svg>
                      </button>
                    ) : null}
                    {isAssistant && !isStreaming && message.id === lastAssistantMessageId ? (
                      <button
                        className="msg-toolbar-btn msg-regenerate-btn"
                        type="button"
                        data-message-id={message.id}
                        title="Regenerate response"
                        aria-label="Regenerate response"
                        onClick={() => void chatSessionStore.getState().regenerateLatestTurn(activeTool, selectedModelId)}
                      >
                        <svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M12.3 4.2A5.5 5.5 0 0 0 2.5 5.9a.7.7 0 0 1-1.36-.34 6.9 6.9 0 0 1 12.14-2.46V1.8a.7.7 0 0 1 1.4 0v3.3a.7.7 0 0 1-.7.7h-3.3a.7.7 0 1 1 0-1.4h1.62ZM2.7 10.8a5.5 5.5 0 0 0 9.8-1.7.7.7 0 0 1 1.36.34 6.9 6.9 0 0 1-12.14 2.46v1.3a.7.7 0 0 1-1.4 0V9.9a.7.7 0 0 1 .7-.7h3.3a.7.7 0 0 1 0 1.4H2.7Z" fill="currentColor" />
                        </svg>
                      </button>
                    ) : null}
                    {isAssistant && !isStreaming && Boolean(detailConversationId) && typeof message.turnIndex === 'number' ? (
                      <button
                        className="msg-toolbar-btn msg-fork-btn"
                        type="button"
                        data-message-id={message.id}
                        title="Branch conversation from here"
                        aria-label="Branch conversation from here"
                        onClick={() => void chatSessionStore.getState().forkConversationAtTurn(message.turnIndex as number)}
                      >
                        <svg width="13" height="13" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path d="M4.5 1.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM10.5 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM4.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM5.2 5.4V9.6a.7.7 0 0 1-1.4 0V5.4a.7.7 0 0 1 1.4 0ZM9.8 7.35V6.9a.7.7 0 0 1 1.4 0v.45a2.15 2.15 0 0 1-2.15 2.15H5.2v-1.4h3.85a.75.75 0 0 0 .75-.75Z" fill="currentColor" />
                        </svg>
                      </button>
                    ) : null}
                    <span className="msg-toolbar-time">{formatTimeLabel(message.timestampIso)}</span>
                    {isAssistant && showPerMessageUsage && message.usage ? (
                      <span
                        className="msg-toolbar-usage"
                        title={formatPerMessageUsageTooltip(message.usage)}
                      >
                        {formatPerMessageUsageInline(message.usage)}
                      </span>
                    ) : null}
                    {isAssistant ? (
                      <button
                        className="msg-support-btn"
                        type="button"
                        title="Sponsor the Development"
                        onClick={() => void openProjectSupport()}
                      >
                        Support the Project
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Fragment>
          );
        })}

        {activeApprovalRequest ? (
          <ToolApprovalCard
            key={activeApprovalRequest.requestId}
            request={activeApprovalRequest}
            queuedCount={pendingApprovalQueue.length}
            isResolving={Boolean(resolvingApprovalIds[activeApprovalRequest.requestId])}
            onResolve={(decision) => {
              void chatSessionStore.getState().resolveToolApproval(decision);
            }}
          />
        ) : null}
      </div>
    </section>
  );
}
