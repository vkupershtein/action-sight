import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type {
  ToolApprovalDecision,
  ToolApprovalPreview,
  ToolApprovalRequest
} from '../../shared/tool-runtime';

export interface ToolApprovalCardProps {
  request: ToolApprovalRequest;
  queuedCount: number;
  isResolving: boolean;
  onResolve: (decision: ToolApprovalDecision) => void;
}

/**
 * Render the structured preview body for a pending tool approval card.
 * @param props Preview payload.
 * @returns JSX element for key/value, diff, or action-summary layouts.
 */
function ToolApprovalPreviewBody({ preview }: { preview: ToolApprovalPreview }): JSX.Element {
  if (preview.kind === 'diff') {
    const lines = preview.unifiedDiff.split(/\r?\n/);
    return (
      <div className="tool-diff-viewer">
        <div className="tool-diff-header">
          <span className="tool-diff-path" title={preview.filePath}>{preview.filePath}</span>
          <span className="tool-diff-stats">
            {typeof preview.addedLines === 'number' ? (
              <span className="tool-diff-stat-add">+{preview.addedLines}</span>
            ) : null}
            {typeof preview.removedLines === 'number' ? (
              <span className="tool-diff-stat-remove">-{preview.removedLines}</span>
            ) : null}
          </span>
        </div>
        <pre className="tool-diff-body">
          {lines.map((line, idx) => {
            const lineClass = line.startsWith('+') && !line.startsWith('+++')
              ? 'tool-diff-line is-added'
              : (line.startsWith('-') && !line.startsWith('---')
                ? 'tool-diff-line is-removed'
                : (line.startsWith('@@') ? 'tool-diff-line is-hunk' : 'tool-diff-line'));
            return (
              <span key={`diff-line-${idx}`} className={lineClass}>
                {line || ' '}
              </span>
            );
          })}
        </pre>
      </div>
    );
  }

  if (preview.kind === 'action-summary') {
    return (
      <div className="tool-action-summary">
        <div className="tool-action-summary-text">{preview.summary}</div>
        {preview.details && preview.details.length > 0 ? (
          <dl className="tool-kv-list">
            {preview.details.map((item, idx) => (
              <div key={`summary-detail-${idx}`} className="tool-kv-row">
                <dt className="tool-kv-key">{item.label}</dt>
                <dd className="tool-kv-value">{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {preview.dangerNote ? (
          <div className="tool-action-danger-note">{preview.dangerNote}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="tool-kv-container">
      {preview.entries.length > 0 ? (
        <dl className="tool-kv-list">
          {preview.entries.map((entry, idx) => (
            <div key={`kv-${entry.key}-${idx}`} className="tool-kv-row">
              <dt className="tool-kv-key">{entry.key}</dt>
              <dd className="tool-kv-value">{entry.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="tool-kv-empty">No arguments provided.</div>
      )}
    </div>
  );
}

/**
 * Render an inline native approval card strictly outside markdown content.
 * Supports Allow once, Allow for this chat (write tools only), and Deny with optional note.
 * @param props Approval card props.
 * @returns JSX element.
 */
export function ToolApprovalCard({
  request,
  queuedCount,
  isResolving,
  onResolve
}: ToolApprovalCardProps): JSX.Element {
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [denyNote, setDenyNote] = useState('');
  const isDestructive = request.riskTier === 'destructive';

  const submitDecision = (action: ToolApprovalDecision['action']): void => {
    const trimmedNote = denyNote.trim();
    onResolve({
      requestId: request.requestId,
      action,
      ...(action === 'deny' && trimmedNote ? { note: trimmedNote } : {})
    });
    setDenyNote('');
    setShowNoteInput(false);
  };

  return (
    <div
      className={`tool-approval-card ${isDestructive ? 'is-destructive' : 'is-write'}`}
      role="region"
      aria-label={`Permission required for ${request.displayName}`}
    >
      <div className="tool-approval-header">
        <div className="tool-approval-title-group">
          <span className="tool-approval-shield" aria-hidden="true">
            {isDestructive ? '!' : '⛨'}
          </span>
          <span className="tool-approval-title">{request.preview.title || request.displayName}</span>
          <span className={`tool-risk-badge ${isDestructive ? 'is-destructive' : 'is-write'}`}>
            {isDestructive ? 'Destructive' : 'Write'}
          </span>
        </div>
        <div className="tool-approval-meta">
          {request.scopeLabel ? (
            <span className="tool-approval-scope" title={request.scopeKey}>
              {request.scopeLabel}
            </span>
          ) : null}
          {queuedCount > 1 ? (
            <span className="tool-approval-queue-badge">1 of {queuedCount} pending</span>
          ) : null}
        </div>
      </div>

      {request.preview.subtitle ? (
        <div className="tool-approval-subtitle">{request.preview.subtitle}</div>
      ) : null}

      <div className="tool-approval-preview">
        <ToolApprovalPreviewBody preview={request.preview} />
      </div>

      {showNoteInput ? (
        <div className="tool-approval-note-row">
          <input
            type="text"
            className="tool-approval-note-input"
            placeholder="Optional note for the assistant (e.g., use a different filename)..."
            value={denyNote}
            disabled={isResolving}
            onInput={(event) => setDenyNote((event.currentTarget as HTMLInputElement).value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !isResolving) {
                event.preventDefault();
                submitDecision('deny');
              }
            }}
          />
        </div>
      ) : null}

      <div className="tool-approval-actions">
        <button
          type="button"
          className="btn btn-primary tool-approval-btn"
          disabled={isResolving}
          onClick={() => submitDecision('allow-once')}
        >
          Allow once
        </button>
        {!isDestructive ? (
          <button
            type="button"
            className="btn btn-secondary tool-approval-btn"
            disabled={isResolving}
            onClick={() => submitDecision('allow-chat')}
          >
            Allow for this chat
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-outline tool-approval-btn tool-approval-deny-btn"
          disabled={isResolving}
          onClick={() => submitDecision('deny')}
        >
          Deny
        </button>
        <button
          type="button"
          className="tool-approval-note-toggle"
          disabled={isResolving}
          onClick={() => setShowNoteInput((prev) => !prev)}
        >
          {showNoteInput ? 'Hide note' : 'Add note'}
        </button>
      </div>
    </div>
  );
}
