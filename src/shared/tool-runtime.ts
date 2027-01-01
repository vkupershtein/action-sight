export type ToolRiskTier = 'read' | 'write' | 'destructive';

export type ToolSource = 'builtin' | 'mcp';

export type ToolLifecycleStatus =
  | 'running'
  | 'awaiting-approval'
  | 'completed'
  | 'denied'
  | 'blocked'
  | 'error'
  | 'cancelled';

export type ToolApprovalDecisionAction = 'allow-once' | 'allow-chat' | 'deny';

export interface ToolApprovalDecision {
  requestId: string;
  action: ToolApprovalDecisionAction;
  note?: string;
}

export interface ToolApprovalKeyValuePreview {
  kind: 'key-value';
  title: string;
  subtitle?: string;
  entries: Array<{ key: string; value: string }>;
}

export interface ToolApprovalDiffPreview {
  kind: 'diff';
  title: string;
  subtitle?: string;
  filePath: string;
  unifiedDiff: string;
  addedLines?: number;
  removedLines?: number;
}

export interface ToolApprovalActionSummaryPreview {
  kind: 'action-summary';
  title: string;
  subtitle?: string;
  summary: string;
  details?: Array<{ label: string; value: string }>;
  dangerNote?: string;
}

export type ToolApprovalPreview =
  | ToolApprovalKeyValuePreview
  | ToolApprovalDiffPreview
  | ToolApprovalActionSummaryPreview;

export interface ToolApprovalRequest {
  requestId: string;
  callId: string;
  conversationId: string;
  turnIndex: number;
  toolName: string;
  displayName: string;
  riskTier: 'write' | 'destructive';
  scopeKey: string;
  scopeLabel?: string;
  preview: ToolApprovalPreview;
  requestedAt: string;
}

export interface ToolActivityEntry {
  callId: string;
  toolName: string;
  displayName: string;
  riskTier: ToolRiskTier;
  source: ToolSource;
  status: ToolLifecycleStatus;
  inputSummary?: string;
  resultSummary?: string;
  errorMessage?: string;
  autoApproved?: boolean;
  approvalDecision?: ToolApprovalDecisionAction | 'auto';
  denialNote?: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
}

export interface ToolActivityGroup {
  groupId: string;
  toolName: string;
  displayName: string;
  entries: ToolActivityEntry[];
  latestStatus: ToolLifecycleStatus;
  hasRunning: boolean;
  hasAttention: boolean;
}

export type ToolLifecycleEvent =
  | {
    type: 'tool-start';
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    entry: ToolActivityEntry;
  }
  | {
    type: 'tool-approval-required';
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    request: ToolApprovalRequest;
  }
  | {
    type: 'tool-approval-resolved';
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    requestId: string;
    callId: string;
    action: ToolApprovalDecisionAction | 'auto' | 'cancelled';
    note?: string;
    autoApproved?: boolean;
  }
  | {
    type: 'tool-result';
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    entry: ToolActivityEntry;
  }
  | {
    type: 'tool-error';
    conversationId: string;
    turnIndex: number;
    streamTarget: 'main' | 'review';
    entry: ToolActivityEntry;
  };

export interface ToolApprovalSettings {
  autoApproveWrites: boolean;
  blockedFilePatterns: string[];
}

export const DEFAULT_BLOCKED_FILE_PATTERNS: readonly string[] = [
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '!.env.template',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa',
  'id_ed25519',
  '.npmrc',
  '.pypirc'
];

export const DEFAULT_TOOL_APPROVAL_SETTINGS: ToolApprovalSettings = {
  autoApproveWrites: false,
  blockedFilePatterns: [...DEFAULT_BLOCKED_FILE_PATTERNS]
};

const MAX_BLOCKED_PATTERNS = 100;
const MAX_BLOCKED_PATTERN_LENGTH = 200;
const MAX_PERSISTED_TOOL_ENTRIES = 50;
const MAX_SUMMARY_LENGTH = 160;

const TOOL_DISPLAY_NAMES: Record<string, string> = {
  web_search: 'Web search',
  fetch_web_page: 'Fetch webpage',
  fetch_youtube_transcript: 'YouTube transcript',
  read_attachment: 'Read attached file',
  search_attachment: 'Search attached file',
  inspect_video_frames: 'Inspect video frames',
  read_video_transcript: 'Read video transcript',
  search_video_transcript: 'Search video transcript',
  list_directory: 'List directory',
  search_files: 'Search files',
  read_file: 'Read file',
  inspect_media: 'Inspect media',
  edit_file: 'Edit file',
  write_file: 'Write file',
  move_file: 'Move file',
  create_directory: 'Create folder',
  delete_file: 'Delete file'
};

/**
 * Truncate and collapse whitespace in a summary string for compact display and persistence.
 * @param value Raw text value.
 * @param maxLength Maximum allowed character length.
 * @returns Normalized string or undefined when empty.
 */
export function truncateToolSummary(value: unknown, maxLength = MAX_SUMMARY_LENGTH): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return undefined;
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 3))}...`;
}

/**
 * Return a human-readable display label for a tool name.
 * @param toolName Registered or sanitized tool name.
 * @returns User-facing display label.
 */
export function getToolDisplayName(toolName: string): string {
  const known = TOOL_DISPLAY_NAMES[toolName];
  if (known) {
    return known;
  }
  const stripped = toolName.startsWith('mcp_')
    ? toolName.replace(/^mcp_[^_]+__/, '')
    : toolName;
  const words = stripped
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words) {
    return 'Tool';
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Normalize raw blocked-file patterns from an array or newline-separated string.
 * @param raw Candidate pattern list from settings or IPC input.
 * @returns Deduplicated, trimmed, bounded pattern list.
 */
export function normalizeBlockedFilePatterns(raw: unknown): string[] {
  const source: unknown[] = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/\r?\n/) : []);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of source) {
    if (typeof item !== 'string') {
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > MAX_BLOCKED_PATTERN_LENGTH) {
      continue;
    }
    const dedupeKey = trimmed.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    result.push(trimmed);
    if (result.length >= MAX_BLOCKED_PATTERNS) {
      break;
    }
  }

  return result;
}

/**
 * Convert a glob pattern supporting `*`, `?`, and `**` into a case-insensitive RegExp.
 * @param pattern Glob pattern without a leading negation `!`.
 * @returns Compiled regular expression.
 */
function compileGlobPattern(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  let regexStr = '^';
  let index = 0;

  while (index < normalized.length) {
    const ch = normalized[index];
    if (ch === '*') {
      if (normalized[index + 1] === '*') {
        if (normalized[index + 2] === '/') {
          regexStr += '(?:.*/)?';
          index += 3;
          continue;
        }
        regexStr += '.*';
        index += 2;
        continue;
      }
      regexStr += '[^/]*';
      index += 1;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      index += 1;
      continue;
    }
    if (/[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
    index += 1;
  }

  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

/**
 * Normalize a filesystem or relative path into forward-slash segments for glob matching.
 * @param targetPath Candidate file or directory path.
 * @returns Normalized slash path and basename.
 */
function normalizePathForMatching(targetPath: string): {
  fullPath: string;
  baseName: string;
  suffixes: string[];
} {
  const cleaned = targetPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const segments = cleaned.split('/').filter((segment) => segment.length > 0);
  const baseName = segments.length > 0 ? segments[segments.length - 1] : cleaned;
  const suffixes: string[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    suffixes.push(segments.slice(i).join('/'));
  }
  return {
    fullPath: cleaned,
    baseName,
    suffixes
  };
}

/**
 * Determine whether a candidate file path is blocked by an ordered list of glob patterns.
 * Negation rules prefixed with `!` override earlier matches in order (for example `!.env.example`).
 * @param targetPath File or directory path to test.
 * @param patterns Ordered blocked-file patterns.
 * @returns True when the final matching state blocks access to the path.
 */
export function matchesBlockedFilePatterns(targetPath: string, patterns: readonly string[]): boolean {
  const trimmedPath = targetPath.trim();
  if (!trimmedPath || patterns.length === 0) {
    return false;
  }

  const normalized = normalizePathForMatching(trimmedPath);
  let blocked = false;

  for (const rawPattern of patterns) {
    const trimmed = rawPattern.trim();
    if (!trimmed) {
      continue;
    }
    const isNegation = trimmed.startsWith('!');
    const patternBody = (isNegation ? trimmed.slice(1) : trimmed).trim();
    if (!patternBody) {
      continue;
    }
    const hasSlash = patternBody.includes('/') || patternBody.includes('\\');
    const regex = compileGlobPattern(patternBody);
    const matched = hasSlash
      ? regex.test(normalized.fullPath) || normalized.suffixes.some((suffix) => regex.test(suffix))
      : regex.test(normalized.baseName);

    if (matched) {
      blocked = !isNegation;
    }
  }

  return blocked;
}

/**
 * Validate whether an unknown string is a supported ToolRiskTier.
 * @param value Candidate value.
 * @returns Normalized ToolRiskTier.
 */
function normalizeRiskTier(value: unknown): ToolRiskTier {
  if (value === 'write' || value === 'destructive') {
    return value;
  }
  return 'read';
}

/**
 * Validate whether an unknown string is a supported ToolSource.
 * @param value Candidate value.
 * @returns Normalized ToolSource.
 */
function normalizeToolSource(value: unknown): ToolSource {
  return value === 'mcp' ? 'mcp' : 'builtin';
}

/**
 * Validate whether an unknown string is a supported ToolLifecycleStatus.
 * @param value Candidate value.
 * @returns Normalized ToolLifecycleStatus.
 */
function normalizeLifecycleStatus(value: unknown): ToolLifecycleStatus {
  switch (value) {
    case 'running':
    case 'awaiting-approval':
    case 'completed':
    case 'denied':
    case 'blocked':
    case 'error':
    case 'cancelled':
      return value;
    default:
      return 'completed';
  }
}

/**
 * Validate whether an unknown string is a supported approval decision value.
 * @param value Candidate value.
 * @returns Normalized approval decision or undefined.
 */
function normalizeApprovalDecision(value: unknown): ToolApprovalDecisionAction | 'auto' | undefined {
  if (value === 'allow-once' || value === 'allow-chat' || value === 'deny' || value === 'auto') {
    return value;
  }
  return undefined;
}

/**
 * Strip transient payloads and bound summary lengths for safe history persistence and sync.
 * @param entries Live or completed tool activity entries.
 * @returns Compacted array of finalized ToolActivityEntry items.
 */
export function compactToolActivityForPersistence(entries: readonly ToolActivityEntry[]): ToolActivityEntry[] {
  const compacted: ToolActivityEntry[] = [];

  for (const entry of entries) {
    if (entry.status === 'running' || entry.status === 'awaiting-approval') {
      continue;
    }
    const callId = truncateToolSummary(entry.callId, 120);
    const toolName = truncateToolSummary(entry.toolName, 64);
    if (!callId || !toolName) {
      continue;
    }
    const item: ToolActivityEntry = {
      callId,
      toolName,
      displayName: truncateToolSummary(entry.displayName, 80) || getToolDisplayName(toolName),
      riskTier: normalizeRiskTier(entry.riskTier),
      source: normalizeToolSource(entry.source),
      status: normalizeLifecycleStatus(entry.status),
      startedAt: typeof entry.startedAt === 'string' && entry.startedAt ? entry.startedAt : new Date().toISOString()
    };

    const inputSummary = truncateToolSummary(entry.inputSummary);
    const resultSummary = truncateToolSummary(entry.resultSummary);
    const errorMessage = truncateToolSummary(entry.errorMessage);
    const denialNote = truncateToolSummary(entry.denialNote);

    if (inputSummary) item.inputSummary = inputSummary;
    if (resultSummary) item.resultSummary = resultSummary;
    if (errorMessage) item.errorMessage = errorMessage;
    if (denialNote) item.denialNote = denialNote;
    if (entry.autoApproved) item.autoApproved = true;
    if (entry.approvalDecision) item.approvalDecision = entry.approvalDecision;
    if (typeof entry.completedAt === 'string' && entry.completedAt) item.completedAt = entry.completedAt;
    if (typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
      item.durationMs = Math.round(entry.durationMs);
    }

    compacted.push(item);
    if (compacted.length >= MAX_PERSISTED_TOOL_ENTRIES) {
      break;
    }
  }

  return compacted;
}

/**
 * Serialize compacted tool activity entries for SQLite storage.
 * @param entries Live or completed tool activity entries.
 * @returns JSON string or null when empty.
 */
export function serializeToolActivity(entries: readonly ToolActivityEntry[] | null | undefined): string | null {
  if (!entries || entries.length === 0) {
    return null;
  }
  const compacted = compactToolActivityForPersistence(entries);
  if (compacted.length === 0) {
    return null;
  }
  return JSON.stringify(compacted);
}

/**
 * Parse and validate persisted `tool_activity_json` from SQLite or sync payloads.
 * @param raw Raw JSON string or unknown value.
 * @returns Validated array of ToolActivityEntry items.
 */
export function parseToolActivityJson(raw: unknown): ToolActivityEntry[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const candidates: ToolActivityEntry[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== 'object') {
        continue;
      }
      const record = row as Record<string, unknown>;
      const callId = typeof record.callId === 'string' ? record.callId : '';
      const toolName = typeof record.toolName === 'string' ? record.toolName : '';
      if (!callId || !toolName) {
        continue;
      }
      candidates.push({
        callId,
        toolName,
        displayName: typeof record.displayName === 'string' ? record.displayName : getToolDisplayName(toolName),
        riskTier: normalizeRiskTier(record.riskTier),
        source: normalizeToolSource(record.source),
        status: normalizeLifecycleStatus(record.status),
        inputSummary: typeof record.inputSummary === 'string' ? record.inputSummary : undefined,
        resultSummary: typeof record.resultSummary === 'string' ? record.resultSummary : undefined,
        errorMessage: typeof record.errorMessage === 'string' ? record.errorMessage : undefined,
        autoApproved: record.autoApproved === true ? true : undefined,
        approvalDecision: normalizeApprovalDecision(record.approvalDecision),
        denialNote: typeof record.denialNote === 'string' ? record.denialNote : undefined,
        startedAt: typeof record.startedAt === 'string' ? record.startedAt : new Date().toISOString(),
        completedAt: typeof record.completedAt === 'string' ? record.completedAt : undefined,
        durationMs: typeof record.durationMs === 'number' ? record.durationMs : undefined
      });
    }
    return compactToolActivityForPersistence(candidates);
  } catch {
    return [];
  }
}

/**
 * Group consecutive tool activity entries sharing the same tool name while preserving phase order.
 * @param entries Ordered tool activity entries for a turn.
 * @returns Consecutive groups ready for compact rendering.
 */
export function groupConsecutiveToolActivity(entries: readonly ToolActivityEntry[]): ToolActivityGroup[] {
  const groups: ToolActivityGroup[] = [];

  for (const entry of entries) {
    const previous = groups.length > 0 ? groups[groups.length - 1] : null;
    if (previous && previous.toolName === entry.toolName) {
      previous.entries.push(entry);
      previous.latestStatus = entry.status;
      if (entry.status === 'running' || entry.status === 'awaiting-approval') {
        previous.hasRunning = true;
      }
      if (entry.status === 'denied' || entry.status === 'blocked' || entry.status === 'error') {
        previous.hasAttention = true;
      }
      continue;
    }

    groups.push({
      groupId: `${entry.toolName}-${entry.callId}`,
      toolName: entry.toolName,
      displayName: entry.displayName,
      entries: [entry],
      latestStatus: entry.status,
      hasRunning: entry.status === 'running' || entry.status === 'awaiting-approval',
      hasAttention: entry.status === 'denied' || entry.status === 'blocked' || entry.status === 'error'
    });
  }

  return groups;
}

/**
 * Format a compact single-line summary for a turn's tool activity toggle header.
 * @param entries Tool activity entries for a turn.
 * @returns Concise summary string such as `Used 3 tools · Web search ×2, Fetch webpage`.
 */
export function formatToolActivitySummaryLine(entries: readonly ToolActivityEntry[]): string {
  const count = entries.length;
  if (count === 0) {
    return '';
  }
  const hasRunning = entries.some((entry) => entry.status === 'running');
  const hasPendingApproval = entries.some((entry) => entry.status === 'awaiting-approval');

  const prefix = hasPendingApproval
    ? 'Waiting for approval'
    : (hasRunning
      ? `Running ${count} ${count === 1 ? 'tool' : 'tools'}`
      : `Used ${count} ${count === 1 ? 'tool' : 'tools'}`);

  const groups = groupConsecutiveToolActivity(entries);
  const groupLabels = groups.slice(0, 4).map((group) => (
    group.entries.length > 1
      ? `${group.displayName} ×${group.entries.length}`
      : group.displayName
  ));
  const suffix = groups.length > 4 ? `${groupLabels.join(', ')}, +${groups.length - 4}` : groupLabels.join(', ');
  return suffix ? `${prefix} · ${suffix}` : prefix;
}
