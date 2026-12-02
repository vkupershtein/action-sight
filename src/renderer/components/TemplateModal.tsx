import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { buildAcceleratorFromKeyboardEvent } from '../modules/accelerators.js';
import { formatHotkeyForDisplay } from '../modules/utils.js';
import type { ActionModalsStore } from '../stores/action-modals-store';
import { useVanillaStore } from '../stores/use-store';

export interface TemplateModalProps {
  store: ActionModalsStore;
}

/**
 * Render the Add / Edit Action modal backed by ActionModalsStore.
 * @param {TemplateModalProps} props - Component props.
 * @returns {JSX.Element}
 */
export function TemplateModal({ store }: TemplateModalProps): JSX.Element {
  const isOpen = useVanillaStore(store, (state) => state.templateModalOpen);
  const editingTemplateId = useVanillaStore(store, (state) => state.editingTemplateId);
  const isChatTemplate = useVanillaStore(store, (state) => state.isChatTemplate);
  const draft = useVanillaStore(store, (state) => state.draft);
  const isRecordingHotkey = useVanillaStore(store, (state) => state.isRecordingHotkey);
  const recordingPreviewHotkey = useVanillaStore(store, (state) => state.recordingPreviewHotkey);
  const hotkeyStatus = useVanillaStore(store, (state) => state.hotkeyStatus);

  const backdropPointerDownRef = useRef<boolean>(false);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hotkeyInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    if (isRecordingHotkey) {
      hotkeyInputRef.current?.focus();
    }
  }, [isRecordingHotkey]);

  useLayoutEffect(() => {
    const selection = pendingSelectionRef.current;
    const textarea = promptTextareaRef.current;
    if (!selection || !textarea) return;
    pendingSelectionRef.current = null;
    textarea.focus();
    textarea.setSelectionRange(selection.start, selection.end);
  }, [draft.prompt]);

  const isEditing = editingTemplateId !== null;
  const isSubmitDisabled = !(draft.name.trim() && draft.prompt.trim());

  const hotkeyDisplayText = isRecordingHotkey
    ? formatHotkeyForDisplay(recordingPreviewHotkey || '') || 'Press key...'
    : formatHotkeyForDisplay(draft.templateHotkey || '') || 'Not Set';

  const hotkeyRawValue = isRecordingHotkey
    ? (recordingPreviewHotkey || '')
    : (draft.templateHotkey || '');

  /**
   * Insert a placeholder snippet at the textarea caret and schedule caret/selection placement.
   * @param {string} snippet - Placeholder string to insert.
   * @param {[number, number] | null} highlightOffsets - Optional relative [start, end] selection offsets.
   * @returns {void}
   */
  const insertPromptSnippet = (snippet: string, highlightOffsets: [number, number] | null): void => {
    const textarea = promptTextareaRef.current;
    const currentValue = draft.prompt;
    const caretStart = textarea && typeof textarea.selectionStart === 'number'
      ? textarea.selectionStart
      : currentValue.length;
    const caretEnd = textarea && typeof textarea.selectionEnd === 'number'
      ? textarea.selectionEnd
      : caretStart;

    const insertAt = caretEnd;
    const nextValue = currentValue.slice(0, insertAt) + snippet + currentValue.slice(insertAt);
    const nextStart = highlightOffsets ? insertAt + highlightOffsets[0] : insertAt + snippet.length;
    const nextEnd = highlightOffsets ? insertAt + highlightOffsets[1] : insertAt + snippet.length;

    pendingSelectionRef.current = { start: nextStart, end: nextEnd };
    store.getState().updateDraft({ prompt: nextValue });
  };

  const handleBackdropPointerDown = (event: PointerEvent): void => {
    backdropPointerDownRef.current = event.target === event.currentTarget;
  };

  const handleBackdropClick = (event: MouseEvent): void => {
    const isBackdropClick = event.target === event.currentTarget;
    if (isBackdropClick && backdropPointerDownRef.current) {
      void store.getState().closeTemplateModal();
    }
    backdropPointerDownRef.current = false;
  };

  const handleHotkeyKeyDown = (event: KeyboardEvent): void => {
    if (!isRecordingHotkey) return;
    event.preventDefault();
    event.stopPropagation();
    const parsed = buildAcceleratorFromKeyboardEvent(event);
    void store.getState().handleRecordedHotkey(parsed);
  };

  const handleFormSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    void store.getState().submitTemplateForm();
  };

  return (
    <div
      id="templateModal"
      className={isOpen ? 'modal active' : 'modal'}
      onPointerDown={handleBackdropPointerDown}
      onClick={handleBackdropClick}
    >
      <div className="modal-content template-modal-dialog">
        <div className="modal-header">
          <div className="modal-header-title-wrap">
            <svg className="modal-header-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M13.9619 13.0615V11.2373C13.9621 10.8151 14.3043 10.4728 14.7266 10.4727C15.1489 10.4727 15.492 10.815 15.4922 11.2373V13.0615C15.4921 13.7113 15.2387 14.3378 14.7842 14.8018C14.3292 15.266 13.7086 15.5293 13.0586 15.5293H11.2725C10.85 15.5293 10.5068 15.1871 10.5068 14.7646C10.5068 14.3422 10.85 14 11.2725 14H13.0586C13.2927 14 13.5207 13.9047 13.6914 13.7305C13.8625 13.5558 13.9618 13.3155 13.9619 13.0615ZM0 13.0215V11.1982C0 10.7757 0.342151 10.4326 0.764648 10.4326C1.18715 10.4326 1.5293 10.7757 1.5293 11.1982V13.0215C1.52932 13.2754 1.62874 13.5157 1.7998 13.6904C1.97047 13.8646 2.1985 13.9599 2.43262 13.96H4.21973C4.64194 13.9602 4.98427 14.3024 4.98438 14.7246C4.98438 15.1469 4.64201 15.49 4.21973 15.4902H2.43262C1.78249 15.4902 1.16205 15.2261 0.707031 14.7617C0.252486 14.2977 2.30008e-05 13.6713 0 13.0215ZM7 10.7646V8.5293H4.76465C4.34215 8.5293 4 8.18715 4 7.76465C4 7.34215 4.34215 7 4.76465 7H7V4.76465C7 4.34215 7.34215 4 7.76465 4C8.18715 4 8.5293 4.34215 8.5293 4.76465V7H10.7646C11.1871 7 11.5293 7.34215 11.5293 7.76465C11.5293 8.18715 11.1871 8.5293 10.7646 8.5293H8.5293V10.7646C8.5293 11.1871 8.18715 11.5293 7.76465 11.5293C7.34215 11.5293 7 11.1871 7 10.7646ZM0.0371094 4.33105V2.50781C0.0371326 1.85799 0.290571 1.23157 0.745117 0.767578C1.20014 0.303233 1.82061 0.0390778 2.4707 0.0390625H4.25684C4.67933 0.0390625 5.02246 0.38219 5.02246 0.804688C5.02235 1.22709 4.67927 1.56934 4.25684 1.56934H2.4707C2.23657 1.56934 2.00857 1.66464 1.83789 1.83887C1.66677 2.01361 1.56741 2.25381 1.56738 2.50781V4.33105C1.56738 4.75349 1.22514 5.09657 0.802734 5.09668C0.380237 5.09668 0.0371094 4.75355 0.0371094 4.33105ZM14 4.29199V2.46777C13.9999 2.21385 13.9006 1.97353 13.7295 1.79883C13.5588 1.62462 13.3308 1.52932 13.0967 1.5293H11.3096C10.8873 1.52904 10.5449 1.18699 10.5449 0.764648C10.5449 0.34231 10.8873 0.000257702 11.3096 0H13.0967C13.7468 2.48615e-05 14.3673 0.263204 14.8223 0.727539C15.2768 1.19148 15.5292 1.81802 15.5293 2.46777V4.29199C15.5291 4.71431 15.187 5.05664 14.7646 5.05664C14.3423 5.05664 14.0002 4.71431 14 4.29199Z" fill="#FF822E" />
            </svg>
            <h3 id="modalTitle">{isEditing ? 'EDIT ACTION' : 'ADD ACTION'}</h3>
          </div>
          <button
            type="button"
            className="close-btn modal-close-icon-btn"
            id="closeModal"
            aria-label="Close modal"
            onClick={() => {
              void store.getState().closeTemplateModal();
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M9.65979 0.318405C9.21209 -0.113814 8.49429 -0.1048 8.05769 0.338146L5 3.43947L3.47115 1.88881L1.94231 0.338146C1.50571 -0.1048 0.78791 -0.113813 0.340213 0.318405C-0.105632 0.748947 -0.114366 1.4544 0.320473 1.89556L3.15998 4.77558L3.38024 5L3.15998 5.22442L0.320473 8.10444C-0.114366 8.5456 -0.105632 9.25105 0.340213 9.68159C0.787909 10.1138 1.50571 10.1048 1.94231 9.66185L5 6.56053L8.05769 9.66185C8.49429 10.1048 9.21209 10.1138 9.65979 9.68159C10.1056 9.25105 10.1144 8.5456 9.67953 8.10444L6.84002 5.22442L6.61976 5L6.84002 4.77558L9.67953 1.89556C10.1144 1.4544 10.1056 0.748947 9.65979 0.318405Z" fill="currentColor" />
            </svg>
          </button>
        </div>
        <div className="modal-body template-modal-body">
          <form id="templateForm" onSubmit={handleFormSubmit}>
            <div className="modal-section-card">
              <label className="modal-section-label" htmlFor="templateName">Action Name</label>
              <input
                type="text"
                id="templateName"
                className="modal-text-input"
                required
                placeholder="e.g. Improve Text"
                autoComplete="off"
                value={draft.name}
                disabled={isChatTemplate}
                title={isChatTemplate ? 'The built-in Chat action cannot be renamed.' : ''}
                onInput={(event) => store.getState().updateDraft({ name: event.currentTarget.value })}
              />
            </div>

            <div className="modal-section-card">
              <div className="modal-section-header-row">
                <label className="modal-section-label" htmlFor="templatePrompt">Action Prompt</label>
                <div className="template-prompt-button-group">
                  <button
                    type="button"
                    id="insertInputPlaceholderBtn"
                    className="pill-btn-action"
                    title="Insert {{input}}"
                    onClick={() => insertPromptSnippet('{{input}}', null)}
                  >
                    <span className="pill-btn-plus">+</span>
                    <span>Placeholder</span>
                  </button>
                  <button
                    type="button"
                    id="insertParameterPlaceholderBtn"
                    className="pill-btn-action"
                    title="Insert {{Param: Option1, Option2}}"
                    onClick={() => insertPromptSnippet('{{Parameter: Option1, Option2}}', [2, 11])}
                  >
                    <span className="pill-btn-plus">+</span>
                    <span>Parameter</span>
                  </button>
                </div>
              </div>
              <textarea
                ref={promptTextareaRef}
                id="templatePrompt"
                className="modal-textarea"
                rows={4}
                required
                placeholder="Enter your prompt..."
                value={draft.prompt}
                onInput={(event) => store.getState().updateDraft({ prompt: event.currentTarget.value })}
              />
              <div className="modal-field-tip">
                Tip: Use <strong>{'{{input}}'}</strong> where selected text should be inserted.
              </div>
            </div>

            <div className="modal-section-card template-hotkey-group">
              <label className="modal-section-label" htmlFor="templateHotkeyInput">Action Shortcut</label>
              <div className="action-shortcut-row">
                <button
                  type="button"
                  id="recordTemplateHotkeyBtn"
                  className={isRecordingHotkey ? 'btn-pill-record recording' : 'btn-pill-record'}
                  onClick={() => {
                    void store.getState().toggleHotkeyRecording();
                  }}
                >
                  {isRecordingHotkey ? 'Recording...' : 'Record'}
                </button>
                <div className="bracket-shortcut-box" id="templateHotkeyDisplayBox">
                  <span className="bracket-bracket bracket-left">[</span>
                  <span id="templateHotkeyDisplayText" className="bracket-shortcut-value">
                    {hotkeyDisplayText}
                  </span>
                  <span className="bracket-bracket bracket-right">]</span>
                </div>
                <button
                  type="button"
                  id="clearTemplateHotkeyBtn"
                  className="btn-pill-clear"
                  disabled={!draft.templateHotkey}
                  onClick={() => store.getState().clearTemplateHotkey()}
                >
                  Clear
                </button>
                <input
                  ref={hotkeyInputRef}
                  type="text"
                  id="templateHotkeyInput"
                  className="visually-hidden"
                  readOnly
                  tabIndex={-1}
                  value={hotkeyRawValue}
                  onKeyDown={handleHotkeyKeyDown}
                />
              </div>
              <div
                id="templateHotkeyStatus"
                className={hotkeyStatus ? `hotkey-status hotkey-status-${hotkeyStatus.type}` : 'hotkey-status'}
                style={{ display: hotkeyStatus ? 'block' : 'none' }}
              >
                {hotkeyStatus?.message || ''}
              </div>
            </div>

            <div className="modal-section-card">
              <label className="modal-section-label" htmlFor="templateReasoningEffort">Reasoning Effort</label>
              <div className="custom-select-pill-wrap">
                <select
                  id="templateReasoningEffort"
                  className="custom-select-pill"
                  value={draft.reasoningEffort}
                  onChange={(event) => store.getState().updateDraft({ reasoningEffort: event.currentTarget.value })}
                >
                  <option value="none">Default (let model decide)</option>
                  <option value="minimal">Minimal</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="xhigh">X-High</option>
                </select>
                <svg className="select-chevron-icon" width="12" height="12" viewBox="0 0 12 12" fill="none">
                  <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
            </div>

            <div className="modal-section-card features-section">
              <label className="modal-section-label">Features</label>
              <div className="modal-checkboxes-stack">
                <label className="modal-checkbox-row">
                  <input
                    type="checkbox"
                    id="templateAllowPreSendInput"
                    className="modal-checkbox-input"
                    checked={draft.allowPreSendInput}
                    onChange={(event) => store.getState().updateDraft({ allowPreSendInput: event.currentTarget.checked })}
                  />
                  <span className="modal-checkbox-custom" aria-hidden="true" />
                  <span className="modal-checkbox-text">Chat mode</span>
                </label>
                <label className="modal-checkbox-row">
                  <input
                    type="checkbox"
                    id="templateAllowScreenshotInput"
                    className="modal-checkbox-input"
                    checked={draft.allowScreenshotInput}
                    onChange={(event) => store.getState().updateDraft({ allowScreenshotInput: event.currentTarget.checked })}
                  />
                  <span className="modal-checkbox-custom" aria-hidden="true" />
                  <span className="modal-checkbox-text">Screenshot mode</span>
                </label>
                <label className="modal-checkbox-row">
                  <input
                    type="checkbox"
                    id="templateEnableWebAccess"
                    className="modal-checkbox-input"
                    checked={draft.enableWebAccess}
                    onChange={(event) => store.getState().updateDraft({ enableWebAccess: event.currentTarget.checked })}
                  />
                  <span className="modal-checkbox-custom" aria-hidden="true" />
                  <span className="modal-checkbox-text">Web access mode</span>
                </label>
              </div>
            </div>

            <div className="modal-submit-row">
              <button
                type="submit"
                id="templateSubmitBtn"
                className="btn-action-submit"
                disabled={isSubmitDisabled}
              >
                {isEditing ? 'Save Changes' : 'Add Action'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
