import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  disambiguateAttachmentName,
  normalizeStoredAttachmentMeta,
  parseStoredAttachmentsJson,
  sanitizeAttachmentFilename,
  serializeStoredAttachments,
  type AttachmentKind,
  type AttachmentSource,
  type StoredAttachmentMeta
} from '../src/shared/attachments';

export const MAX_ATTACHMENT_FILE_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_BINARY_ATTACHMENTS_PER_REQUEST = 6;
export const MAX_EXTRACTED_PDF_TEXT_CHARS = 60_000;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
};

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'application/pdf': '.pdf'
};

export interface AttachmentManagerLogger {
  warn?: (...args: unknown[]) => void;
}

export interface AttachmentManagerDeps {
  baseDir: string;
  fsImpl?: typeof fs;
  extractPdfText?: (buffer: Buffer) => Promise<string>;
  maxBinaryAttachments?: number;
  maxFileBytes?: number;
  logger?: AttachmentManagerLogger;
}

export interface ConversationMessageWithAttachments {
  role: string;
  content: unknown;
  attachments?: StoredAttachmentMeta[];
}

export interface HydrateMessagesOptions {
  supportsNativePdf: boolean;
  maxBinaryAttachments?: number;
}

export interface HydratedProviderMessage {
  role: string;
  content: string | Array<Record<string, unknown>>;
}

export interface ResolvedAttachmentFileResult {
  success: boolean;
  attachment?: {
    type: 'image' | 'pdf';
    name: string;
    mimeType: string;
    dataUrl: string;
    sizeBytes: number;
  };
  error?: string;
}

const importEsm = new Function('specifier', 'return import(specifier)') as <T>(specifier: string) => Promise<T>;
let unpdfModulePromise: Promise<{
  extractText: (data: Uint8Array, options?: { mergePages?: boolean }) => Promise<{ text?: string | string[] }>;
}> | null = null;

/**
 * Lazily load the ESM-only unpdf package from CommonJS Electron.
 * @returns {Promise<{ extractText: Function }>}
 */
function loadUnpdfModule(): Promise<{
  extractText: (data: Uint8Array, options?: { mergePages?: boolean }) => Promise<{ text?: string | string[] }>;
}> {
  if (!unpdfModulePromise) {
    unpdfModulePromise = importEsm('unpdf');
  }
  return unpdfModulePromise;
}

/**
 * Extract selectable text from a PDF buffer using unpdf, capping length safely.
 * @param {Buffer} buffer - Raw PDF file bytes.
 * @returns {Promise<string>}
 */
export async function extractPdfTextFromBuffer(buffer: Buffer): Promise<string> {
  try {
    const { extractText } = await loadUnpdfModule();
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    const rawText = Array.isArray(result?.text)
      ? result.text.join('\n\n')
      : (typeof result?.text === 'string' ? result.text : '');
    const normalized = rawText
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!normalized) {
      return '';
    }
    if (normalized.length <= MAX_EXTRACTED_PDF_TEXT_CHARS) {
      return normalized;
    }
    return `${normalized.slice(0, MAX_EXTRACTED_PDF_TEXT_CHARS)}\n\n[Truncated after ${MAX_EXTRACTED_PDF_TEXT_CHARS} characters]`;
  } catch {
    return '';
  }
}

/**
 * Sanitize a conversation identifier for safe use as a directory name.
 * @param {string} conversationId - Raw conversation identifier.
 * @returns {string}
 */
function sanitizeConversationFolder(conversationId: string): string {
  const trimmed = String(conversationId || '').trim();
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
  return cleaned || 'default';
}

/**
 * Resolve MIME type from a file path, expected type, and optional hint.
 * @param {string} filePath - Local file path.
 * @param {string} expectedType - Expected attachment type ('image' or 'pdf').
 * @param {string} hintedMimeType - Optional MIME hint.
 * @returns {string | null}
 */
function resolveAttachmentMimeType(filePath: string, expectedType = '', hintedMimeType = ''): string | null {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const hinted = String(hintedMimeType || '').trim().toLowerCase();
  const expected = String(expectedType || '').trim().toLowerCase();

  if (expected === 'pdf' || ext === '.pdf' || hinted === 'application/pdf') {
    if (ext && ext !== '.pdf' && hinted !== 'application/pdf') {
      return null;
    }
    return 'application/pdf';
  }

  if (hinted.startsWith('image/')) {
    return hinted;
  }

  if (IMAGE_MIME_BY_EXT[ext]) {
    return IMAGE_MIME_BY_EXT[ext];
  }

  if (expected === 'image') {
    return 'image/png';
  }

  return null;
}

/**
 * Ensure a PDF filename ends with .pdf.
 * @param {string} filename - Candidate filename.
 * @returns {string}
 */
function ensurePdfFilename(filename: string): string {
  const base = sanitizeAttachmentFilename(filename, 'document.pdf');
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

/**
 * Decode a base64 data URL into MIME type and raw Buffer.
 * @param {string} dataUrl - Input data URL.
 * @returns {{ mimeType: string; buffer: Buffer } | null}
 */
function decodeDataUrl(dataUrl: string): { mimeType: string; buffer: Buffer } | null {
  const trimmed = String(dataUrl || '').trim();
  if (!trimmed.startsWith('data:')) {
    return null;
  }
  const commaIndex = trimmed.indexOf(',');
  if (commaIndex <= 5) {
    return null;
  }
  const meta = trimmed.slice(5, commaIndex);
  const payload = trimmed.slice(commaIndex + 1);
  const isBase64 = /;base64$/i.test(meta);
  const mimeType = meta.replace(/;base64$/i, '').trim().toLowerCase() || 'application/octet-stream';
  try {
    const buffer = isBase64
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
    if (buffer.length === 0) {
      return null;
    }
    return { mimeType, buffer };
  } catch {
    return null;
  }
}

/**
 * Deep main-process manager owning attachment persistence, local PDF text extraction,
 * multi-turn provider hydration, and conversation attachment cleanup.
 */
export class AttachmentManager {
  private readonly baseDir: string;
  private readonly fsImpl: typeof fs;
  private readonly extractPdfText: (buffer: Buffer) => Promise<string>;
  private readonly maxBinaryAttachments: number;
  private readonly maxFileBytes: number;
  private readonly logger: AttachmentManagerLogger;

  /**
   * Create an AttachmentManager instance.
   * @param {AttachmentManagerDeps} deps - Injected filesystem, directory, and PDF extractor dependencies.
   */
  constructor(deps: AttachmentManagerDeps) {
    this.baseDir = path.resolve(deps.baseDir);
    this.fsImpl = deps.fsImpl ?? fs;
    this.extractPdfText = deps.extractPdfText ?? extractPdfTextFromBuffer;
    this.maxBinaryAttachments = Number.isInteger(deps.maxBinaryAttachments) && (deps.maxBinaryAttachments ?? 0) > 0
      ? Number(deps.maxBinaryAttachments)
      : DEFAULT_MAX_BINARY_ATTACHMENTS_PER_REQUEST;
    this.maxFileBytes = Number.isInteger(deps.maxFileBytes) && (deps.maxFileBytes ?? 0) > 0
      ? Number(deps.maxFileBytes)
      : MAX_ATTACHMENT_FILE_BYTES;
    this.logger = deps.logger ?? {};
  }

  /**
   * Resolve a relative path under baseDir while preventing directory traversal.
   * @param {string} relativePath - Stored relative path.
   * @returns {string | null}
   */
  private resolveSafePath(relativePath: string): string | null {
    const normalized = String(relativePath || '').trim().replace(/\\/g, '/');
    if (!normalized || normalized.startsWith('/') || normalized.includes('..')) {
      return null;
    }
    const candidate = path.resolve(this.baseDir, normalized);
    const rootWithSep = this.baseDir.endsWith(path.sep) ? this.baseDir : `${this.baseDir}${path.sep}`;
    if (!candidate.startsWith(rootWithSep)) {
      return null;
    }
    return candidate;
  }

  /**
   * Validate and read one local file reference into a renderer-compatible attachment payload.
   * @param {unknown} payload - IPC file reference payload.
   * @returns {ResolvedAttachmentFileResult}
   */
  resolveAttachmentFile(payload: unknown): ResolvedAttachmentFileResult {
    try {
      const record = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
      const attachmentPath = typeof record.path === 'string' ? record.path.trim() : '';
      if (!attachmentPath || attachmentPath.includes('\0')) {
        return { success: false, error: 'Invalid attachment path.' };
      }

      if (!this.fsImpl.existsSync(attachmentPath)) {
        return { success: false, error: 'Attachment file was not found.' };
      }

      const stat = this.fsImpl.statSync(attachmentPath);
      if (!stat.isFile()) {
        return { success: false, error: 'Attachment path is not a file.' };
      }

      if (!Number.isFinite(stat.size) || stat.size <= 0) {
        return { success: false, error: 'Attachment file is empty.' };
      }

      if (stat.size > this.maxFileBytes) {
        return { success: false, error: 'Attachment file is too large.' };
      }

      const expectedType = typeof record.type === 'string' ? record.type.trim().toLowerCase() : '';
      const hintedMimeType = typeof record.mimeType === 'string' ? record.mimeType.trim().toLowerCase() : '';
      const mimeType = resolveAttachmentMimeType(attachmentPath, expectedType, hintedMimeType);
      if (!mimeType) {
        return { success: false, error: 'Unsupported attachment type. Use image or PDF files.' };
      }

      const defaultName = path.basename(attachmentPath) || (mimeType === 'application/pdf' ? 'document.pdf' : 'image.png');
      const requestedName = sanitizeAttachmentFilename(record.name, defaultName);
      const outputName = mimeType === 'application/pdf' ? ensurePdfFilename(requestedName) : requestedName;
      const fileBuffer = this.fsImpl.readFileSync(attachmentPath);
      const dataUrl = `data:${mimeType};base64,${fileBuffer.toString('base64')}`;
      return {
        success: true,
        attachment: {
          type: mimeType === 'application/pdf' ? 'pdf' : 'image',
          name: outputName,
          mimeType,
          dataUrl,
          sizeBytes: fileBuffer.length
        }
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to read attachment file.'
      };
    }
  }

  /**
   * Persist incoming turn attachments onto local disk and extract selectable PDF text.
   * @param {string} conversationId - Owning conversation identifier.
   * @param {unknown} pendingInputs - Incoming attachment inputs from renderer or workflow.
   * @param {StoredAttachmentMeta[]} [existingConversationAttachments] - Earlier attachments in the conversation for filename disambiguation.
   * @returns {Promise<StoredAttachmentMeta[]>}
   */
  async persistTurnAttachments(
    conversationId: string,
    pendingInputs: unknown,
    existingConversationAttachments: StoredAttachmentMeta[] = []
  ): Promise<StoredAttachmentMeta[]> {
    if (!Array.isArray(pendingInputs) || pendingInputs.length === 0) {
      return [];
    }

    const folder = sanitizeConversationFolder(conversationId);
    const targetDir = path.join(this.baseDir, folder);
    this.fsImpl.mkdirSync(targetDir, { recursive: true });

    const usedNames = new Set<string>(
      existingConversationAttachments
        .map((item) => item?.name?.trim().toLowerCase())
        .filter((name): name is string => Boolean(name))
    );

    const persisted: StoredAttachmentMeta[] = [];

    for (const rawInput of pendingInputs) {
      if (!rawInput || typeof rawInput !== 'object') {
        continue;
      }

      const alreadyStored = normalizeStoredAttachmentMeta(rawInput);
      if (alreadyStored) {
        const resolvedExisting = this.resolveSafePath(alreadyStored.relativePath);
        if (resolvedExisting && this.fsImpl.existsSync(resolvedExisting)) {
          usedNames.add(alreadyStored.name.toLowerCase());
          persisted.push(alreadyStored);
          continue;
        }
      }

      const extracted = this.readPendingInputBytes(rawInput as Record<string, unknown>);
      if (!extracted) {
        continue;
      }

      if (extracted.buffer.length === 0 || extracted.buffer.length > this.maxFileBytes) {
        this.logger.warn?.(`Skipping attachment "${extracted.rawName}" due to invalid size (${extracted.buffer.length} bytes).`);
        continue;
      }

      const uniqueName = disambiguateAttachmentName(
        extracted.kind === 'pdf' ? ensurePdfFilename(extracted.rawName) : extracted.rawName,
        usedNames
      );
      const id = crypto.randomUUID();
      const ext = EXT_BY_MIME[extracted.mimeType]
        || (extracted.kind === 'pdf' ? '.pdf' : '.png');
      const relativePath = `${folder}/${id}${ext}`;
      const diskPath = path.join(this.baseDir, relativePath);
      this.fsImpl.writeFileSync(diskPath, extracted.buffer);

      let extractedTextPath: string | null = null;
      if (extracted.kind === 'pdf') {
        const extractedText = await this.extractPdfText(extracted.buffer);
        if (extractedText) {
          extractedTextPath = `${folder}/${id}.txt`;
          this.fsImpl.writeFileSync(path.join(this.baseDir, extractedTextPath), extractedText, 'utf8');
        }
      }

      persisted.push({
        id,
        kind: extracted.kind,
        name: uniqueName,
        mimeType: extracted.mimeType,
        sizeBytes: extracted.buffer.length,
        relativePath,
        ...(extractedTextPath ? { extractedTextPath } : {}),
        ...(extracted.source ? { source: extracted.source } : {})
      });
    }

    return persisted;
  }

  /**
   * Read raw bytes and normalized type metadata from a pending attachment input.
   * @param {Record<string, unknown>} record - Raw attachment input object.
   * @returns {{ kind: AttachmentKind; rawName: string; mimeType: string; buffer: Buffer; source?: AttachmentSource } | null}
   */
  private readPendingInputBytes(record: Record<string, unknown>): {
    kind: AttachmentKind;
    rawName: string;
    mimeType: string;
    buffer: Buffer;
    source?: AttachmentSource;
  } | null {
    const rawSource = record.source === 'screenshot' ? 'screenshot' : (record.source === 'file' ? 'file' : undefined);
    const localPath = typeof record.path === 'string' ? record.path.trim() : '';

    if (localPath) {
      try {
        if (!this.fsImpl.existsSync(localPath)) {
          return null;
        }
        const stat = this.fsImpl.statSync(localPath);
        if (!stat.isFile() || stat.size <= 0 || stat.size > this.maxFileBytes) {
          return null;
        }
        const expectedType = String(record.kind || record.type || '').trim().toLowerCase();
        const hintedMime = String(record.mimeType || '').trim().toLowerCase();
        const mimeType = resolveAttachmentMimeType(localPath, expectedType, hintedMime);
        if (!mimeType) {
          return null;
        }
        const kind: AttachmentKind = mimeType === 'application/pdf' ? 'pdf' : 'image';
        const rawName = sanitizeAttachmentFilename(record.name, path.basename(localPath) || 'attachment');
        const buffer = this.fsImpl.readFileSync(localPath);
        return { kind, rawName, mimeType, buffer, source: rawSource ?? 'file' };
      } catch {
        return null;
      }
    }

    let dataUrl = typeof record.dataUrl === 'string' ? record.dataUrl.trim() : '';
    let rawName = sanitizeAttachmentFilename(record.name, '');

    if (!dataUrl && record.type === 'image_url') {
      const imageObj = record.image_url as { url?: unknown } | undefined;
      dataUrl = typeof imageObj?.url === 'string' ? imageObj.url.trim() : '';
      if (!rawName) {
        rawName = 'image.png';
      }
    }

    if (!dataUrl && record.type === 'file') {
      const fileObj = record.file as { filename?: unknown; file_data?: unknown } | undefined;
      dataUrl = typeof fileObj?.file_data === 'string' ? fileObj.file_data.trim() : '';
      if (!rawName) {
        rawName = sanitizeAttachmentFilename(fileObj?.filename, 'document.pdf');
      }
    }

    if (!dataUrl) {
      return null;
    }

    const decoded = decodeDataUrl(dataUrl);
    if (!decoded) {
      return null;
    }

    const rawKind = String(record.kind || record.type || '').trim().toLowerCase();
    const isPdf = rawKind === 'pdf' || decoded.mimeType === 'application/pdf';
    const isImage = rawKind === 'image' || rawKind === 'image_url' || decoded.mimeType.startsWith('image/');
    if (!isPdf && !isImage) {
      return null;
    }

    const kind: AttachmentKind = isPdf ? 'pdf' : 'image';
    const mimeType = isPdf ? 'application/pdf' : (decoded.mimeType.startsWith('image/') ? decoded.mimeType : 'image/png');
    const fallbackName = kind === 'pdf'
      ? 'document.pdf'
      : (rawSource === 'screenshot' ? 'screenshot.png' : 'image.png');
    return {
      kind,
      rawName: rawName || fallbackName,
      mimeType,
      buffer: decoded.buffer,
      source: rawSource
    };
  }

  /**
   * Hydrate conversation messages with per-turn attachments, filename labels, and provider PDF capabilities.
   * @param {ConversationMessageWithAttachments[]} messages - Ordered conversation messages.
   * @param {HydrateMessagesOptions} options - Provider capabilities and binary attachment budget.
   * @returns {HydratedProviderMessage[]}
   */
  hydrateMessagesForProvider(
    messages: ConversationMessageWithAttachments[],
    options: HydrateMessagesOptions
  ): HydratedProviderMessage[] {
    const list = Array.isArray(messages) ? messages : [];
    const maxBinary = Number.isInteger(options.maxBinaryAttachments) && (options.maxBinaryAttachments ?? 0) > 0
      ? Number(options.maxBinaryAttachments)
      : this.maxBinaryAttachments;

    const binaryIdsInOrder: string[] = [];
    for (const msg of list) {
      if (msg?.role !== 'user' || !Array.isArray(msg.attachments)) {
        continue;
      }
      for (const att of msg.attachments) {
        if (!att) continue;
        if (att.kind === 'image' || (att.kind === 'pdf' && options.supportsNativePdf)) {
          binaryIdsInOrder.push(att.id);
        }
      }
    }

    const activeBinaryIds = new Set(
      binaryIdsInOrder.slice(Math.max(0, binaryIdsInOrder.length - maxBinary))
    );

    const hydrated: HydratedProviderMessage[] = [];
    for (const msg of list) {
      if (!msg || typeof msg !== 'object') {
        continue;
      }
      const attachments = msg.role === 'user' && Array.isArray(msg.attachments)
        ? msg.attachments
        : [];

      if (attachments.length === 0) {
        if (typeof msg.content === 'string') {
          if (msg.content.trim().length > 0) {
            hydrated.push({ role: msg.role, content: msg.content.trim() });
          }
        } else if (Array.isArray(msg.content) && msg.content.length > 0) {
          hydrated.push({ role: msg.role, content: msg.content as Array<Record<string, unknown>> });
        }
        continue;
      }

      const parts: Array<Record<string, unknown>> = [];
      if (typeof msg.content === 'string' && msg.content.trim().length > 0) {
        parts.push({ type: 'text', text: msg.content.trim() });
      } else if (Array.isArray(msg.content)) {
        for (const existingPart of msg.content) {
          if (existingPart && typeof existingPart === 'object') {
            parts.push(existingPart as Record<string, unknown>);
          }
        }
      }

      for (const meta of attachments) {
        parts.push(...this.buildAttachmentParts(meta, options.supportsNativePdf, activeBinaryIds.has(meta.id)));
      }

      if (parts.length > 0) {
        hydrated.push({ role: 'user', content: parts });
      }
    }

    return hydrated;
  }

  /**
   * Build provider-agnostic AI SDK parts for a single stored attachment.
   * @param {StoredAttachmentMeta} meta - Stored attachment metadata.
   * @param {boolean} supportsNativePdf - Whether the target provider accepts native PDF file parts.
   * @param {boolean} withinBinaryBudget - Whether this attachment is within the inline binary cap.
   * @returns {Array<Record<string, unknown>>}
   */
  private buildAttachmentParts(
    meta: StoredAttachmentMeta,
    supportsNativePdf: boolean,
    withinBinaryBudget: boolean
  ): Array<Record<string, unknown>> {
    const filePath = this.resolveSafePath(meta.relativePath);
    if (!filePath || !this.fsImpl.existsSync(filePath)) {
      return [{
        type: 'text',
        text: `[Previously attached ${meta.kind}: ${meta.name} — file not available on this device]`
      }];
    }

    if (meta.kind === 'image') {
      if (!withinBinaryBudget) {
        return [{
          type: 'text',
          text: `[Previously attached image: ${meta.name} — omitted to save context]`
        }];
      }
      const buffer = this.fsImpl.readFileSync(filePath);
      const dataUrl = `data:${meta.mimeType};base64,${buffer.toString('base64')}`;
      return [
        { type: 'text', text: `[Attached image: ${meta.name}]` },
        { type: 'image', image: dataUrl }
      ];
    }

    if (meta.kind === 'pdf') {
      const extractedText = this.readExtractedText(meta.extractedTextPath);
      if (supportsNativePdf) {
        if (!withinBinaryBudget) {
          if (extractedText) {
            return [{
              type: 'text',
              text: `[Attached PDF (extracted text): ${meta.name}]\n\n${extractedText}`
            }];
          }
          return [{
            type: 'text',
            text: `[Previously attached PDF: ${meta.name} — omitted to save context]`
          }];
        }
        const buffer = this.fsImpl.readFileSync(filePath);
        const dataUrl = `data:application/pdf;base64,${buffer.toString('base64')}`;
        return [
          { type: 'text', text: `[Attached PDF: ${meta.name}]` },
          {
            type: 'file',
            data: dataUrl,
            mimeType: 'application/pdf',
            mediaType: 'application/pdf',
            filename: meta.name
          }
        ];
      }

      if (extractedText) {
        return [{
          type: 'text',
          text: `[Attached PDF: ${meta.name}]\n\n${extractedText}`
        }];
      }
      return [{
        type: 'text',
        text: `[Attached PDF: ${meta.name} — no selectable text could be extracted; this model does not support binary PDF input]`
      }];
    }

    return [{
      type: 'text',
      text: `[Attached file: ${meta.name}]`
    }];
  }

  /**
   * Read cached extracted text for an attachment if present on disk.
   * @param {string | null | undefined} extractedTextPath - Relative path to extracted text file.
   * @returns {string}
   */
  private readExtractedText(extractedTextPath: string | null | undefined): string {
    if (!extractedTextPath) {
      return '';
    }
    const resolved = this.resolveSafePath(extractedTextPath);
    if (!resolved || !this.fsImpl.existsSync(resolved)) {
      return '';
    }
    try {
      return this.fsImpl.readFileSync(resolved, 'utf8').trim();
    } catch {
      return '';
    }
  }

  /**
   * Read an attachment image preview as a data URL for renderer display.
   * @param {string} relativePath - Relative path under baseDir.
   * @param {string} [mimeType] - Optional MIME type override.
   * @returns {{ success: boolean; dataUrl?: string; error?: string }}
   */
  readAttachmentPreview(
    relativePath: string,
    mimeType?: string
  ): { success: boolean; dataUrl?: string; error?: string } {
    try {
      const resolved = this.resolveSafePath(relativePath);
      if (!resolved || !this.fsImpl.existsSync(resolved)) {
        return { success: false, error: 'Attachment preview is not available.' };
      }
      const ext = path.extname(resolved).toLowerCase();
      const resolvedMime = (typeof mimeType === 'string' && mimeType.trim().startsWith('image/'))
        ? mimeType.trim().toLowerCase()
        : (IMAGE_MIME_BY_EXT[ext] || 'image/png');
      const buffer = this.fsImpl.readFileSync(resolved);
      return {
        success: true,
        dataUrl: `data:${resolvedMime};base64,${buffer.toString('base64')}`
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to read attachment preview.'
      };
    }
  }

  /**
   * Copy stored attachments referenced by one turn into a forked target conversation folder.
   * @param {string | null | undefined} attachmentsJson - Serialized source turn attachments JSON.
   * @param {string} targetConversationId - Target forked conversation ID.
   * @returns {string | null}
   */
  copyTurnAttachments(attachmentsJson: string | null | undefined, targetConversationId: string): string | null {
    const parsed = parseStoredAttachmentsJson(attachmentsJson);
    if (parsed.length === 0) {
      return null;
    }

    const folder = sanitizeConversationFolder(targetConversationId);
    const targetDir = this.resolveSafePath(folder);
    if (!targetDir) {
      return serializeStoredAttachments(parsed);
    }

    this.fsImpl.mkdirSync(targetDir, { recursive: true });
    const copied: StoredAttachmentMeta[] = [];

    for (const meta of parsed) {
      const nextId = crypto.randomUUID();
      const sourcePath = this.resolveSafePath(meta.relativePath);
      if (!sourcePath || !this.fsImpl.existsSync(sourcePath)) {
        copied.push({ ...meta });
        continue;
      }

      const ext = path.extname(meta.relativePath) || EXT_BY_MIME[meta.mimeType] || '';
      const nextRelativePath = `${folder}/${nextId}${ext}`;
      const targetPath = path.join(this.baseDir, nextRelativePath);
      this.fsImpl.copyFileSync(sourcePath, targetPath);

      let nextExtractedTextPath: string | null | undefined = meta.extractedTextPath ?? null;
      if (meta.extractedTextPath) {
        const sourceTextPath = this.resolveSafePath(meta.extractedTextPath);
        if (sourceTextPath && this.fsImpl.existsSync(sourceTextPath)) {
          nextExtractedTextPath = `${folder}/${nextId}.txt`;
          this.fsImpl.copyFileSync(sourceTextPath, path.join(this.baseDir, nextExtractedTextPath));
        }
      }

      copied.push({
        ...meta,
        id: nextId,
        relativePath: nextRelativePath,
        ...(nextExtractedTextPath ? { extractedTextPath: nextExtractedTextPath } : {})
      });
    }

    return serializeStoredAttachments(copied);
  }

  /**
   * Delete all locally stored attachments for one conversation.
   * @param {string} conversationId - Conversation identifier.
   * @returns {void}
   */
  deleteConversationAttachments(conversationId: string): void {
    const trimmed = String(conversationId || '').trim();
    if (!trimmed) {
      return;
    }
    const folder = sanitizeConversationFolder(trimmed);
    const dirPath = this.resolveSafePath(folder);
    if (!dirPath) {
      return;
    }
    try {
      this.fsImpl.rmSync(dirPath, { recursive: true, force: true });
    } catch (error) {
      this.logger.warn?.(`Failed to delete attachment directory for ${trimmed}:`, error);
    }
  }

  /**
   * Delete locally stored attachments for multiple conversations.
   * @param {string[]} conversationIds - List of conversation identifiers.
   * @returns {void}
   */
  deleteConversationsAttachments(conversationIds: string[]): void {
    for (const id of Array.isArray(conversationIds) ? conversationIds : []) {
      this.deleteConversationAttachments(id);
    }
  }
}
