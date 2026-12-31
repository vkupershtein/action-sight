import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { showNotification } from '../modules/notifications.js';
import type { ChatSessionStore } from '../stores/chat-session-store';
import type { ModelCatalogStore } from '../stores/model-catalog-store';
import { useVanillaStore } from '../stores/use-store';
import {
  formatAttachmentTooltip,
  getAttachmentBadgeLabel
} from '../../shared/attachments';
import {
  formatMediaDuration,
  resolveVideoDeliveryMode
} from '../../shared/media';
import {
  extractTemplateParameters,
  getTemplateParams,
  type NormalizedTemplate
} from '../stores/workspace-utils';
import type { ReasoningEffort } from '../../types/electron-api';

export interface ComposerAreaProps {
  chatSessionStore: ChatSessionStore;
  modelCatalogStore: ModelCatalogStore;
  activeTool: NormalizedTemplate | null;
  isParamsOpen: boolean;
  onCloseParamsPopover: () => void;
}

const EFFORT_LEVELS: ReasoningEffort[] = ['none', 'low', 'medium', 'high', 'xhigh'];
const EFFORT_META: Record<ReasoningEffort, { index: number; label: string; desc: string }> = {
  none: { index: 0, label: 'Default', desc: 'Default reasoning effort' },
  low: { index: 1, label: 'Low', desc: 'Fast response, basic reasoning' },
  medium: { index: 2, label: 'Medium', desc: 'Balanced speed and depth' },
  high: { index: 3, label: 'High', desc: 'Max depth and insight' },
  xhigh: { index: 4, label: 'X-High', desc: 'Extra-high reasoning depth' }
};
const FILL_WIDTHS = ['0%', '25%', '50%', '75%', '100%'];
const THUMB_LEFTS = [
  '0px',
  'calc(25% - 8px)',
  'calc(50% - 16px)',
  'calc(75% - 24px)',
  'calc(100% - 32px)'
];

/**
 * Map a relative slider click fraction [0, 1] to one of the five discrete reasoning effort levels.
 * @param {number} ratio - Normalized pointer position along the track.
 * @returns {ReasoningEffort}
 */
function ratioToEffort(ratio: number): ReasoningEffort {
  if (ratio < 0.125) return 'none';
  if (ratio < 0.375) return 'low';
  if (ratio < 0.625) return 'medium';
  if (ratio < 0.875) return 'high';
  return 'xhigh';
}

/**
 * Render the composer card, attachment chips, voice input, Web Access toggle, Reasoning popover, and Parameters popover.
 * @param {ComposerAreaProps} props - Stores and popover handlers.
 * @returns {JSX.Element}
 */
export function ComposerArea({
  chatSessionStore,
  modelCatalogStore,
  activeTool,
  isParamsOpen,
  onCloseParamsPopover
}: ComposerAreaProps): JSX.Element {
  const composerText = useVanillaStore(chatSessionStore, (s) => s.composerText);
  const composerDragDepth = useVanillaStore(chatSessionStore, (s) => s.composerDragDepth);
  const composerFocusSignal = useVanillaStore(chatSessionStore, (s) => s.composerFocusSignal);
  const detailAttachments = useVanillaStore(chatSessionStore, (s) => s.detailAttachments);
  const chatWebSearchEnabled = useVanillaStore(chatSessionStore, (s) => s.chatWebSearchEnabled);
  const chatWebFetchEnabled = useVanillaStore(chatSessionStore, (s) => s.chatWebFetchEnabled);
  const chatReasoningEffort = useVanillaStore(chatSessionStore, (s) => s.chatReasoningEffort);
  const isMainStreaming = useVanillaStore(chatSessionStore, (s) => s.isMainStreaming);
  const isReviewStreaming = useVanillaStore(chatSessionStore, (s) => s.isReviewStreaming);
  const isReviewSession = useVanillaStore(chatSessionStore, (s) => s.isReviewSession);
  const reviewAllowReplace = useVanillaStore(chatSessionStore, (s) => s.reviewAllowReplace);
  const isRecordingVoice = useVanillaStore(chatSessionStore, (s) => s.isRecordingVoice);
  const isTranscribingVoice = useVanillaStore(chatSessionStore, (s) => s.isTranscribingVoice);
  const templateParamsVersion = useVanillaStore(chatSessionStore, (s) => s.templateParamsVersion);
  const detailMessages = useVanillaStore(chatSessionStore, (s) => s.detailMessages);
  const pendingAssistantText = useVanillaStore(chatSessionStore, (s) => s.pendingAssistantText);

  const selectedModelId = useVanillaStore(modelCatalogStore, (s) => s.selectedModelId);
  const groupedOptions = useVanillaStore(modelCatalogStore, (s) => s.groupedOptions);

  const activeMessageEditId = useVanillaStore(chatSessionStore, (s) => s.activeMessageEditId);
  const activeMessageEditDraft = useVanillaStore(chatSessionStore, (s) => s.activeMessageEditDraft);

  void templateParamsVersion;
  void detailMessages;
  void pendingAssistantText;
  void activeMessageEditId;
  void activeMessageEditDraft;

  const [isReasoningOpen, setIsReasoningOpen] = useState(false);
  const [isReasoningModelOpen, setIsReasoningModelOpen] = useState(false);
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const [openParamMenuName, setOpenParamMenuName] = useState<string | null>(null);

  const composerFooterRef = useRef<HTMLElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reasoningPillRef = useRef<HTMLButtonElement>(null);
  const reasoningPopoverRef = useRef<HTMLDivElement>(null);
  const reasoningTrackRef = useRef<HTMLDivElement>(null);
  const paramsPopoverRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const isStreaming = isMainStreaming || isReviewStreaming;
  const webAccessEnabled = chatWebSearchEnabled || chatWebFetchEnabled;
  const effortMeta = EFFORT_META[chatReasoningEffort] || EFFORT_META.none;
  const selectedModelLabel = modelCatalogStore.getState().resolveLabel(selectedModelId, 'Select Model');
  const latestAssistantText = chatSessionStore.getState().getLatestAssistantText();
  const toolParams = activeTool ? extractTemplateParameters(activeTool.prompt) : [];
  const savedParamValues = activeTool?.id ? getTemplateParams(activeTool.id) : {};

  const resizeTextarea = (): void => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const styles = window.getComputedStyle(el);
    const minH = Number.parseFloat(styles.minHeight) || 0;
    const maxH = Number.parseFloat(styles.maxHeight) || 240;
    const nextH = Math.max(minH, Math.min(el.scrollHeight, maxH));
    el.style.height = `${nextH}px`;
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
  };

  useEffect(() => {
    resizeTextarea();
  }, [composerText]);

  useEffect(() => {
    if (composerFocusSignal <= 0) {
      return;
    }
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.focus();
        const len = textarea.value.length;
        textarea.setSelectionRange(len, len);
      }
    });
  }, [composerFocusSignal]);

  const positionReasoningPopover = (): void => {
    const panel = reasoningPopoverRef.current;
    const trigger = reasoningPillRef.current;
    if (!panel || !trigger || !isReasoningOpen) return;
    const rect = trigger.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - panel.offsetWidth - 8));
    const above = rect.top - panel.offsetHeight - 8;
    const top = above >= 8 ? above : Math.min(rect.bottom + 8, window.innerHeight - panel.offsetHeight - 8);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(8, top)}px`;
  };

  useLayoutEffect(() => {
    positionReasoningPopover();
  }, [isReasoningOpen, isReasoningModelOpen, chatReasoningEffort]);

  useEffect(() => {
    if (!isReasoningOpen) return undefined;
    const onResize = (): void => positionReasoningPopover();
    window.addEventListener('resize', onResize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && composerFooterRef.current) {
      observer = new ResizeObserver(onResize);
      observer.observe(composerFooterRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [isReasoningOpen]);

  const positionParamsPopover = (): void => {
    const popover = paramsPopoverRef.current;
    const trigger = document.getElementById('floatingActionParamsBtn');
    if (!popover || !trigger || !isParamsOpen) return;
    const rect = trigger.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popover.offsetWidth - 8));
    const maxTop = Math.max(8, window.innerHeight - popover.offsetHeight - 8);
    const top = Math.max(8, Math.min(rect.bottom + 6, maxTop));
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  };

  useLayoutEffect(() => {
    positionParamsPopover();
  }, [isParamsOpen, toolParams.length]);

  useEffect(() => {
    if (!isParamsOpen) return undefined;
    const onResize = (): void => positionParamsPopover();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [isParamsOpen]);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      if (
        isReasoningOpen
        && !reasoningPopoverRef.current?.contains(target)
        && !reasoningPillRef.current?.contains(target)
      ) {
        setIsReasoningOpen(false);
        setIsReasoningModelOpen(false);
      }

      if (
        isParamsOpen
        && !paramsPopoverRef.current?.contains(target)
        && !target.closest('#floatingActionParamsBtn')
      ) {
        setOpenParamMenuName(null);
        onCloseParamsPopover();
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setIsReasoningModelOpen(false);
        setIsReasoningOpen(false);
        setOpenParamMenuName(null);
        onCloseParamsPopover();
      }
    };

    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isReasoningOpen, isParamsOpen, onCloseParamsPopover]);

  const handleSendOrStop = (): void => {
    onCloseParamsPopover();
    setIsReasoningOpen(false);
    setIsReasoningModelOpen(false);
    void chatSessionStore.getState().sendMessage(activeTool, selectedModelId);
  };

  const handleComposerKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      handleSendOrStop();
    }
  };

  const handleFilesSelected = (files: FileList | null): void => {
    if (!files || files.length === 0) return;
    const localFiles = Array.from(files).map((file) => {
      const electronFile = file as File & { path?: string };
      return {
        name: file.name,
        path: electronFile.path,
        type: file.type
      };
    });
    void chatSessionStore.getState().attachLocalFiles(localFiles);
  };

  const handleToggleVoice = async (): Promise<void> => {
    if (isTranscribingVoice) return;

    if (isRecordingVoice && mediaRecorderRef.current) {
      chatSessionStore.getState().setVoiceRecording(false);
      mediaRecorderRef.current.stop();
      return;
    }

    const allowed = await chatSessionStore.getState().checkVoiceCapability();
    if (!allowed) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      audioChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        audioChunksRef.current = [];
        mediaRecorderRef.current = null;
        if (blob.size === 0) return;

        chatSessionStore.getState().setVoiceTranscribing(true);
        try {
          const buffer = await blob.arrayBuffer();
          const result = await window.electronAPI.transcribeAudio(buffer) as {
            success?: boolean;
            text?: string;
            error?: string;
          };
          if (!result?.success) {
            showNotification(result?.error || 'Voice transcription failed.', 'error');
            return;
          }
          const transcribed = String(result.text || '').trim();
          if (transcribed) {
            const existing = chatSessionStore.getState().composerText;
            const next = existing.trim() ? `${existing.trim()} ${transcribed}` : transcribed;
            chatSessionStore.getState().setComposerText(next);
            textareaRef.current?.focus();
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Voice transcription failed.';
          showNotification(message, 'error');
        } finally {
          chatSessionStore.getState().setVoiceTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      chatSessionStore.getState().setVoiceRecording(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to access microphone.';
      showNotification(message, 'error');
      chatSessionStore.getState().setVoiceRecording(false);
    }
  };

  const applySliderPointer = (clientX: number): void => {
    const track = reasoningTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    chatSessionStore.getState().setReasoningEffort(ratioToEffort(ratio));
  };

  const handleTrackKeyDown = (event: KeyboardEvent): void => {
    let nextIndex = effortMeta.index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      nextIndex = Math.min(3, nextIndex + 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      nextIndex = Math.max(0, nextIndex - 1);
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = 3;
    } else {
      return;
    }
    event.preventDefault();
    chatSessionStore.getState().setReasoningEffort(EFFORT_LEVELS[nextIndex]);
  };

  return (
    <footer
      ref={composerFooterRef}
      className={`panel-composer${composerDragDepth > 0 ? ' is-drag-active' : ''}`}
      onDragEnter={(event) => {
        event.preventDefault();
        chatSessionStore.getState().setComposerDragDepth(composerDragDepth + 1);
      }}
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        chatSessionStore.getState().setComposerDragDepth(composerDragDepth - 1);
      }}
      onDrop={(event) => {
        event.preventDefault();
        chatSessionStore.getState().setComposerDragDepth(0);
        handleFilesSelected(event.dataTransfer?.files || null);
      }}
    >
      <div className="floating-composer-card" id="composerCard">
        <div id="detailAttachmentList" className="attachment-list">
          {detailAttachments.map((attachment, index) => {
            const badge = getAttachmentBadgeLabel(attachment.name, attachment.type, attachment.mimeType);
            const thumbUrl = attachment.previewDataUrl
              ?? (attachment.kind === 'inline' && (attachment.type === 'image' || attachment.type === 'gif') ? attachment.dataUrl : undefined);
            const durationLabel = typeof attachment.durationSec === 'number' && attachment.durationSec > 0
              ? formatMediaDuration(attachment.durationSec)
              : '';
            const selectedProviderId = selectedModelId.startsWith('google:')
              ? 'google'
              : (selectedModelId.startsWith('openai:')
                ? 'openai'
                : (selectedModelId.startsWith('anthropic:')
                  ? 'anthropic'
                  : (selectedModelId.startsWith('chatgpt:')
                    ? 'chatgpt'
                    : (selectedModelId.startsWith('openai-compat:') ? 'openai-compatible' : 'openrouter'))));
            const videoModeLabel = attachment.type === 'video'
              ? (resolveVideoDeliveryMode({
                providerId: selectedProviderId,
                modelId: selectedModelId,
                sizeBytes: attachment.sizeBytes ?? 0
              }) === 'keyframes-and-tools' ? 'Frames' : '')
              : '';
            const tooltip = formatAttachmentTooltip({
              name: attachment.name,
              kind: attachment.type,
              sizeBytes: attachment.sizeBytes,
              charCount: attachment.charCount,
              truncated: attachment.truncated,
              truncationSummary: attachment.truncationSummary,
              embeddedImageCount: attachment.embeddedImageCount,
              durationSec: attachment.durationSec,
              width: attachment.width,
              height: attachment.height,
              frameCount: attachment.frameCount,
              isAnimated: attachment.isAnimated,
              hasAudio: attachment.hasAudio
            });
            return (
              <div key={`${attachment.name}-${index}`} className="attachment-chip" title={tooltip}>
                {thumbUrl ? (
                  <img className="attachment-chip-thumb" src={thumbUrl} alt={attachment.name} />
                ) : (
                  <span className="attachment-chip-badge">{badge}</span>
                )}
                <span className="attachment-chip-name">{attachment.name}</span>
                {durationLabel ? <span className="attachment-chip-meta">{durationLabel}</span> : null}
                {videoModeLabel ? <span className="attachment-chip-meta">{videoModeLabel}</span> : null}
                <button
                  type="button"
                  aria-label="Remove attachment"
                  data-attachment-index={String(index)}
                  onClick={() => chatSessionStore.getState().removeAttachment(index)}
                >
                  &times;
                </button>
              </div>
            );
          })}
        </div>

        <div className="composer-input-row">
          <textarea
            ref={textareaRef}
            id="detailComposerInput"
            className="composer-textarea"
            rows={1}
            placeholder="Type a message..."
            value={composerText}
            onInput={(event) => {
              chatSessionStore.getState().setComposerText((event.currentTarget as HTMLTextAreaElement).value);
            }}
            onKeyDown={handleComposerKeyDown}
          />
          <div className="composer-inline-actions">
            <button
              id="detailMicBtn"
              className={`composer-mic-btn${isRecordingVoice ? ' is-recording' : ''}${isTranscribingVoice ? ' is-processing' : ''}`}
              type="button"
              disabled={isTranscribingVoice}
              title={isTranscribingVoice ? 'Transcribing audio...' : (isRecordingVoice ? 'Stop recording voice' : 'Record voice')}
              aria-label="Voice input"
              onClick={() => void handleToggleVoice()}
            >
              {isTranscribingVoice ? (
                <span className="icon-thinking-spin">
                  <img className="theme-icon-light" src="../../assets/icons/day/ic_send-message_thinking.svg" alt="" aria-hidden="true" />
                  <img className="theme-icon-dark" src="../../assets/icons/night/ic_send-m_thinking.svg" alt="" aria-hidden="true" />
                </span>
              ) : isRecordingVoice ? (
                <>
                  <img className="theme-icon-light" src="../../assets/icons/day/ic_mic_rec.svg" alt="" aria-hidden="true" />
                  <img className="theme-icon-dark" src="../../assets/icons/night/ic_mic-rec.svg" alt="" aria-hidden="true" />
                </>
              ) : (
                <>
                  <span className="mic-idle">
                    <img className="theme-icon-light" src="../../assets/icons/day/ic_mic.svg" alt="" aria-hidden="true" />
                    <img className="theme-icon-dark" src="../../assets/icons/night/ic_mic.svg" alt="" aria-hidden="true" />
                  </span>
                  <span className="mic-hover">
                    <img className="theme-icon-light" src="../../assets/icons/day/ic_mic-hover.svg" alt="" aria-hidden="true" />
                    <img className="theme-icon-dark" src="../../assets/icons/night/ic_mic-hover.svg" alt="" aria-hidden="true" />
                  </span>
                </>
              )}
            </button>
            <button
              id="detailSendBtn"
              className={`composer-send-btn${isStreaming ? ' is-stop' : ''}`}
              type="button"
              title={isStreaming ? 'Stop streaming' : 'Send'}
              aria-label={isStreaming ? 'Stop streaming' : 'Send'}
              onClick={handleSendOrStop}
            >
              <svg className="send-icon-active" width="19" height="20" viewBox="0 0 19 20" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M15.343 2.17483C15.9627 1.64986 16.9199 1.99083 17.0659 2.78858V16.381C17.1556 17.187 16.3368 17.7875 15.592 17.462L10.2086 15.5976L8.95279 17.1968L14.9047 19.258C16.9439 20.0786 19.1435 18.4786 18.9927 16.2993V2.61466L18.9613 2.44357C18.5561 0.229135 15.9375 -0.738991 14.1861 0.636573L1.0699 9.69592L0.974766 9.78241C-0.714585 11.3181 -0.113879 14.0961 2.05015 14.8063L7.01247 16.5248L8.25464 14.9209L2.66407 12.9848C1.89223 12.7399 1.6735 11.7565 2.26573 11.2089L2.27273 11.2025L15.343 2.17483Z" fill="currentColor" />
                <path d="M13.6507 6.53655L13.5505 6.45883C13.1553 6.15222 12.5856 6.22322 12.2782 6.61741L6.31205 14.2542L8.25237 14.9189L13.8097 7.80545C14.1172 7.41126 14.046 6.84315 13.6507 6.53655Z" fill="currentColor" />
                <path d="M6.07421 19.4046C7.3094 20.3627 9.08957 20.1409 10.0503 18.909L12.1126 16.2616L10.2086 15.5993L8.52949 17.7293C8.22205 18.1235 7.6524 18.1945 7.25713 17.8879L7.15694 17.8102C6.76168 17.5036 6.69048 16.9354 6.99792 16.5413L8.25237 14.9189L6.31205 14.2542L5.47709 15.3615C4.51634 16.5934 4.73882 18.3687 5.97401 19.3269L6.07421 19.4046Z" fill="currentColor" />
              </svg>
              <svg className="send-icon-stop" width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="2" y="2" width="12" height="12" rx="3" fill="currentColor" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div className="composer-bottom-toolbar">
        <div className="composer-tools-left">
          <button
            id="detailAddAttachmentBtn"
            className="composer-tool-icon-btn"
            type="button"
            title="Attach file"
            aria-label="Attach file"
            onClick={() => fileInputRef.current?.click()}
          >
            <svg width="14" height="16" viewBox="0 0 14 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M11.793 3.7666C11.793 2.98864 11.4958 2.24617 10.9727 1.70117C10.4501 1.15676 9.7449 0.853516 9.01367 0.853516C8.28262 0.853649 7.57815 1.15688 7.05566 1.70117L2.14355 6.81738C1.31976 7.67556 0.853516 8.84359 0.853516 10.0645C0.853582 11.2852 1.31986 12.4524 2.14355 13.3105C2.96667 14.168 4.07915 14.6464 5.23535 14.6465C6.39172 14.6465 7.5049 14.1681 8.32812 13.3105L13.2402 8.19434C13.4036 8.02417 13.6735 8.01837 13.8438 8.18164C14.0139 8.34494 14.0196 8.61493 13.8564 8.78516L8.94434 13.9023C7.96382 14.9238 6.62984 15.501 5.23535 15.501C3.84104 15.5009 2.50775 14.9236 1.52734 13.9023C0.547456 12.8816 6.59268e-05 11.5008 0 10.0645C0 8.628 0.547397 7.24642 1.52734 6.22559L6.43848 1.10938C7.11826 0.40123 8.04449 0.000133704 9.01367 0C9.98303 0 10.91 0.401112 11.5898 1.10938C12.2689 1.81701 12.6475 2.77321 12.6475 3.7666C12.6475 4.76 12.269 5.7162 11.5898 6.42383L6.67773 11.541C6.29847 11.9361 5.77957 12.1611 5.23535 12.1611C4.69131 12.161 4.17311 11.936 3.79395 11.541C3.41531 11.1466 3.20612 10.615 3.20605 10.0645C3.20605 9.51389 3.41541 8.98236 3.79395 8.58789L8.70605 3.4707C8.86932 3.30069 9.13936 3.29504 9.30957 3.45801C9.47978 3.6214 9.48566 3.89229 9.32227 4.0625L4.41016 9.17969C4.18785 9.41149 4.05957 9.72956 4.05957 10.0645C4.05964 10.3994 4.18774 10.7175 4.41016 10.9492C4.63203 11.1803 4.92944 11.3065 5.23535 11.3066C5.54143 11.3066 5.83954 11.1805 6.06152 10.9492L10.9727 5.83203C11.4958 5.28703 11.793 4.54457 11.793 3.7666Z" fill="currentColor" />
            </svg>
          </button>
          <button
            id="screenshotBtn"
            className="composer-tool-icon-btn"
            type="button"
            title="Capture screenshot"
            aria-label="Capture screenshot"
            onClick={() => void chatSessionStore.getState().captureScreenshot()}
          >
            <svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M10.834 5.36035C11.1557 5.36045 11.4624 5.50166 11.6973 5.64648C11.8805 5.75945 12.0505 5.89318 12.1924 6.02148L12.3242 6.14746L12.3389 6.16309L13.876 7.8623V5.61426C13.876 5.37833 14.0668 5.1875 14.3027 5.1875C14.5386 5.18752 14.7295 5.37834 14.7295 5.61426V8.9707C14.7295 9.1474 14.6209 9.30564 14.4561 9.36914C14.2913 9.43257 14.1049 9.38854 13.9863 9.25781L11.7178 6.74902C11.5912 6.62287 11.4231 6.48142 11.249 6.37402C11.0643 6.26016 10.921 6.21495 10.834 6.21484C10.5384 6.21484 10.2549 6.33206 10.0459 6.54102L3.65332 13.7695C3.80171 13.8364 3.90517 13.9849 3.90527 14.1582C3.90527 14.3941 3.71433 14.5858 3.47852 14.5859H1.95215C1.49911 14.5859 1.06226 14.4282 0.714844 14.1436L0.571289 14.0137C0.205143 13.6475 2.29844e-05 13.1507 0 12.6328V11.1074C0 10.8715 0.190817 10.6797 0.426758 10.6797C0.662699 10.6797 0.853516 10.8715 0.853516 11.1074V12.6328C0.853539 12.9241 0.969871 13.2032 1.17578 13.4092C1.38171 13.6151 1.66093 13.7314 1.95215 13.7314H2.5459L9.42383 5.95605L9.44141 5.93652C9.81065 5.56739 10.3119 5.36035 10.834 5.36035ZM9.11523 13.7314C9.35105 13.7315 9.54185 13.9224 9.54199 14.1582C9.54199 14.3941 9.35114 14.5859 9.11523 14.5859H5.61426C5.37833 14.5859 5.1875 14.3941 5.1875 14.1582C5.18765 13.9224 5.37842 13.7315 5.61426 13.7314H9.11523ZM13.876 12.6328V11.1074C13.876 10.8715 14.0668 10.6797 14.3027 10.6797C14.5387 10.6797 14.7295 10.8715 14.7295 11.1074V12.6328C14.7295 13.1507 14.5243 13.6475 14.1582 14.0137C13.792 14.3798 13.2952 14.5858 12.7773 14.5859H11.251C11.0151 14.5858 10.8242 14.3941 10.8242 14.1582C10.8244 13.9225 11.0152 13.7316 11.251 13.7314H12.7773C13.0686 13.7313 13.3478 13.6151 13.5537 13.4092C13.7596 13.2032 13.876 12.9241 13.876 12.6328ZM0 8.9707V5.61426C1.96044e-05 5.37833 0.190829 5.1875 0.426758 5.1875C0.662687 5.1875 0.853496 5.37833 0.853516 5.61426V8.9707C0.853516 9.20664 0.662699 9.39844 0.426758 9.39844C0.190817 9.39844 0 9.20664 0 8.9707ZM6.16699 4.90723C6.16677 4.29184 5.66719 3.79297 5.05176 3.79297C4.43641 3.79307 3.93773 4.2919 3.9375 4.90723C3.9375 5.52274 4.43627 6.02236 5.05176 6.02246C5.66733 6.02246 6.16699 5.5228 6.16699 4.90723ZM0 3.47852V1.95215C9.36365e-05 1.43432 0.205124 0.937456 0.571289 0.571289C0.937456 0.205122 1.43432 9.24061e-05 1.95215 0H3.47852C3.71433 0.000150712 3.90527 0.19091 3.90527 0.426758C3.90527 0.662606 3.71433 0.853365 3.47852 0.853516H1.95215C1.66093 0.853608 1.38171 0.969848 1.17578 1.17578C0.96985 1.38171 0.853609 1.66093 0.853516 1.95215V3.47852C0.85337 3.71433 0.662609 3.90527 0.426758 3.90527C0.190907 3.90527 0.000145686 3.71433 0 3.47852ZM13.876 3.47852V1.95215C13.8759 1.66093 13.7596 1.38171 13.5537 1.17578C13.3478 0.969856 13.0686 0.853616 12.7773 0.853516H11.251C11.0151 0.853382 10.8242 0.662616 10.8242 0.426758C10.8242 0.190899 11.0151 0.000133572 11.251 0H12.7773C13.2952 0.00010077 13.792 0.205129 14.1582 0.571289C14.5244 0.937454 14.7294 1.43433 14.7295 1.95215V3.47852C14.7293 3.71432 14.5386 3.90526 14.3027 3.90527C14.0669 3.90527 13.8761 3.71433 13.876 3.47852ZM9.11523 0C9.35114 3.71432e-05 9.54199 0.19084 9.54199 0.426758C9.54199 0.662676 9.35114 0.853478 9.11523 0.853516H5.61426C5.37833 0.853496 5.1875 0.662687 5.1875 0.426758C5.1875 0.190829 5.37833 1.96044e-05 5.61426 0H9.11523ZM7.02051 4.90723C7.02051 5.99468 6.13921 6.87695 5.05176 6.87695C3.96438 6.87686 3.08301 5.99462 3.08301 4.90723C3.08323 3.82002 3.96452 2.93857 5.05176 2.93848C6.13907 2.93848 7.02028 3.81996 7.02051 4.90723Z" fill="currentColor" />
            </svg>
          </button>
          <button
            id="webAccessToggleBtn"
            className={`composer-tool-icon-btn${webAccessEnabled ? ' is-active' : ''}`}
            type="button"
            title="Web access"
            aria-label="Web access"
            onClick={() => chatSessionStore.getState().toggleWebAccess()}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M4.79199 7.75C4.79201 7.07372 4.84027 6.4009 4.93457 5.73633H1.15332C0.95692 6.38318 0.853549 7.06118 0.853516 7.75C0.853516 8.43391 0.955444 9.11296 1.15332 9.76465H4.93457C4.84022 9.09987 4.79199 8.42649 4.79199 7.75ZM5.95703 10.6191C6.26494 12.0325 6.79931 13.3917 7.54492 14.6426C7.59991 14.6439 7.65489 14.6465 7.70996 14.6465C7.76466 14.6465 7.8194 14.6439 7.87402 14.6426C8.61985 13.3915 9.15592 12.0328 9.46387 10.6191H5.95703ZM1.47656 10.6191C1.81617 11.3657 2.2852 12.0466 2.86328 12.6279C3.49992 13.268 4.25548 13.7757 5.08691 14.1221C5.54327 14.3121 6.0181 14.45 6.50195 14.5371C5.83876 13.305 5.36291 11.9844 5.08398 10.6191H1.47656ZM10.3369 10.6191C10.0579 11.9846 9.58037 13.3048 8.91699 14.5371C9.40126 14.45 9.87628 14.3123 10.333 14.1221C11.1647 13.7757 11.9209 13.2682 12.5576 12.6279C13.1357 12.0467 13.6038 11.3657 13.9434 10.6191H10.3369ZM8.91699 0.962891C9.58056 2.19544 10.0579 3.51605 10.3369 4.88184H13.9434C13.6067 4.14163 13.1408 3.45952 12.5576 2.87305C11.56 1.86991 10.2864 1.20926 8.91699 0.962891ZM7.54492 0.857422C6.79911 2.10849 6.26497 3.46819 5.95703 4.88184H9.46387C9.15588 3.46792 8.62005 2.1087 7.87402 0.857422C7.81944 0.85611 7.76468 0.853516 7.70996 0.853516C7.65486 0.853517 7.59987 0.856091 7.54492 0.857422ZM6.50195 0.962891C5.13313 1.20942 3.86059 1.8703 2.86328 2.87305C2.27996 3.45959 1.81326 4.14152 1.47656 4.88184H5.08398C5.36294 3.5163 5.83857 2.19524 6.50195 0.962891ZM5.64648 7.75C5.64648 8.42704 5.69942 9.10046 5.7998 9.76465H9.62109C9.72147 9.10049 9.77344 8.42701 9.77344 7.75C9.77342 7.07321 9.72142 6.40028 9.62109 5.73633H5.7998C5.69947 6.40031 5.6465 7.07318 5.64648 7.75ZM10.6279 7.75C10.6279 8.42646 10.5807 9.09989 10.4863 9.76465H14.2676C14.4654 9.11302 14.5664 8.43384 14.5664 7.75C14.5664 7.06115 14.463 6.38321 14.2666 5.73633H10.4863C10.5806 6.40088 10.6279 7.07375 10.6279 7.75ZM15.4209 7.75C15.4209 8.76752 15.2213 9.77563 14.834 10.7158C14.4467 11.656 13.8789 12.5107 13.1631 13.2305C12.4472 13.9502 11.5967 14.5215 10.6611 14.9111C9.88898 15.2327 9.07081 15.423 8.23926 15.4805C8.17443 15.5003 8.1059 15.5056 8.03809 15.4932C7.92891 15.4978 7.81944 15.501 7.70996 15.501C7.60043 15.501 7.49106 15.4978 7.38184 15.4932C7.31401 15.5055 7.24547 15.5003 7.18066 15.4805C6.34912 15.4229 5.53093 15.2327 4.75879 14.9111C3.82315 14.5214 2.97271 13.9503 2.25684 13.2305C1.54097 12.5106 0.973241 11.656 0.585938 10.7158C0.198636 9.77563 0 8.76752 0 7.75C8.91635e-05 5.69529 0.811238 3.72415 2.25684 2.27051C3.57761 0.942438 5.32912 0.148406 7.18164 0.0205078C7.24623 0.000835456 7.31428 -0.00446916 7.38184 0.0078125C7.49094 0.0031424 7.6003 1.98086e-06 7.70996 0C7.81957 0 7.92903 0.00314831 8.03809 0.0078125C8.10532 -0.00448051 8.17295 0.00112982 8.2373 0.0205078C10.0903 0.148133 11.842 0.942156 13.1631 2.27051C14.6088 3.72416 15.4208 5.69524 15.4209 7.75Z" fill="currentColor" />
            </svg>
          </button>
          <button
            ref={reasoningPillRef}
            id="reasoningEffortPillBtn"
            aria-expanded={isReasoningOpen ? 'true' : 'false'}
            aria-controls="reasoningEffortPopover"
            className="reasoning-pill-btn"
            type="button"
            title={`Reasoning Effort: ${effortMeta.label}`}
            aria-label="Reasoning effort"
            onClick={() => {
              setIsReasoningOpen((open) => !open);
              setIsReasoningModelOpen(false);
            }}
          >
            <img className="theme-icon-light" src="../../assets/icons/day/ic_msg-comp_reasoning.svg" alt="" />
            <img className="theme-icon-dark" src="../../assets/icons/night/ic_msg-comp_reasoning.svg" alt="" />
            <span
              id="reasoningPillLabel"
              className={`reasoning-pill-label${effortMeta.index > 0 ? ' is-active' : ''}`}
            >
              {effortMeta.label}
            </span>
          </button>
        </div>

        <div className="composer-tools-right">
          <button
            id="reviewReplaceBtn"
            className="composer-replace-btn"
            type="button"
            hidden={!isReviewSession || !reviewAllowReplace}
            disabled={isStreaming || !latestAssistantText}
            onClick={() => void chatSessionStore.getState().replaceReviewText()}
          >
            &#10003; Replace
          </button>
        </div>
      </div>

      <div
        ref={reasoningPopoverRef}
        className={`reasoning-popover-card${!isReasoningOpen ? ' hidden' : ''}`}
        id="reasoningEffortPopover"
        aria-label={`${effortMeta.label}: ${effortMeta.desc}`}
      >
        <div className="reasoning-popover-header">
          <div className="reasoning-popover-title" id="reasoningTitle">{effortMeta.label}</div>
          <div className="reasoning-popover-subtitle" id="reasoningSubtitle">
            <button
              type="button"
              className="reasoning-model-trigger"
              id="reasoningModelTrigger"
              title="Change model / provider"
              onClick={() => setIsReasoningModelOpen((open) => !open)}
            >
              <span id="reasoningModelText">{selectedModelLabel}</span>
              <span className="reasoning-model-chevron">&#9662;</span>
            </button>
            <span className="reasoning-subtitle-sep">•</span>
            <span id="reasoningEffortDesc">{effortMeta.desc}</span>
          </div>
        </div>

        <div
          className={`reasoning-model-dropdown${!isReasoningModelOpen ? ' hidden' : ''}`}
          id="reasoningModelDropdown"
        >
          {groupedOptions.map((group) => (
            <div key={group.group ?? 'default'}>
              {group.group ? (
                <div className="model-dropdown-group-header">{group.group}</div>
              ) : null}
              {group.items.map((item) => {
                const isActive = item.id === selectedModelId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-value={item.id}
                    className={`model-dropdown-item${isActive ? ' active' : ''}`}
                    onClick={() => {
                      void modelCatalogStore.getState().selectModel(item.id);
                      setIsReasoningModelOpen(false);
                    }}
                  >
                    <span className="label">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div
          ref={reasoningTrackRef}
          className={`reasoning-slider-track-wrap${isDraggingSlider ? ' is-dragging' : ''}`}
          id="reasoningTrack"
          role="slider"
          tabIndex={0}
          aria-label="Reasoning effort"
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={effortMeta.index}
          aria-valuetext={effortMeta.label}
          title={effortMeta.desc}
          onKeyDown={handleTrackKeyDown}
          onPointerDown={(event) => {
            event.preventDefault();
            setIsDraggingSlider(true);
            reasoningTrackRef.current?.setPointerCapture?.(event.pointerId);
            applySliderPointer(event.clientX);
          }}
          onPointerMove={(event) => {
            if (!isDraggingSlider) return;
            applySliderPointer(event.clientX);
          }}
          onPointerUp={(event) => {
            if (!isDraggingSlider) return;
            setIsDraggingSlider(false);
            reasoningTrackRef.current?.releasePointerCapture?.(event.pointerId);
            applySliderPointer(event.clientX);
          }}
          onPointerCancel={() => setIsDraggingSlider(false)}
        >
          <div
            className="reasoning-active-fill"
            id="reasoningFill"
            style={{ width: FILL_WIDTHS[effortMeta.index] }}
          />
          <div className="reasoning-slider-dots">
            <span className="slider-dot" data-step="0" title="Default" />
            <span className="slider-dot" data-step="1" title="Low" />
            <span className="slider-dot" data-step="2" title="Medium" />
            <span className="slider-dot" data-step="3" title="High" />
            <span className="slider-dot" data-step="4" title="X-High" />
          </div>
          <div
            className="reasoning-thumb"
            id="reasoningThumb"
            style={{ left: THUMB_LEFTS[effortMeta.index] }}
          >
            <svg width="22" height="22" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M31 15.9995C31 24.2838 24.2838 31 15.9995 31C7.71533 30.9999 1 24.2837 1 15.9995C1.00013 7.71541 7.71541 1.00013 15.9995 1C24.2837 1 30.9999 7.71533 31 15.9995Z" fill="var(--reasoning-icon-bg)" />
              <path d="M18.1378 6.07477C18.6424 5.97441 19.1634 5.9915 19.6603 6.12466C20.1572 6.25783 20.617 6.50327 21.0038 6.84248C21.3906 7.18172 21.6942 7.60553 21.8911 8.08087C22.023 8.39928 22.1031 8.7353 22.1325 9.07668C22.6107 9.2508 23.0551 9.50903 23.4444 9.8402C23.9402 10.262 24.3334 10.7911 24.5944 11.3874C24.8555 11.9837 24.9777 12.6315 24.9513 13.2819C24.9307 13.788 24.8199 14.2849 24.6268 14.7507C25.0251 15.1477 25.3445 15.6213 25.5624 16.1475C25.9238 17.02 25.9874 17.9874 25.743 18.8996C25.4985 19.8117 24.9598 20.6176 24.2106 21.1924C24.1459 21.2421 24.0793 21.2888 24.0122 21.3345C24.0333 21.7998 23.9803 22.2661 23.8511 22.7153C23.689 23.2788 23.4131 23.8033 23.0404 24.256C22.6677 24.7087 22.2061 25.0801 21.6843 25.3474C21.1624 25.6148 20.5909 25.7725 20.0057 25.8105C19.4206 25.8484 18.8338 25.766 18.2818 25.5683C17.7297 25.3706 17.2239 25.062 16.7959 24.6612C16.4726 24.3586 16.1989 24.0082 15.9836 23.6231C15.7683 24.0081 15.495 24.3586 15.1717 24.6612C14.7437 25.062 14.2379 25.3706 13.6858 25.5683C13.1337 25.766 12.5467 25.8485 11.9615 25.8105C11.3764 25.7725 10.8052 25.6148 10.2833 25.3474C9.76149 25.0801 9.29991 24.7087 8.92726 24.256C8.55456 23.8033 8.27864 23.2788 8.11652 22.7153C7.98743 22.2665 7.93405 21.8005 7.95506 21.3356C7.88752 21.2897 7.82061 21.2424 7.75552 21.1924C7.00637 20.6176 6.46759 19.8117 6.22315 18.8996C5.97873 17.9874 6.04232 17.02 6.40365 16.1475C6.62157 15.6214 6.94072 15.1476 7.33892 14.7507C7.14584 14.285 7.03579 13.7879 7.01523 13.2819C6.98882 12.6316 7.11065 11.9837 7.37167 11.3874C7.63269 10.7912 8.02597 10.262 8.5217 9.8402C8.91133 9.50873 9.35647 9.25043 9.83511 9.0763C9.86453 8.73503 9.94508 8.39918 10.0769 8.08087C10.2738 7.60553 10.5774 7.18172 10.9642 6.84248C11.351 6.50327 11.8108 6.25782 12.3077 6.12466C12.8046 5.9915 13.3256 5.9744 13.8302 6.07477C14.3347 6.17516 14.8097 6.39028 15.2178 6.70349C15.5188 6.93449 15.7772 7.21454 15.9836 7.5306C16.1901 7.21439 16.4491 6.93457 16.7502 6.70349C17.1584 6.39028 17.6332 6.17515 18.1378 6.07477Z" fill="var(--reasoning-icon-brain)" />
              <path d="M15.4375 9.35962C15.4368 9.01427 15.3576 8.67359 15.2049 8.36381C15.0514 8.05257 14.8282 7.7807 14.5529 7.56944C14.2777 7.35826 13.9575 7.21332 13.6173 7.1456C13.2769 7.0779 12.9254 7.08931 12.5902 7.17912C12.2551 7.26893 11.9448 7.4347 11.6839 7.6635C11.4231 7.89228 11.2184 8.17807 11.0857 8.49861C10.9529 8.81921 10.8958 9.16606 10.9185 9.51232C10.9412 9.85859 11.0432 10.1951 11.2167 10.4956C11.3674 10.7567 11.2778 11.0904 11.0168 11.2412C10.7557 11.3919 10.4219 11.3027 10.2711 11.0416C10.1216 10.7827 10.009 10.5053 9.93336 10.218C9.6807 10.3376 9.44351 10.4896 9.22924 10.6719C8.85975 10.9863 8.56663 11.3806 8.37205 11.825C8.17743 12.2695 8.08655 12.7529 8.10624 13.2378C8.11762 13.5176 8.16661 13.7935 8.24943 14.0592C8.50606 13.9296 8.82207 14.0215 8.96763 14.2736C9.11837 14.5346 9.02908 14.8684 8.76809 15.0192C8.15839 15.3712 7.68182 15.9148 7.41241 16.5653C7.14304 17.2156 7.09582 17.9367 7.27799 18.6167C7.4602 19.2967 7.86152 19.8979 8.42003 20.3265C8.97856 20.7551 9.66307 20.9871 10.3671 20.9872C10.6686 20.9872 10.9132 21.2318 10.9132 21.5333C10.9132 21.8348 10.6686 22.0793 10.3671 22.0793C9.9207 22.0793 9.48049 22.0086 9.06093 21.8745C9.08067 22.0563 9.11521 22.2366 9.16603 22.4133C9.28688 22.8334 9.49252 23.2247 9.77037 23.5622C10.0482 23.8996 10.3924 24.1767 10.7814 24.376C11.1704 24.5753 11.5962 24.6927 12.0324 24.721C12.4686 24.7493 12.906 24.6878 13.3176 24.5405C13.7291 24.3931 14.1062 24.1629 14.4254 23.8642C14.7445 23.5654 14.9991 23.2042 15.1733 22.8033C15.3467 22.4039 15.4364 21.9732 15.4375 21.5378V16.0249C14.8798 16.6665 14.1489 17.1374 13.3286 17.3771C13.0393 17.4617 12.7362 17.2956 12.6516 17.0062C12.567 16.7169 12.7328 16.4138 13.0221 16.3292C13.7187 16.1255 14.3307 15.7015 14.7662 15.1208C15.2016 14.5402 15.4371 13.834 15.4375 13.1083V9.35962ZM16.5293 9.37218L16.5297 13.1083C16.5301 13.834 16.7656 14.5402 17.2011 15.1208C17.6365 15.7015 18.2485 16.1255 18.9452 16.3292C19.2344 16.4138 19.4003 16.7169 19.3157 17.0062C19.2311 17.2956 18.928 17.4617 18.6386 17.3771C17.8182 17.1373 17.0871 16.6663 16.5293 16.0245V21.5249C16.5294 21.5275 16.5297 21.5303 16.5297 21.5329C16.5302 21.97 16.6203 22.4023 16.7944 22.8033C16.9685 23.2042 17.2231 23.5654 17.5423 23.8642C17.8614 24.1629 18.2385 24.3931 18.65 24.5405C19.0616 24.6878 19.4991 24.7493 19.9353 24.721C20.3714 24.6927 20.7972 24.5753 21.1862 24.376C21.5752 24.1767 21.9194 23.8997 22.1973 23.5622C22.4751 23.2247 22.6807 22.8334 22.8016 22.4133C22.8525 22.2364 22.887 22.0558 22.9067 21.8737C22.4867 22.0082 22.0459 22.0793 21.599 22.0793C21.2975 22.0793 21.0533 21.8347 21.0533 21.5333C21.0533 21.2318 21.2975 20.9872 21.599 20.9872C22.303 20.9872 22.9875 20.7551 23.5461 20.3265C24.1046 19.8979 24.5059 19.2967 24.6881 18.6167C24.8703 17.9367 24.8231 17.2157 24.5537 16.5653C24.2843 15.9148 23.8081 15.3712 23.1984 15.0192C22.9373 14.8684 22.8477 14.5347 22.9985 14.2736C23.144 14.0215 23.46 13.9299 23.7167 14.0595C23.7996 13.7937 23.8489 13.5177 23.8602 13.2378C23.8799 12.7529 23.7891 12.2695 23.5944 11.825C23.3998 11.3805 23.1064 10.9863 22.7369 10.6719C22.523 10.4899 22.2864 10.3383 22.0343 10.2187C21.9586 10.5058 21.8463 10.7829 21.6969 11.0416C21.5461 11.3027 21.212 11.3919 20.9509 11.2412C20.6899 11.0904 20.6006 10.7566 20.7513 10.4956C20.9248 10.1951 21.0268 9.85859 21.0495 9.51232C21.0506 9.49558 21.0507 9.4788 21.0514 9.46206C21.0515 9.45813 21.0516 9.45419 21.0518 9.45025C21.0642 9.1247 21.0072 8.80005 20.8823 8.49861C20.7495 8.17801 20.5446 7.89231 20.2837 7.6635C20.0228 7.43473 19.7129 7.26893 19.3778 7.17912C19.0426 7.0893 18.6911 7.0779 18.3507 7.1456C18.0105 7.2133 17.6903 7.35827 17.4151 7.56944C17.1398 7.7807 16.9166 8.05257 16.7631 8.36381C16.6288 8.63618 16.5509 8.9324 16.5335 9.23471L16.5297 9.36457L16.5293 9.37218Z" fill="white" />
              <path d="M31 15.9995C30.9999 7.84479 24.492 1.21024 16.3867 1.00488L15.9995 1C7.71541 1.00013 1.00013 7.71541 1 15.9995L1.00488 16.3867C1.20698 24.3633 7.63575 30.7929 15.6123 30.9951L15.9995 31C24.1541 30.9997 30.7897 24.4919 30.9951 16.3867L31 15.9995ZM32 16C31.9997 24.8362 24.8362 31.9997 16 32C7.16385 31.9996 0.000260255 24.8361 0 16C0.000400814 7.164 7.16302 0.000400798 15.999 0C24.8351 0.00026027 31.9996 7.16385 32 16Z" fill="var(--reasoning-icon-ring)" />
            </svg>
          </div>
        </div>
      </div>

      <div id="attachOptionsPopover" className="attach-options-popover" hidden>
        <button
          type="button"
          className="attach-options-btn"
          data-attach-action="file"
          onClick={() => fileInputRef.current?.click()}
        >
          File
        </button>
        <button
          type="button"
          className="attach-options-btn"
          data-attach-action="screenshot"
          onClick={() => void chatSessionStore.getState().captureScreenshot()}
        >
          Screenshot
        </button>
      </div>

      <div
        ref={paramsPopoverRef}
        id="paramsPopover"
        className={`param-popover${isParamsOpen && toolParams.length > 0 ? ' is-visible' : ''}`}
      >
        {toolParams.map((param) => {
          const currentValue = savedParamValues[param.name] && param.options.includes(savedParamValues[param.name])
            ? savedParamValues[param.name]
            : param.options[0];
          const isMenuOpen = openParamMenuName === param.name;

          return (
            <div key={param.name} className="param-popover-row">
              <div className="param-dropdown-wrap">
                <button
                  type="button"
                  className="param-dropdown-pill"
                  aria-expanded={isMenuOpen ? 'true' : 'false'}
                  onClick={() => setOpenParamMenuName(isMenuOpen ? null : param.name)}
                >
                  <span className="param-dropdown-label">{`${param.name}: ${currentValue}`}</span>
                  <span className="param-dropdown-chevron" aria-hidden="true">
                    <img className="theme-icon-light" src="../../assets/icons/day/ic_arrow_list-open.svg" alt="" />
                    <img className="theme-icon-dark" src="../../assets/icons/night/ic_arrow_list-open.svg" alt="" />
                  </span>
                </button>
                <div className={`param-dropdown-menu${isMenuOpen ? ' is-open' : ''}`}>
                  {param.options.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`param-dropdown-item${option === currentValue ? ' is-selected' : ''}`}
                      onClick={() => {
                        setOpenParamMenuName(null);
                        if (activeTool) {
                          void chatSessionStore.getState().updateTemplateParam(
                            activeTool,
                            param.name,
                            option,
                            selectedModelId
                          );
                        }
                      }}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <input
        ref={fileInputRef}
        id="detailAttachmentInput"
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const target = event.currentTarget as HTMLInputElement;
          handleFilesSelected(target.files);
          target.value = '';
        }}
      />
    </footer>
  );
}
