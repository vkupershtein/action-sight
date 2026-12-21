export type AttachmentKind = 'image' | 'pdf' | 'document';
export type AttachmentSource = 'file' | 'screenshot';

export interface StoredAttachmentMeta {
  id: string;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  relativePath: string;
  extractedTextPath?: string | null;
  source?: AttachmentSource;
  previewDataUrl?: string;
}

export interface PendingAttachmentInput {
  kind?: AttachmentKind;
  type?: 'image' | 'pdf' | 'document';
  name: string;
  mimeType?: string;
  path?: string;
  dataUrl?: string;
  source?: AttachmentSource;
}

const VALID_KINDS = new Set<AttachmentKind>(['image', 'pdf', 'document']);

/**
 * Sanitize an attachment display filename, stripping directory traversal and unsafe characters.
 * @param {unknown} rawName - Candidate filename.
 * @param {string} fallback - Fallback filename when input is empty or invalid.
 * @returns {string}
 */
export function sanitizeAttachmentFilename(rawName: unknown, fallback = 'attachment'): string {
  if (typeof rawName !== 'string') {
    return fallback;
  }
  const normalized = rawName.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = normalized
    .replace(/[\r\n\t\0<>:"/|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned.slice(0, 180);
}

/**
 * Produce a unique attachment filename within a conversation/turn by appending -2, -3, etc. before the extension.
 * @param {string} name - Sanitized base filename.
 * @param {Set<string>} existingNames - Lowercased filenames already used in the conversation.
 * @returns {string}
 */
export function disambiguateAttachmentName(name: string, existingNames: Set<string>): string {
  const safeName = sanitizeAttachmentFilename(name, 'attachment');
  const lower = safeName.toLowerCase();
  if (!existingNames.has(lower)) {
    existingNames.add(lower);
    return safeName;
  }

  const lastDot = safeName.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < safeName.length - 1;
  const stem = hasExt ? safeName.slice(0, lastDot) : safeName;
  const ext = hasExt ? safeName.slice(lastDot) : '';

  let counter = 2;
  while (counter < 10_000) {
    const candidate = `${stem}-${counter}${ext}`;
    if (!existingNames.has(candidate.toLowerCase())) {
      existingNames.add(candidate.toLowerCase());
      return candidate;
    }
    counter += 1;
  }

  const fallback = `${stem}-${Date.now()}${ext}`;
  existingNames.add(fallback.toLowerCase());
  return fallback;
}

/**
 * Validate and normalize one raw stored attachment metadata record.
 * @param {unknown} item - Candidate metadata record.
 * @returns {StoredAttachmentMeta | null}
 */
export function normalizeStoredAttachmentMeta(item: unknown): StoredAttachmentMeta | null {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const record = item as Record<string, unknown>;
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : '';
  const rawKind = typeof record.kind === 'string' ? record.kind.trim().toLowerCase() : '';
  const kind = VALID_KINDS.has(rawKind as AttachmentKind) ? (rawKind as AttachmentKind) : null;
  const name = sanitizeAttachmentFilename(record.name, '');
  const mimeType = typeof record.mimeType === 'string' && record.mimeType.trim()
    ? record.mimeType.trim().toLowerCase()
    : '';
  const relativePath = typeof record.relativePath === 'string' && record.relativePath.trim()
    ? record.relativePath.trim().replace(/\\/g, '/')
    : '';

  if (!id || !kind || !name || !mimeType || !relativePath) {
    return null;
  }

  const sizeBytes = Number(record.sizeBytes);
  const extractedTextPath = typeof record.extractedTextPath === 'string' && record.extractedTextPath.trim()
    ? record.extractedTextPath.trim().replace(/\\/g, '/')
    : null;
  const source = record.source === 'screenshot' ? 'screenshot' : (record.source === 'file' ? 'file' : undefined);

  return {
    id,
    kind,
    name,
    mimeType,
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
    relativePath,
    ...(extractedTextPath ? { extractedTextPath } : {}),
    ...(source ? { source } : {})
  };
}

/**
 * Parse a SQLite `attachments_json` string or array into validated StoredAttachmentMeta records.
 * @param {unknown} raw - Raw JSON string or parsed array.
 * @returns {StoredAttachmentMeta[]}
 */
export function parseStoredAttachmentsJson(raw: unknown): StoredAttachmentMeta[] {
  if (!raw) {
    return [];
  }
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return [];
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .map((entry) => normalizeStoredAttachmentMeta(entry))
    .filter((entry): entry is StoredAttachmentMeta => entry !== null);
}

/**
 * Serialize StoredAttachmentMeta records for SQLite persistence, stripping any transient preview data URLs.
 * @param {StoredAttachmentMeta[] | null | undefined} attachments - Attachment metadata list.
 * @returns {string | null}
 */
export function serializeStoredAttachments(
  attachments: StoredAttachmentMeta[] | null | undefined
): string | null {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return null;
  }
  const normalized = attachments
    .map((entry) => normalizeStoredAttachmentMeta(entry))
    .filter((entry): entry is StoredAttachmentMeta => entry !== null);
  if (normalized.length === 0) {
    return null;
  }
  return JSON.stringify(normalized);
}
