import { formatMediaDuration } from './media';

export type AttachmentKind = 'image' | 'pdf' | 'document' | 'gif' | 'video';
export type AttachmentSource = 'file' | 'screenshot';

export interface StoredEmbeddedImageMeta {
  name: string;
  mimeType: string;
  relativePath: string;
  sizeBytes: number;
}

export interface StoredMediaFrameMeta {
  timestampSec: number;
  relativePath: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface StoredAttachmentMeta {
  id: string;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  relativePath: string;
  sourcePath?: string;
  extractedTextPath?: string | null;
  source?: AttachmentSource;
  previewDataUrl?: string;
  charCount?: number;
  truncated?: boolean;
  truncationSummary?: string;
  embeddedImages?: StoredEmbeddedImageMeta[];
  durationSec?: number;
  width?: number;
  height?: number;
  frameCount?: number;
  isAnimated?: boolean;
  hasAudio?: boolean;
  videoCodec?: string;
  audioCodec?: string;
  thumbnailPath?: string;
  keyframes?: StoredMediaFrameMeta[];
  transcriptPath?: string;
  transcriptCharCount?: number;
  transcriptTruncated?: boolean;
  transcriptProvider?: string;
  geminiFileUri?: string;
  geminiFileExpiresAt?: number;
}

export interface PendingAttachmentInput {
  kind?: AttachmentKind;
  type?: AttachmentKind;
  name: string;
  mimeType?: string;
  path?: string;
  dataUrl?: string;
  source?: AttachmentSource;
}

const VALID_KINDS = new Set<AttachmentKind>(['image', 'pdf', 'document', 'gif', 'video']);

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
  const rawCharCount = Number(record.charCount);
  const charCount = Number.isFinite(rawCharCount) && rawCharCount >= 0 ? Math.floor(rawCharCount) : undefined;
  const truncated = typeof record.truncated === 'boolean' ? record.truncated : undefined;
  const truncationSummary = typeof record.truncationSummary === 'string' && record.truncationSummary.trim()
    ? record.truncationSummary.trim()
    : undefined;
  const embeddedImages = Array.isArray(record.embeddedImages)
    ? record.embeddedImages
      .map((entry): StoredEmbeddedImageMeta | null => {
        if (!entry || typeof entry !== 'object') {
          return null;
        }
        const img = entry as Record<string, unknown>;
        const imgName = sanitizeAttachmentFilename(img.name, '');
        const imgMime = typeof img.mimeType === 'string' ? img.mimeType.trim().toLowerCase() : '';
        const imgPath = typeof img.relativePath === 'string' ? img.relativePath.trim().replace(/\\/g, '/') : '';
        const imgSize = Number(img.sizeBytes);
        if (!imgName || !imgMime.startsWith('image/') || !imgPath) {
          return null;
        }
        return {
          name: imgName,
          mimeType: imgMime,
          relativePath: imgPath,
          sizeBytes: Number.isFinite(imgSize) && imgSize >= 0 ? imgSize : 0
        };
      })
      .filter((entry): entry is StoredEmbeddedImageMeta => entry !== null)
    : undefined;

  const sourcePath = typeof record.sourcePath === 'string' && record.sourcePath.trim()
    ? record.sourcePath.trim()
    : undefined;
  const rawDurationSec = Number(record.durationSec);
  const durationSec = Number.isFinite(rawDurationSec) && rawDurationSec >= 0 ? rawDurationSec : undefined;
  const rawWidth = Number(record.width);
  const width = Number.isFinite(rawWidth) && rawWidth > 0 ? Math.floor(rawWidth) : undefined;
  const rawHeight = Number(record.height);
  const height = Number.isFinite(rawHeight) && rawHeight > 0 ? Math.floor(rawHeight) : undefined;
  const rawFrameCount = Number(record.frameCount);
  const frameCount = Number.isFinite(rawFrameCount) && rawFrameCount > 0 ? Math.floor(rawFrameCount) : undefined;
  const isAnimated = typeof record.isAnimated === 'boolean' ? record.isAnimated : undefined;
  const hasAudio = typeof record.hasAudio === 'boolean' ? record.hasAudio : undefined;
  const videoCodec = typeof record.videoCodec === 'string' && record.videoCodec.trim()
    ? record.videoCodec.trim()
    : undefined;
  const audioCodec = typeof record.audioCodec === 'string' && record.audioCodec.trim()
    ? record.audioCodec.trim()
    : undefined;
  const thumbnailPath = typeof record.thumbnailPath === 'string' && record.thumbnailPath.trim()
    ? record.thumbnailPath.trim().replace(/\\/g, '/')
    : undefined;
  const keyframes = Array.isArray(record.keyframes)
    ? record.keyframes
      .map((entry): StoredMediaFrameMeta | null => {
        if (!entry || typeof entry !== 'object') {
          return null;
        }
        const frame = entry as Record<string, unknown>;
        const framePath = typeof frame.relativePath === 'string' ? frame.relativePath.trim().replace(/\\/g, '/') : '';
        const ts = Number(frame.timestampSec);
        const fWidth = Number(frame.width);
        const fHeight = Number(frame.height);
        const fSize = Number(frame.sizeBytes);
        if (!framePath || !Number.isFinite(ts) || ts < 0) {
          return null;
        }
        return {
          timestampSec: ts,
          relativePath: framePath,
          width: Number.isFinite(fWidth) && fWidth > 0 ? Math.floor(fWidth) : 0,
          height: Number.isFinite(fHeight) && fHeight > 0 ? Math.floor(fHeight) : 0,
          sizeBytes: Number.isFinite(fSize) && fSize >= 0 ? fSize : 0
        };
      })
      .filter((entry): entry is StoredMediaFrameMeta => entry !== null)
    : undefined;
  const transcriptPath = typeof record.transcriptPath === 'string' && record.transcriptPath.trim()
    ? record.transcriptPath.trim().replace(/\\/g, '/')
    : undefined;
  const rawTranscriptChars = Number(record.transcriptCharCount);
  const transcriptCharCount = Number.isFinite(rawTranscriptChars) && rawTranscriptChars >= 0
    ? Math.floor(rawTranscriptChars)
    : undefined;
  const transcriptTruncated = typeof record.transcriptTruncated === 'boolean'
    ? record.transcriptTruncated
    : undefined;
  const transcriptProvider = typeof record.transcriptProvider === 'string' && record.transcriptProvider.trim()
    ? record.transcriptProvider.trim()
    : undefined;
  const geminiFileUri = typeof record.geminiFileUri === 'string' && record.geminiFileUri.trim()
    ? record.geminiFileUri.trim()
    : undefined;
  const rawGeminiExpires = Number(record.geminiFileExpiresAt);
  const geminiFileExpiresAt = Number.isFinite(rawGeminiExpires) && rawGeminiExpires > 0
    ? rawGeminiExpires
    : undefined;

  return {
    id,
    kind,
    name,
    mimeType,
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
    relativePath,
    ...(sourcePath ? { sourcePath } : {}),
    ...(extractedTextPath ? { extractedTextPath } : {}),
    ...(source ? { source } : {}),
    ...(charCount !== undefined ? { charCount } : {}),
    ...(truncated !== undefined ? { truncated } : {}),
    ...(truncationSummary ? { truncationSummary } : {}),
    ...(embeddedImages && embeddedImages.length > 0 ? { embeddedImages } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(frameCount !== undefined ? { frameCount } : {}),
    ...(isAnimated !== undefined ? { isAnimated } : {}),
    ...(hasAudio !== undefined ? { hasAudio } : {}),
    ...(videoCodec ? { videoCodec } : {}),
    ...(audioCodec ? { audioCodec } : {}),
    ...(thumbnailPath ? { thumbnailPath } : {}),
    ...(keyframes && keyframes.length > 0 ? { keyframes } : {}),
    ...(transcriptPath ? { transcriptPath } : {}),
    ...(transcriptCharCount !== undefined ? { transcriptCharCount } : {}),
    ...(transcriptTruncated !== undefined ? { transcriptTruncated } : {}),
    ...(transcriptProvider ? { transcriptProvider } : {}),
    ...(geminiFileUri ? { geminiFileUri } : {}),
    ...(geminiFileExpiresAt !== undefined ? { geminiFileExpiresAt } : {})
  };
}

const BADGE_BY_EXTENSION: Record<string, string> = {
  '.pdf': 'PDF',
  '.docx': 'DOCX',
  '.xlsx': 'XLSX',
  '.csv': 'CSV',
  '.tsv': 'TSV',
  '.pptx': 'PPTX',
  '.key': 'KEY',
  '.md': 'MD',
  '.markdown': 'MD',
  '.json': 'JSON',
  '.jsonl': 'JSON',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.xml': 'XML',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.txt': 'TXT',
  '.log': 'TXT',
  '.rst': 'TXT',
  '.tex': 'TXT',
  '.js': 'CODE',
  '.jsx': 'CODE',
  '.mjs': 'CODE',
  '.cjs': 'CODE',
  '.ts': 'CODE',
  '.tsx': 'CODE',
  '.mts': 'CODE',
  '.cts': 'CODE',
  '.py': 'CODE',
  '.rb': 'CODE',
  '.go': 'CODE',
  '.rs': 'CODE',
  '.java': 'CODE',
  '.kt': 'CODE',
  '.kts': 'CODE',
  '.c': 'CODE',
  '.h': 'CODE',
  '.cpp': 'CODE',
  '.hpp': 'CODE',
  '.cc': 'CODE',
  '.cs': 'CODE',
  '.php': 'CODE',
  '.swift': 'CODE',
  '.scala': 'CODE',
  '.sh': 'CODE',
  '.bash': 'CODE',
  '.zsh': 'CODE',
  '.ps1': 'CODE',
  '.bat': 'CODE',
  '.cmd': 'CODE',
  '.sql': 'CODE',
  '.graphql': 'CODE',
  '.gql': 'CODE',
  '.css': 'CODE',
  '.scss': 'CODE',
  '.less': 'CODE',
  '.svg': 'CODE',
  '.toml': 'CODE',
  '.ini': 'CODE',
  '.cfg': 'CODE',
  '.conf': 'CODE',
  '.properties': 'CODE',
  '.vue': 'CODE',
  '.svelte': 'CODE',
  '.astro': 'CODE',
  '.prisma': 'CODE',
  '.proto': 'CODE',
  '.tf': 'CODE',
  '.hcl': 'CODE',
  '.r': 'CODE',
  '.lua': 'CODE',
  '.pl': 'CODE',
  '.dart': 'CODE',
  '.ex': 'CODE',
  '.exs': 'CODE',
  '.erl': 'CODE',
  '.hs': 'CODE',
  '.clj': 'CODE',
  '.ml': 'CODE',
  '.zig': 'CODE',
  '.nim': 'CODE',
  '.v': 'CODE',
  '.sol': 'CODE'
};

/**
 * Extract the lowercase file extension from a filename or path without Node path dependencies.
 * @param {string} name - Filename or path.
 * @returns {string}
 */
function getLowerExtension(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const dotIndex = base.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === base.length - 1) {
    return '';
  }
  return base.slice(dotIndex).toLowerCase();
}

/**
 * Format a byte count into a short human-readable label.
 * @param {number} bytes - Raw byte count.
 * @returns {string}
 */
function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Return a concise uppercase badge label for an attachment chip.
 * @param {string} name - Attachment filename.
 * @param {AttachmentKind} kind - Attachment kind ('image', 'pdf', or 'document').
 * @param {string} [mimeType] - Optional MIME type hint.
 * @returns {string}
 */
export function getAttachmentBadgeLabel(
  name: string,
  kind: AttachmentKind,
  mimeType?: string
): string {
  if (kind === 'gif') {
    return 'GIF';
  }
  if (kind === 'video') {
    return 'VID';
  }
  if (kind === 'image') {
    return 'IMG';
  }
  if (kind === 'pdf') {
    return 'PDF';
  }
  const ext = getLowerExtension(name);
  if (ext && BADGE_BY_EXTENSION[ext]) {
    return BADGE_BY_EXTENSION[ext];
  }
  const normalizedMime = mimeType ? mimeType.trim().toLowerCase() : '';
  if (normalizedMime === 'image/gif') {
    return 'GIF';
  }
  if (normalizedMime.startsWith('video/')) {
    return 'VID';
  }
  if (normalizedMime === 'application/pdf') {
    return 'PDF';
  }
  if (normalizedMime.startsWith('image/')) {
    return 'IMG';
  }
  if (normalizedMime === 'text/csv') {
    return 'CSV';
  }
  if (normalizedMime === 'text/tab-separated-values') {
    return 'TSV';
  }
  if (normalizedMime === 'text/markdown') {
    return 'MD';
  }
  if (normalizedMime === 'application/json') {
    return 'JSON';
  }
  if (normalizedMime.startsWith('text/')) {
    return 'TXT';
  }
  return 'FILE';
}

/**
 * Build a readable hover tooltip for an attachment chip with filename, size/char count, and truncation status.
 * @param {{ name: string; kind: AttachmentKind; sizeBytes?: number; charCount?: number; truncated?: boolean; truncationSummary?: string }} meta - Attachment display metadata.
 * @returns {string}
 */
export function formatAttachmentTooltip(meta: {
  name: string;
  kind: AttachmentKind;
  sizeBytes?: number;
  charCount?: number;
  truncated?: boolean;
  truncationSummary?: string;
  embeddedImageCount?: number;
  embeddedImages?: StoredEmbeddedImageMeta[];
  durationSec?: number;
  width?: number;
  height?: number;
  frameCount?: number;
  isAnimated?: boolean;
  hasAudio?: boolean;
  transcriptProvider?: string;
}): string {
  const details: string[] = [];
  if (typeof meta.durationSec === 'number' && Number.isFinite(meta.durationSec) && meta.durationSec > 0) {
    details.push(formatMediaDuration(meta.durationSec));
  }
  if (
    typeof meta.width === 'number'
    && typeof meta.height === 'number'
    && meta.width > 0
    && meta.height > 0
  ) {
    details.push(`${Math.floor(meta.width)}x${Math.floor(meta.height)}`);
  }
  if (meta.kind === 'gif' && typeof meta.frameCount === 'number' && meta.frameCount > 1) {
    details.push(`${Math.floor(meta.frameCount)} frames`);
  }
  if (meta.kind === 'video' && meta.hasAudio !== undefined) {
    details.push(meta.hasAudio ? (meta.transcriptProvider ? `Audio (${meta.transcriptProvider})` : 'Audio') : 'No audio');
  }
  if (typeof meta.charCount === 'number' && Number.isFinite(meta.charCount) && meta.charCount > 0) {
    details.push(`${Math.floor(meta.charCount).toLocaleString()} chars`);
  }
  const imageCount = typeof meta.embeddedImageCount === 'number' && Number.isFinite(meta.embeddedImageCount)
    ? Math.floor(meta.embeddedImageCount)
    : (Array.isArray(meta.embeddedImages) ? meta.embeddedImages.length : 0);
  if (imageCount > 0) {
    details.push(`${imageCount} ${imageCount === 1 ? 'image' : 'images'}`);
  }
  if (typeof meta.sizeBytes === 'number' && Number.isFinite(meta.sizeBytes) && meta.sizeBytes > 0) {
    details.push(formatByteSize(meta.sizeBytes));
  }
  if (meta.truncated) {
    details.push(meta.truncationSummary ? meta.truncationSummary : 'Truncated');
  }
  if (details.length === 0) {
    return meta.name;
  }
  return `${meta.name} — ${details.join(' • ')}`;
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
