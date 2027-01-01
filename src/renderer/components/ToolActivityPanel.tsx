import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import {
  formatToolActivitySummaryLine,
  groupConsecutiveToolActivity,
  type ToolActivityEntry,
  type ToolActivityGroup,
  type ToolLifecycleStatus
} from '../../shared/tool-runtime';

export interface ToolActivityPanelProps {
  entries: ToolActivityEntry[];
  isLive?: boolean;
}

/**
 * Format a millisecond duration as a compact human-readable label.
 * @param durationMs Duration in milliseconds.
 * @returns Formatted duration label or empty string.
 */
function formatDurationLabel(durationMs?: number): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return '';
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * Resolve a compact status badge label for a tool activity entry.
 * @param entry Tool activity entry.
 * @returns Status label string.
 */
function getStatusBadgeLabel(entry: ToolActivityEntry): string {
  if (entry.status === 'completed' && entry.autoApproved) {
    return 'Auto-approved';
  }
  switch (entry.status) {
    case 'running':
      return 'Running';
    case 'awaiting-approval':
      return 'Awaiting approval';
    case 'completed':
      return 'Completed';
    case 'denied':
      return 'Denied';
    case 'blocked':
      return 'Blocked';
    case 'error':
      return 'Error';
    case 'cancelled':
      return 'Cancelled';
  }
}

/**
 * Map a tool lifecycle status to a compact CSS badge modifier class.
 * @param status Lifecycle status.
 * @returns Modifier class name.
 */
function getStatusModifier(status: ToolLifecycleStatus): string {
  switch (status) {
    case 'completed':
      return 'is-completed';
    case 'running':
    case 'awaiting-approval':
      return 'is-running';
    case 'blocked':
    case 'denied':
    case 'error':
      return 'is-attention';
    case 'cancelled':
      return 'is-muted';
  }
}

/**
 * Render one individual tool call detail row inside an expanded activity group.
 * @param props Entry row props.
 * @returns JSX element.
 */
function ToolActivityEntryRow({ entry }: { entry: ToolActivityEntry }): JSX.Element {
  const duration = formatDurationLabel(entry.durationMs);
  const badgeLabel = getStatusBadgeLabel(entry);
  const detailText = entry.denialNote
    ? `Note: ${entry.denialNote}`
    : (entry.errorMessage || entry.resultSummary || '');

  return (
    <div className={`tool-activity-row ${getStatusModifier(entry.status)}`}>
      <div className="tool-activity-row-main">
        <span className="tool-activity-row-name">{entry.displayName}</span>
        {entry.inputSummary ? (
          <span className="tool-activity-row-input" title={entry.inputSummary}>
            {entry.inputSummary}
          </span>
        ) : null}
        <span className={`tool-status-badge ${getStatusModifier(entry.status)}`}>{badgeLabel}</span>
        {duration ? <span className="tool-activity-row-duration">{duration}</span> : null}
      </div>
      {detailText ? (
        <div className="tool-activity-row-detail" title={detailText}>
          {detailText}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Render one consecutive tool-call group, collapsing repeated calls of the same tool behind a toggle.
 * @param props Group props.
 * @returns JSX element.
 */
function ToolActivityGroupItem({ group }: { group: ToolActivityGroup }): JSX.Element {
  const [groupExpanded, setGroupExpanded] = useState(group.hasRunning);
  if (group.entries.length === 1) {
    return <ToolActivityEntryRow entry={group.entries[0]} />;
  }

  const badgeModifier = group.hasRunning
    ? 'is-running'
    : (group.hasAttention ? 'is-attention' : getStatusModifier(group.latestStatus));
  const latestLabel = group.hasRunning
    ? 'Running'
    : (group.hasAttention ? 'Needs review' : 'Completed');

  return (
    <div className="tool-activity-group">
      <button
        type="button"
        className="tool-activity-group-toggle"
        aria-expanded={groupExpanded}
        onClick={() => setGroupExpanded((prev) => !prev)}
      >
        <span className="tool-activity-chevron" aria-hidden="true">{groupExpanded ? '▾' : '▸'}</span>
        <span className="tool-activity-row-name">{group.displayName}</span>
        <span className="tool-activity-group-count">×{group.entries.length}</span>
        <span className={`tool-status-badge ${badgeModifier}`}>{latestLabel}</span>
      </button>
      {groupExpanded ? (
        <div className="tool-activity-group-items">
          {group.entries.map((entry) => (
            <ToolActivityEntryRow key={entry.callId} entry={entry} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Render a compact collapsible tool-activity panel strictly outside the assistant markdown container.
 * Collapses to a single summary line when finished; shows active item details while running.
 * @param props Panel props.
 * @returns JSX element or null when there are no tool entries.
 */
export function ToolActivityPanel({ entries, isLive = false }: ToolActivityPanelProps): JSX.Element | null {
  const [expanded, setExpanded] = useState(false);

  if (entries.length === 0) {
    return null;
  }

  const summaryLine = formatToolActivitySummaryLine(entries);
  const groups = groupConsecutiveToolActivity(entries);
  const activeEntry = isLive
    ? [...entries].reverse().find((entry) => entry.status === 'running' || entry.status === 'awaiting-approval') ?? null
    : null;
  const hasAttention = entries.some(
    (entry) => entry.status === 'blocked' || entry.status === 'denied' || entry.status === 'error'
  );
  const panelStateClass = isLive
    ? 'is-live'
    : (hasAttention ? 'is-attention' : 'is-complete');

  return (
    <div className={`tool-activity-panel ${panelStateClass}`}>
      <button
        type="button"
        className="tool-activity-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="tool-activity-chevron" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        <span className="tool-activity-dot" aria-hidden="true" />
        <span className="tool-activity-summary">{summaryLine}</span>
      </button>

      {!expanded && activeEntry ? (
        <div className="tool-activity-live-line">
          <span className="tool-activity-live-name">{activeEntry.displayName}</span>
          {activeEntry.inputSummary ? (
            <span className="tool-activity-live-input">{activeEntry.inputSummary}</span>
          ) : null}
        </div>
      ) : null}

      {expanded ? (
        <div className="tool-activity-list">
          {groups.map((group) => (
            <ToolActivityGroupItem key={group.groupId} group={group} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
