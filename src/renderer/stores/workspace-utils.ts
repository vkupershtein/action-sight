import type {
  ActionTemplate,
  ConversationMetadata,
  InteractionRecord,
  OneOffActionFolderSummary,
  ReasoningEffort
} from '../../types/electron-api';
import {
  parseStoredAttachmentsJson,
  type AttachmentKind,
  type PendingAttachmentInput,
  type StoredAttachmentMeta
} from '../../shared/attachments';
import { classifyMediaPath } from '../../shared/media';
import type { TurnUsage } from '../../shared/token-usage';
import type { ToolActivityEntry } from '../../shared/tool-runtime';

export type UiMode = 'main' | 'review-compact' | 'review-expanded';
export type SidebarTab = 'tools' | 'history';

export interface NormalizedTemplate extends ActionTemplate {
  id: number;
  allowPreSendInput: boolean;
  allowScreenshotInput: boolean;
  enableWebSearch: boolean;
  enableWebFetch: boolean;
}

export interface ConversationSummary {
  id: string;
  turns: Array<InteractionRecord | ConversationMetadata>;
  latest: InteractionRecord | ConversationMetadata | null;
  latestTime: number;
}

export interface InlineAttachmentEntry {
  kind: 'inline';
  type: AttachmentKind;
  name: string;
  dataUrl: string;
  mimeType?: string;
  sizeBytes?: number;
  charCount?: number;
  truncated?: boolean;
  truncationSummary?: string;
  embeddedImageCount?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  frameCount?: number;
  isAnimated?: boolean;
  hasAudio?: boolean;
  previewDataUrl?: string;
}

export interface FileRefAttachmentEntry {
  kind: 'fileRef';
  type: AttachmentKind;
  name: string;
  path: string;
  mimeType?: string;
  sizeBytes?: number;
  charCount?: number;
  truncated?: boolean;
  truncationSummary?: string;
  embeddedImageCount?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  frameCount?: number;
  isAnimated?: boolean;
  hasAudio?: boolean;
  previewDataUrl?: string;
}

export type AttachmentEntry = InlineAttachmentEntry | FileRefAttachmentEntry;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'status';
  content: string;
  timestampIso: string;
  turnIndex?: number;
  attachments?: StoredAttachmentMeta[];
  usage?: TurnUsage | null;
  toolActivity?: ToolActivityEntry[];
}

export interface RequestMessage {
  role: 'user' | 'assistant';
  content: string;
  attachments?: StoredAttachmentMeta[];
}

export interface TemplateParameterDef {
  name: string;
  options: string[];
}

export interface RequestAttachmentPart {
  type: 'image_url' | 'file';
  image_url?: { url: string };
  file?: { filename: string; file_data: string };
}

export const DELETED_ACTIONS_FOLDER_KEY = 'deleted-actions';
export const INLINE_ACTION_FOLDER_KEY = 'inline-action';
export const ACTION_FOLDER_KEY_PREFIX = 'action:';

export interface OneOffFolderMeta {
  folderKey: string;
  templateId: number | null;
  name: string;
  isDeletedGroup: boolean;
}

const templateParamsCache = new Map<string, Record<string, string>>();

/**
 * Normalize one template identifier from an unknown value.
 * @param {unknown} value - Raw identifier value.
 * @returns {number | null}
 */
export function toTemplateId(value: unknown): number | null {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return numeric;
}

/**
 * Normalize one action template object from IPC into canonical camelCase and snake_case flags.
 * @param {ActionTemplate} template - Raw template record.
 * @returns {NormalizedTemplate}
 */
export function normalizeTemplate(template: ActionTemplate): NormalizedTemplate {
  const raw = template as ActionTemplate & {
    allowPreSendInput?: boolean;
    allowScreenshotInput?: boolean;
    enableWebSearch?: boolean;
    enableWebFetch?: boolean;
  };
  return {
    ...template,
    id: Number(template.id),
    allowPreSendInput: Boolean(raw.allowPreSendInput ?? template.allow_pre_send_input),
    allowScreenshotInput: Boolean(raw.allowScreenshotInput ?? template.allow_screenshot_input),
    enableWebSearch: Boolean(raw.enableWebSearch ?? template.enable_web_search),
    enableWebFetch: Boolean(raw.enableWebFetch ?? template.enable_web_fetch)
  };
}

/**
 * Check whether one template represents the protected built-in Chat action.
 * @param {Partial<ActionTemplate> | null | undefined} tool - Template record.
 * @returns {boolean}
 */
export function isChatTool(tool: Partial<ActionTemplate> | null | undefined): boolean {
  if (!tool || typeof tool !== 'object') {
    return false;
  }
  const nameMatch = String(tool.name || '').trim().toLowerCase() === 'chat';
  const syncIdMatch = String(tool.sync_id || '').trim().toLowerCase() === 'chat-basic';
  return nameMatch || syncIdMatch;
}

/**
 * Resolve the startup/fallback tool ID: pinned default, then Chat, then first available template.
 * @param {NormalizedTemplate[]} templates - Available templates.
 * @param {number | null} defaultTemplateId - Pinned default template ID.
 * @returns {number | null}
 */
export function getDefaultOrChatToolId(
  templates: NormalizedTemplate[],
  defaultTemplateId: number | null
): number | null {
  if (!Array.isArray(templates) || templates.length === 0) {
    return null;
  }
  const pinnedId = toTemplateId(defaultTemplateId);
  if (pinnedId && templates.some((t) => Number(t.id) === pinnedId)) {
    return pinnedId;
  }
  const chatTool = templates.find((t) => isChatTool(t));
  if (chatTool && toTemplateId(chatTool.id)) {
    return Number(chatTool.id);
  }
  return toTemplateId(templates[0]?.id);
}

/**
 * Order templates for sidebar and Quick Access: pinned first, then Chat, then remaining actions.
 * @param {T[]} templates - Templates to order.
 * @param {number | null} defaultTemplateId - Pinned default template ID.
 * @returns {T[]}
 */
export function getOrderedToolsForSidebar<T extends Partial<ActionTemplate>>(
  templates: T[],
  defaultTemplateId: number | null
): T[] {
  if (!Array.isArray(templates) || templates.length === 0) {
    return [];
  }
  const pinnedId = toTemplateId(defaultTemplateId);
  const pinnedTools = pinnedId ? templates.filter((tool) => Number(tool.id) === pinnedId) : [];
  const unpinnedTools = pinnedId ? templates.filter((tool) => Number(tool.id) !== pinnedId) : [...templates];
  const chatTools = unpinnedTools.filter((tool) => isChatTool(tool));
  const otherTools = unpinnedTools.filter((tool) => !isChatTool(tool));
  return [...pinnedTools, ...chatTools, ...otherTools];
}

/**
 * Normalize one reasoning effort value to the five-level canonical union.
 * @param {unknown} value - Raw reasoning effort value.
 * @returns {ReasoningEffort}
 */
export function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'minimal') {
    return 'low';
  }
  if (normalized === 'low' || normalized === 'medium' || normalized === 'high' || normalized === 'xhigh') {
    return normalized;
  }
  return 'none';
}

/**
 * Extract {{Name: Opt1, Opt2}} parameter definitions from one prompt template string.
 * @param {string} promptText - Raw template prompt.
 * @returns {TemplateParameterDef[]}
 */
export function extractTemplateParameters(promptText: string): TemplateParameterDef[] {
  if (!promptText || typeof promptText !== 'string') {
    return [];
  }
  const regex = /\{\{([^:{}]+):([^{}]+)\}\}/g;
  const params: TemplateParameterDef[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null = regex.exec(promptText);
  while (match !== null) {
    const name = match[1].trim();
    const options = match[2]
      .split(',')
      .map((opt) => opt.trim())
      .filter((opt) => opt.length > 0);
    if (name && options.length > 0 && !seen.has(name)) {
      seen.add(name);
      params.push({ name, options });
    }
    match = regex.exec(promptText);
  }
  return params;
}

/**
 * Substitute parameter placeholders and optional {{input}} in one template prompt.
 * @param {string} promptTemplate - Raw template prompt.
 * @param {Record<string, string>} paramValues - Selected parameter values.
 * @param {string} inputText - User input or captured selection text.
 * @returns {string}
 */
export function buildInitialPromptText(
  promptTemplate: string,
  paramValues: Record<string, string>,
  inputText: string
): string {
  const rawPrompt = String(promptTemplate || '');
  const params = extractTemplateParameters(rawPrompt);
  let resolved = rawPrompt;

  for (const param of params) {
    const chosen = paramValues[param.name] && param.options.includes(paramValues[param.name])
      ? paramValues[param.name]
      : param.options[0];
    const escapedName = param.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`\\{\\{\\s*${escapedName}\\s*:[^}]+\\}\\}`, 'g');
    resolved = resolved.replace(pattern, chosen);
  }

  const trimmedInput = String(inputText || '').trim();
  if (/\{\{\s*input\s*\}\}/i.test(resolved)) {
    resolved = resolved.replace(/\{\{\s*input\s*\}\}/gi, trimmedInput);
  } else if (trimmedInput) {
    resolved = resolved.trim() ? `${resolved.trim()}\n\n${trimmedInput}` : trimmedInput;
  }

  return resolved.trim();
}

/**
 * Read persisted parameter selections for one template ID with safe fallback for Node tests.
 * @param {number | string | null | undefined} templateId - Template identifier.
 * @returns {Record<string, string>}
 */
export function getTemplateParams(templateId: number | string | null | undefined): Record<string, string> {
  const key = String(templateId ?? '');
  if (!key) {
    return {};
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`templateParams_${key}`);
      if (!raw) {
        return {};
      }
      const parsed = JSON.parse(raw) as Record<string, string>;
      return parsed && typeof parsed === 'object' ? { ...parsed } : {};
    }
  } catch {
    const cached = templateParamsCache.get(key);
    return cached ? { ...cached } : {};
  }
  const cached = templateParamsCache.get(key);
  return cached ? { ...cached } : {};
}

/**
 * Persist parameter selections for one template ID with safe fallback for Node tests.
 * @param {number | string | null | undefined} templateId - Template identifier.
 * @param {Record<string, string>} params - Selected parameter map.
 * @returns {void}
 */
export function setTemplateParams(
  templateId: number | string | null | undefined,
  params: Record<string, string>
): void {
  const key = String(templateId ?? '');
  if (!key) {
    return;
  }
  const copy = { ...params };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`templateParams_${key}`, JSON.stringify(copy));
      return;
    }
  } catch {
    templateParamsCache.set(key, copy);
    return;
  }
  templateParamsCache.set(key, copy);
}

/**
 * Check whether two Date objects fall on the same local calendar day.
 * @param {Date} left - First date.
 * @param {Date} right - Second date.
 * @returns {boolean}
 */
export function isSameCalendarDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
  );
}

/**
 * Format one ISO timestamp into a compact sidebar history metadata label.
 * @param {string | undefined | null} value - ISO timestamp string.
 * @returns {string}
 */
export function formatHistoryRailTimestamp(value: string | undefined | null): string {
  const timestamp = Date.parse(value || '');
  if (!Number.isFinite(timestamp)) {
    return '';
  }

  const date = new Date(timestamp);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (isSameCalendarDay(date, now)) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (isSameCalendarDay(date, yesterday)) {
    return 'Yesterday';
  }

  const ageInDays = Math.floor(
    (
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
    ) / 86400000
  );
  if (ageInDays >= 0 && ageInDays < 7) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Format one ISO timestamp into a short message time label.
 * @param {string | undefined | null} iso - ISO timestamp string.
 * @returns {string}
 */
export function formatTimeLabel(iso: string | undefined | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Normalize one message content value by trimming whitespace.
 * @param {unknown} value - Raw text value.
 * @returns {string}
 */
export function normalizeMessageContent(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Convert chat message records into LLM request message objects while preserving per-turn attachments.
 * @param {ChatMessage[]} messages - Stored chat messages.
 * @returns {RequestMessage[]}
 */
export function toRequestMessages(messages: ChatMessage[]): RequestMessage[] {
  return (Array.isArray(messages) ? messages : [])
    .filter((item) => item?.role === 'user' || item?.role === 'assistant')
    .map((item) => ({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: String(item.content || ''),
      ...(Array.isArray(item.attachments) && item.attachments.length > 0
        ? { attachments: item.attachments }
        : {})
    }));
}

/**
 * Convert a composer AttachmentEntry into a canonical PendingAttachmentInput for main-process persistence.
 * @param {AttachmentEntry} entry - Composer attachment entry.
 * @returns {PendingAttachmentInput}
 */
export function toPendingAttachmentInput(entry: AttachmentEntry): PendingAttachmentInput {
  const kind: AttachmentKind = entry.type;
  if (entry.kind === 'inline') {
    return {
      kind,
      type: kind,
      name: entry.name,
      dataUrl: entry.dataUrl,
      ...(entry.mimeType ? { mimeType: entry.mimeType } : {}),
      source: kind === 'image' ? 'screenshot' : 'file'
    };
  }
  return {
    kind,
    type: kind,
    name: entry.name,
    path: entry.path,
    ...(entry.mimeType ? { mimeType: entry.mimeType } : {}),
    source: 'file'
  };
}

/**
 * Build an optimistic StoredAttachmentMeta entry for immediate UI display while a turn streams.
 * @param {AttachmentEntry} entry - Composer attachment entry.
 * @param {number} index - Attachment index in the turn.
 * @returns {StoredAttachmentMeta}
 */
export function toOptimisticAttachmentMeta(entry: AttachmentEntry, index: number): StoredAttachmentMeta {
  const kind: AttachmentKind = entry.type;
  const defaultMime = kind === 'pdf'
    ? 'application/pdf'
    : (kind === 'document'
      ? 'text/plain'
      : (kind === 'gif' ? 'image/gif' : (kind === 'video' ? 'video/mp4' : 'image/png')));
  const preview = entry.previewDataUrl ?? (entry.kind === 'inline' ? entry.dataUrl : undefined);
  return {
    id: `pending-${Date.now()}-${index}`,
    kind,
    name: entry.name,
    mimeType: entry.mimeType || defaultMime,
    sizeBytes: entry.sizeBytes ?? 0,
    relativePath: '',
    source: entry.kind === 'inline' && kind === 'image' ? 'screenshot' : 'file',
    ...(preview ? { previewDataUrl: preview } : {}),
    ...(typeof entry.charCount === 'number' ? { charCount: entry.charCount } : {}),
    ...(typeof entry.truncated === 'boolean' ? { truncated: entry.truncated } : {}),
    ...(entry.truncationSummary ? { truncationSummary: entry.truncationSummary } : {}),
    ...(typeof entry.width === 'number' ? { width: entry.width } : {}),
    ...(typeof entry.height === 'number' ? { height: entry.height } : {}),
    ...(typeof entry.durationSec === 'number' ? { durationSec: entry.durationSec } : {}),
    ...(typeof entry.frameCount === 'number' ? { frameCount: entry.frameCount } : {}),
    ...(typeof entry.isAnimated === 'boolean' ? { isAnimated: entry.isAnimated } : {}),
    ...(typeof entry.hasAudio === 'boolean' ? { hasAudio: entry.hasAudio } : {})
  };
}

export { parseStoredAttachmentsJson };

/**
 * Generate a unique conversation identifier.
 * @returns {string}
 */
export function createConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conversation-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Check whether one tool supports pre-send or screenshot attachment inputs.
 * @param {Partial<NormalizedTemplate> | null | undefined} tool - Action template.
 * @returns {boolean}
 */
export function supportsToolAttachments(tool: Partial<NormalizedTemplate> | null | undefined): boolean {
  if (!tool || typeof tool !== 'object') {
    return false;
  }
  return Boolean(
    tool.allowPreSendInput
    || tool.allow_pre_send_input
    || tool.allowScreenshotInput
    || tool.allow_screenshot_input
  );
}

/**
 * Clone attachment entries so replays cannot mutate live composer attachments.
 * @param {AttachmentEntry[]} entries - Source attachment entries.
 * @returns {AttachmentEntry[]}
 */
export function cloneAttachmentEntries(entries: AttachmentEntry[]): AttachmentEntry[] {
  if (!Array.isArray(entries)) {
    return [];
  }
  const cloned: AttachmentEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : 'attachment';
    const type: AttachmentKind = entry.type === 'pdf' ? 'pdf' : (entry.type === 'document' ? 'document' : 'image');
    const optionalMeta = {
      ...(entry.mimeType ? { mimeType: entry.mimeType } : {}),
      ...(typeof entry.sizeBytes === 'number' ? { sizeBytes: entry.sizeBytes } : {}),
      ...(typeof entry.charCount === 'number' ? { charCount: entry.charCount } : {}),
      ...(typeof entry.truncated === 'boolean' ? { truncated: entry.truncated } : {}),
      ...(entry.truncationSummary ? { truncationSummary: entry.truncationSummary } : {}),
      ...(typeof entry.embeddedImageCount === 'number' ? { embeddedImageCount: entry.embeddedImageCount } : {})
    };
    if (entry.kind === 'inline') {
      cloned.push({ kind: 'inline', type, name, dataUrl: String(entry.dataUrl || ''), ...optionalMeta });
    } else if (entry.kind === 'fileRef') {
      cloned.push({ kind: 'fileRef', type, name, path: String(entry.path || ''), ...optionalMeta });
    }
  }
  return cloned;
}

/**
 * Normalize one incoming inline or IPC attachment payload into an InlineAttachmentEntry.
 * @param {unknown} item - Raw incoming attachment payload.
 * @returns {InlineAttachmentEntry | null}
 */
export function normalizeIncomingAttachment(item: unknown): InlineAttachmentEntry | null {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const record = item as Record<string, unknown>;
  const localName = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : 'attachment';
  const localType: AttachmentKind | null = record.type === 'image'
    ? 'image'
    : (record.type === 'pdf'
      ? 'pdf'
      : (record.type === 'document'
        ? 'document'
        : (record.type === 'gif' ? 'gif' : (record.type === 'video' ? 'video' : null))));
  const localDataUrl = typeof record.dataUrl === 'string' ? record.dataUrl.trim() : '';

  if (localType && localDataUrl.startsWith('data:')) {
    return { kind: 'inline', name: localName, type: localType, dataUrl: localDataUrl };
  }

  if (record.type === 'image_url') {
    const imageObj = record.image_url as { url?: string } | undefined;
    const imageDataUrl = typeof imageObj?.url === 'string' ? imageObj.url.trim() : '';
    if (imageDataUrl.startsWith('data:image/')) {
      return {
        kind: 'inline',
        name: localName === 'attachment' ? 'image' : localName,
        type: 'image',
        dataUrl: imageDataUrl
      };
    }
  }

  if (record.type === 'file') {
    const fileObj = record.file as { filename?: string; file_data?: string } | undefined;
    const fileDataUrl = typeof fileObj?.file_data === 'string' ? fileObj.file_data.trim() : '';
    if (!fileDataUrl.startsWith('data:')) {
      return null;
    }
    const fileName = typeof fileObj?.filename === 'string' && fileObj.filename.trim()
      ? fileObj.filename.trim()
      : localName;
    const fileType: 'image' | 'pdf' = fileDataUrl.startsWith('data:image/') ? 'image' : 'pdf';
    return { kind: 'inline', name: fileName, type: fileType, dataUrl: fileDataUrl };
  }

  return null;
}

/**
 * Normalize one browser File object (with Electron path) into a FileRefAttachmentEntry.
 * @param {File & { path?: string }} file - Selected or dropped local file.
 * @returns {FileRefAttachmentEntry | null}
 */
export function normalizeLocalFileAttachment(
  file: (File & { path?: string }) | null | undefined
): FileRefAttachmentEntry | null {
  if (!file || typeof file !== 'object') {
    return null;
  }
  const mime = String(file.type || '').toLowerCase();
  const name = String(file.name || '').trim();
  if (!name) {
    return null;
  }
  const localPath = String(file.path || '').trim();
  if (!localPath) {
    return null;
  }
  const mediaClass = classifyMediaPath(name, mime);
  const isImage = mime.startsWith('image/');
  const isPdf = mime === 'application/pdf' || name.toLowerCase().endsWith('.pdf');
  const type: AttachmentKind = mediaClass
    ? mediaClass.kind
    : (isPdf ? 'pdf' : (isImage ? 'image' : 'document'));
  return {
    kind: 'fileRef',
    name,
    type,
    path: localPath,
    ...(mime ? { mimeType: mime } : {})
  };
}

/**
 * Extract the best available ISO timestamp string from one conversation metadata or interaction record.
 * @param {ConversationMetadata | InteractionRecord | null | undefined} record - Conversation row.
 * @returns {string}
 */
export function getConversationTimestamp(
  record: ConversationMetadata | InteractionRecord | null | undefined
): string {
  if (!record || typeof record !== 'object') {
    return '';
  }
  const latestTime = 'latest_time' in record ? record.latest_time : undefined;
  const candidate = record.updated_at || latestTime || record.created_at || '';
  return typeof candidate === 'string' ? candidate : '';
}

/**
 * Group raw interaction or conversation metadata rows into sorted sidebar conversation summaries.
 * @param {Array<InteractionRecord | ConversationMetadata>} rows - Raw IPC rows.
 * @returns {ConversationSummary[]}
 */
export function groupConversationsFromRows(
  rows: Array<InteractionRecord | ConversationMetadata>
): ConversationSummary[] {
  const byId = new Map<string, Array<InteractionRecord | ConversationMetadata>>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') {
      continue;
    }
    const rowId = (row as { id?: string | number }).id;
    const rawId = typeof row.conversation_id === 'string' && row.conversation_id.trim()
      ? row.conversation_id.trim()
      : (typeof rowId === 'string' && rowId.trim()
        ? rowId.trim()
        : (rowId ? `legacy-${rowId}` : ''));
    if (!rawId) {
      continue;
    }
    const bucket = byId.get(rawId) || [];
    bucket.push(row);
    byId.set(rawId, bucket);
  }

  const summaries: ConversationSummary[] = [];
  for (const [id, turns] of byId.entries()) {
    const sortedTurns = [...turns].sort((left, right) => {
      const leftIndex = 'turn_index' in left ? Number(left.turn_index || 1) : 1;
      const rightIndex = 'turn_index' in right ? Number(right.turn_index || 1) : 1;
      if (leftIndex !== rightIndex) {
        return leftIndex - rightIndex;
      }
      const leftTime = Date.parse(left.created_at || getConversationTimestamp(left)) || 0;
      const rightTime = Date.parse(right.created_at || getConversationTimestamp(right)) || 0;
      return leftTime - rightTime;
    });
    const latest = sortedTurns[sortedTurns.length - 1] || null;
    const latestTime = Date.parse(getConversationTimestamp(latest)) || 0;
    summaries.push({ id, turns: sortedTurns, latest, latestTime });
  }

  summaries.sort((a, b) => b.latestTime - a.latestTime);
  return summaries;
}

/**
 * Resolve the matching active template for one conversation row using template_id or fallback name.
 * @param {ConversationMetadata | InteractionRecord | null | undefined} record - Conversation row.
 * @param {NormalizedTemplate[]} templates - Active templates.
 * @returns {NormalizedTemplate | null}
 */
function findLiveTemplateForRecord(
  record: ConversationMetadata | InteractionRecord | null | undefined,
  templates: NormalizedTemplate[]
): NormalizedTemplate | null {
  if (!record || !Array.isArray(templates) || templates.length === 0) {
    return null;
  }
  const templateId = toTemplateId(record.template_id);
  if (templateId !== null) {
    return templates.find((tool) => Number(tool.id) === templateId) || null;
  }
  const templateName = String(record.template_name || '').trim().toLowerCase();
  if (!templateName) {
    return null;
  }
  return templates.find((tool) => String(tool.name || '').trim().toLowerCase() === templateName) || null;
}

/**
 * Determine whether one conversation record is an untitled one-off non-Chat action run.
 * @param {ConversationMetadata | InteractionRecord | null | undefined} record - Conversation row.
 * @param {NormalizedTemplate[]} templates - Active templates.
 * @returns {boolean}
 */
export function isConversationUntitledOneOff(
  record: ConversationMetadata | InteractionRecord | null | undefined,
  templates: NormalizedTemplate[]
): boolean {
  if (!record || typeof record !== 'object') {
    return false;
  }
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  if (title.length > 0) {
    return false;
  }
  const liveTemplate = findLiveTemplateForRecord(record, templates);
  if (liveTemplate && isChatTool(liveTemplate)) {
    return false;
  }
  if (String(record.template_name || '').trim().toLowerCase() === 'chat') {
    return false;
  }
  return true;
}

/**
 * Resolve the action folder metadata for an untitled one-off conversation, or null for regular chats.
 * @param {ConversationMetadata | InteractionRecord | null | undefined} record - Conversation row.
 * @param {NormalizedTemplate[]} templates - Active templates.
 * @returns {OneOffFolderMeta | null}
 */
export function resolveOneOffFolderMeta(
  record: ConversationMetadata | InteractionRecord | null | undefined,
  templates: NormalizedTemplate[]
): OneOffFolderMeta | null {
  if (!isConversationUntitledOneOff(record, templates) || !record) {
    return null;
  }
  const liveTemplate = findLiveTemplateForRecord(record, templates);
  if (liveTemplate) {
    return {
      folderKey: `${ACTION_FOLDER_KEY_PREFIX}${liveTemplate.id}`,
      templateId: liveTemplate.id,
      name: liveTemplate.name,
      isDeletedGroup: false
    };
  }
  const templateId = toTemplateId(record.template_id);
  const templateName = String(record.template_name || '').trim().toLowerCase();
  if (templateId === null && templateName === 'inline action') {
    return {
      folderKey: INLINE_ACTION_FOLDER_KEY,
      templateId: null,
      name: 'Inline Action',
      isDeletedGroup: false
    };
  }
  return {
    folderKey: DELETED_ACTIONS_FOLDER_KEY,
    templateId: null,
    name: 'Deleted Actions',
    isDeletedGroup: true
  };
}

/**
 * Resolve the display action name label for search results and deleted-action subtitles.
 * @param {ConversationMetadata | InteractionRecord | null | undefined} record - Conversation row.
 * @param {NormalizedTemplate[]} templates - Active templates.
 * @returns {string}
 */
export function resolveConversationActionLabel(
  record: ConversationMetadata | InteractionRecord | null | undefined,
  templates: NormalizedTemplate[]
): string {
  if (!record || typeof record !== 'object') {
    return '';
  }
  const liveTemplate = findLiveTemplateForRecord(record, templates);
  if (liveTemplate) {
    return liveTemplate.name;
  }
  return String(record.template_name || '').trim();
}

/**
 * Format a compact single-line preview label for an untitled one-off task row.
 * @param {ConversationMetadata | InteractionRecord | null | undefined} record - Conversation row.
 * @returns {string}
 */
export function formatOneOffPreviewText(
  record: ConversationMetadata | InteractionRecord | null | undefined
): string {
  if (!record || typeof record !== 'object') {
    return 'One-off task';
  }
  const previewField = 'preview_text' in record ? record.preview_text : undefined;
  const inputField = 'input_text' in record ? record.input_text : undefined;
  const responseField = 'response_text' in record ? record.response_text : undefined;
  const promptField = 'prompt_text' in record ? record.prompt_text : undefined;
  const candidates = [previewField, inputField, responseField, promptField, record.template_name];
  const raw = candidates.find((value) => typeof value === 'string' && value.trim().length > 0) || 'One-off task';
  const collapsed = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) {
    return 'One-off task';
  }
  return collapsed.length > 120 ? `${collapsed.slice(0, 117).trim()}...` : collapsed;
}

/**
 * Sort action folders with active folders by recency and Deleted Actions pinned last.
 * @param {OneOffActionFolderSummary[]} folders - Unsorted folder summaries.
 * @returns {OneOffActionFolderSummary[]}
 */
export function sortOneOffActionFolders(folders: OneOffActionFolderSummary[]): OneOffActionFolderSummary[] {
  return [...folders].sort((left, right) => {
    if (left.isDeletedGroup !== right.isDeletedGroup) {
      return left.isDeletedGroup ? 1 : -1;
    }
    const leftTime = Date.parse(left.latestTime || '') || 0;
    const rightTime = Date.parse(right.latestTime || '') || 0;
    if (rightTime !== leftTime) {
      return rightTime - leftTime;
    }
    return left.name.toLowerCase().localeCompare(right.name.toLowerCase());
  });
}

/**
 * Resolve the display title for one sidebar conversation summary.
 * @param {ConversationSummary} summary - Conversation summary.
 * @returns {string}
 */
export function getConversationDisplayTitle(summary: ConversationSummary): string {
  const latest = summary.latest;
  const title = typeof latest?.title === 'string' ? latest.title.trim() : '';
  if (title) {
    return title;
  }
  const templateName = typeof latest?.template_name === 'string' ? latest.template_name.trim() : '';
  if (templateName) {
    return templateName;
  }
  return 'Untitled Chat';
}

/**
 * Format text as a Markdown blockquote with each line prefixed by `> `.
 * @param {string} text - Raw text to quote.
 * @returns {string}
 */
export function formatQuotedMarkdown(text: string): string {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return '';
  }
  return normalized
    .split('\n')
    .map((line) => (line.length > 0 ? `> ${line}` : '>'))
    .join('\n');
}

/**
 * Append a formatted Markdown blockquote to an existing composer draft without overwriting it.
 * @param {string} existingDraft - Current composer text.
 * @param {string} rawQuoteText - Selected text or message content to quote.
 * @returns {string}
 */
export function appendQuoteToDraft(existingDraft: string, rawQuoteText: string): string {
  const quoted = formatQuotedMarkdown(rawQuoteText);
  if (!quoted) {
    return existingDraft;
  }
  if (!existingDraft.trim()) {
    return `${quoted}\n\n`;
  }
  return `${existingDraft.trimEnd()}\n\n${quoted}\n\n`;
}
