import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tool } from 'ai';
import { z } from 'zod';
import {
  disambiguateAttachmentName,
  normalizeStoredAttachmentMeta,
  parseStoredAttachmentsJson,
  sanitizeAttachmentFilename,
  serializeStoredAttachments,
  type AttachmentKind,
  type AttachmentSource,
  type StoredAttachmentMeta,
  type StoredEmbeddedImageMeta,
  type StoredMediaFrameMeta
} from '../src/shared/attachments';
import {
  classifyMediaPath,
  DEFAULT_FRAME_MAX_DIMENSION,
  DEFAULT_OVERVIEW_FRAME_COUNT,
  DEFAULT_STORED_VIDEO_COPY_MAX_BYTES,
  formatMediaDuration,
  resolveVideoDeliveryMode
} from '../src/shared/media';
import {
  computeEvenTimestamps,
  extractGifFrames,
  extractVideoFrame,
  extractVideoFrames,
  inspectGifFile,
  probeVideoFile,
  uploadFileToGeminiFilesApi,
  type ExtractedFrame,
  type GeminiUploadedFile,
  type GifMetadata,
  type MediaInspectorDeps,
  type VideoMetadata
} from './media-inspector';
import type { AudioTranscriptionResult } from './audio-transcription';
import {
  classifyDocumentPath,
  DEFAULT_MAX_DOCUMENT_CHARS,
  DEFAULT_MAX_DOCUMENT_FILE_BYTES,
  DEFAULT_MAX_PDF_CHARS,
  DEFAULT_MAX_PDF_FILE_BYTES,
  extractBufferContent,
  extractFileContent,
  extractPdfPagesFromBuffer,
  extractPdfTextFromBuffer,
  searchFileContent,
  zipKeynoteDirectory,
  type ExtractedFileResult,
  type ExtractFileOptions,
  type SearchFileOptions,
  type SearchFileResult
} from './file-content-extractor';

export const MAX_ATTACHMENT_FILE_BYTES = DEFAULT_MAX_PDF_FILE_BYTES;
export const MAX_DOCUMENT_ATTACHMENT_FILE_BYTES = DEFAULT_MAX_DOCUMENT_FILE_BYTES;
export const DEFAULT_MAX_BINARY_ATTACHMENTS_PER_REQUEST = 6;
export const MAX_EXTRACTED_PDF_TEXT_CHARS = DEFAULT_MAX_PDF_CHARS;
export const MAX_EXTRACTED_DOCUMENT_CHARS = DEFAULT_MAX_DOCUMENT_CHARS;
const TOOL_SLICE_MAX_CHARS = 20_000;
const MAX_INLINE_TRANSCRIPT_CHARS = 30_000;
const MAX_INSPECT_VIDEO_FRAMES = 6;
const INSPECT_FRAME_MAX_DIMENSION = 1280;

export { extractPdfTextFromBuffer };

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
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'text/tab-separated-values': '.tsv',
  'application/json': '.json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.apple.keynote': '.key'
};

export interface AttachmentManagerLogger {
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
}

export interface MediaInspectorAdapter {
  inspectGifFile?: (filePath: string, fsImpl?: typeof fs) => GifMetadata;
  probeVideoFile?: (filePath: string, deps?: MediaInspectorDeps) => Promise<VideoMetadata>;
  extractVideoFrame?: (
    filePath: string,
    timestampSec: number,
    options?: { maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }
  ) => Promise<ExtractedFrame>;
  extractVideoFrames?: (
    filePath: string,
    timestampsSec: number[],
    options?: { maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }
  ) => Promise<ExtractedFrame[]>;
  extractGifFrames?: (
    filePath: string,
    maxFrames: number,
    options?: { maxDimension?: number; durationSec?: number; deps?: MediaInspectorDeps }
  ) => Promise<ExtractedFrame[]>;
}

export interface AudioTranscriptionAdapter {
  getCapability: (preferredModelId?: string | null) => { available: boolean };
  transcribeVideoFile: (
    filePath: string,
    durationSec: number,
    options?: { preferredModelId?: string | null }
  ) => Promise<AudioTranscriptionResult>;
}

export interface AttachmentManagerDeps {
  baseDir: string;
  fsImpl?: typeof fs;
  extractPdfText?: (buffer: Buffer) => Promise<string>;
  extractDocumentContent?: (filePath: string, options?: ExtractFileOptions) => Promise<ExtractedFileResult>;
  searchDocumentContent?: (filePath: string, query: string, options?: SearchFileOptions) => Promise<SearchFileResult>;
  mediaInspector?: MediaInspectorAdapter;
  audioTranscriptionService?: AudioTranscriptionAdapter | null;
  uploadGeminiFile?: (params: {
    apiKey: string;
    filePath: string;
    mimeType: string;
    displayName?: string;
    fsImpl?: typeof fs;
  }) => Promise<GeminiUploadedFile>;
  getOpenRouterVideoModels?: () => string[];
  maxBinaryAttachments?: number;
  maxFileBytes?: number;
  maxDocumentFileBytes?: number;
  maxDocumentChars?: number;
  logger?: AttachmentManagerLogger;
}

export interface ConversationMessageWithAttachments {
  role: string;
  content: unknown;
  attachments?: StoredAttachmentMeta[];
}

export interface HydrateMessagesOptions {
  supportsNativePdf: boolean;
  supportsNativeVideo?: boolean;
  providerId?: string;
  modelId?: string;
  credential?: string | null;
  onStatus?: (statusText: string) => void;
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

export interface InspectedAttachmentFileResult {
  success: boolean;
  attachment?: {
    kind: AttachmentKind;
    type: AttachmentKind;
    name: string;
    mimeType: string;
    path: string;
    sizeBytes: number;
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
    videoCodec?: string;
    audioCodec?: string;
    previewDataUrl?: string;
  };
  error?: string;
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
 * Resolve image or PDF MIME type from a file path, expected type, and optional hint.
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
 * Check whether a path and MIME hint correspond to a raster image attachment.
 * @param {string} filePath - Local file path.
 * @param {string} hintedMimeType - Optional MIME type hint.
 * @returns {string | null}
 */
function detectImageMimeType(filePath: string, hintedMimeType = ''): string | null {
  const ext = path.extname(filePath).toLowerCase();
  const hinted = hintedMimeType.trim().toLowerCase();
  if (ext === '.gif' || hinted === 'image/gif') {
    return null;
  }
  if (ext && IMAGE_MIME_BY_EXT[ext]) {
    return IMAGE_MIME_BY_EXT[ext];
  }
  if (hinted.startsWith('image/') && hinted !== 'image/svg+xml') {
    return hinted;
  }
  return null;
}

/**
 * Decode a base64 or URI-encoded data URL into MIME type and raw Buffer.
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
 * Build a hint instructing the model how to inspect a truncated attachment using partial-read tools.
 * @param {StoredAttachmentMeta} meta - Truncated attachment metadata.
 * @returns {string}
 */
function buildTruncationToolHint(meta: StoredAttachmentMeta): string {
  const summary = meta.truncationSummary ? `${meta.truncationSummary}. ` : '';
  return `[Note: "${meta.name}" (attachmentId: "${meta.id}") was truncated. ${summary}Call read_attachment or search_attachment with attachmentId="${meta.id}" to inspect other sections or search the full file.]`;
}

/**
 * Compute a safe file extension to use when persisting an attachment on disk.
 * @param {string} rawName - Original filename.
 * @param {AttachmentKind} kind - Normalized attachment kind.
 * @param {string} mimeType - Normalized MIME type.
 * @returns {string}
 */
function resolveStoredExtension(rawName: string, kind: AttachmentKind, mimeType: string): string {
  const extFromName = path.extname(rawName).toLowerCase();
  if (kind === 'document' && extFromName) {
    return extFromName;
  }
  if (EXT_BY_MIME[mimeType]) {
    return EXT_BY_MIME[mimeType];
  }
  if (extFromName) {
    return extFromName;
  }
  if (kind === 'pdf') {
    return '.pdf';
  }
  if (kind === 'document') {
    return '.txt';
  }
  return '.png';
}

/**
 * Deep main-process manager owning attachment validation, persistence, extraction,
 * multi-turn provider hydration, partial-read tool creation, and cleanup.
 */
export class AttachmentManager {
  private readonly baseDir: string;
  private readonly fsImpl: typeof fs;
  private readonly extractPdfText: ((buffer: Buffer) => Promise<string>) | null;
  private readonly extractDocumentContent: (filePath: string, options?: ExtractFileOptions) => Promise<ExtractedFileResult>;
  private readonly searchDocumentContent: (filePath: string, query: string, options?: SearchFileOptions) => Promise<SearchFileResult>;
  private readonly mediaInspector: Required<MediaInspectorAdapter>;
  private readonly audioTranscriptionService: AudioTranscriptionAdapter | null;
  private readonly uploadGeminiFile: (params: {
    apiKey: string;
    filePath: string;
    mimeType: string;
    displayName?: string;
    fsImpl?: typeof fs;
  }) => Promise<GeminiUploadedFile>;
  private readonly getOpenRouterVideoModels: (() => string[]) | null;
  private readonly maxBinaryAttachments: number;
  private readonly maxFileBytes: number;
  private readonly maxDocumentFileBytes: number;
  private readonly maxDocumentChars: number;
  private readonly logger: AttachmentManagerLogger;
  private readonly geminiUploadCache: Map<string, GeminiUploadedFile>;
  private readonly transcriptCache: Map<string, {
    transcriptPath: string;
    transcriptCharCount: number;
    transcriptTruncated: boolean;
    transcriptProvider: string;
  }>;

  /**
   * Create an AttachmentManager instance.
   * @param {AttachmentManagerDeps} deps - Injected filesystem, directory, and extractor dependencies.
   */
  constructor(deps: AttachmentManagerDeps) {
    this.baseDir = path.resolve(deps.baseDir);
    this.fsImpl = deps.fsImpl ?? fs;
    this.extractPdfText = deps.extractPdfText ?? null;
    this.extractDocumentContent = deps.extractDocumentContent ?? extractFileContent;
    this.searchDocumentContent = deps.searchDocumentContent ?? searchFileContent;
    this.mediaInspector = {
      inspectGifFile: deps.mediaInspector?.inspectGifFile ?? inspectGifFile,
      probeVideoFile: deps.mediaInspector?.probeVideoFile ?? probeVideoFile,
      extractVideoFrame: deps.mediaInspector?.extractVideoFrame ?? extractVideoFrame,
      extractVideoFrames: deps.mediaInspector?.extractVideoFrames ?? extractVideoFrames,
      extractGifFrames: deps.mediaInspector?.extractGifFrames ?? extractGifFrames
    };
    this.audioTranscriptionService = deps.audioTranscriptionService ?? null;
    this.uploadGeminiFile = deps.uploadGeminiFile ?? uploadFileToGeminiFilesApi;
    this.getOpenRouterVideoModels = deps.getOpenRouterVideoModels ?? null;
    this.maxBinaryAttachments = Number.isInteger(deps.maxBinaryAttachments) && (deps.maxBinaryAttachments ?? 0) > 0
      ? Number(deps.maxBinaryAttachments)
      : DEFAULT_MAX_BINARY_ATTACHMENTS_PER_REQUEST;
    this.maxFileBytes = Number.isInteger(deps.maxFileBytes) && (deps.maxFileBytes ?? 0) > 0
      ? Number(deps.maxFileBytes)
      : MAX_ATTACHMENT_FILE_BYTES;
    this.maxDocumentFileBytes = Number.isInteger(deps.maxDocumentFileBytes) && (deps.maxDocumentFileBytes ?? 0) > 0
      ? Number(deps.maxDocumentFileBytes)
      : MAX_DOCUMENT_ATTACHMENT_FILE_BYTES;
    this.maxDocumentChars = Number.isInteger(deps.maxDocumentChars) && (deps.maxDocumentChars ?? 0) > 0
      ? Number(deps.maxDocumentChars)
      : MAX_EXTRACTED_DOCUMENT_CHARS;
    this.logger = deps.logger ?? {};
    this.geminiUploadCache = new Map();
    this.transcriptCache = new Map();
  }

  /**
   * Build a page-array extractor compatible with extractFileContent when a custom extractPdfText callback is injected.
   * @returns {((buffer: Buffer) => Promise<string[]>) | undefined}
   */
  private getPdfPagesExtractor(): ((buffer: Buffer) => Promise<string[]>) | undefined {
    const customPdf = this.extractPdfText;
    if (!customPdf) {
      return undefined;
    }
    return async (buffer: Buffer): Promise<string[]> => {
      const text = await customPdf(buffer);
      return text.trim() ? [text.trim()] : [];
    };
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
   * Validate and read one local image/PDF file reference into a renderer-compatible data URL payload.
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
   * Validate and inspect an image, PDF, or document file immediately upon attach.
   * Rejects empty, oversized, binary, corrupt, unreadable Keynote, and legacy Office files.
   * @param {unknown} payload - IPC payload containing local path, optional name, and MIME hint.
   * @returns {Promise<InspectedAttachmentFileResult>}
   */
  async inspectAttachmentFile(payload: unknown): Promise<InspectedAttachmentFileResult> {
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
      const ext = path.extname(attachmentPath).toLowerCase();
      const hintedMime = typeof record.mimeType === 'string' ? record.mimeType.trim().toLowerCase() : '';
      const defaultName = path.basename(attachmentPath) || 'attachment';
      const outputName = sanitizeAttachmentFilename(record.name, defaultName);

      if (stat.isDirectory()) {
        if (ext !== '.key') {
          return { success: false, error: 'Attachment path is not a file.' };
        }
        const extracted = await this.extractDocumentContent(attachmentPath, {
          fsImpl: this.fsImpl,
          maxChars: this.maxDocumentChars
        });
        return {
          success: true,
          attachment: {
            kind: 'document',
            type: 'document',
            name: outputName,
            mimeType: extracted.mimeType,
            path: attachmentPath,
            sizeBytes: 0,
            charCount: extracted.charCount,
            truncated: extracted.truncated,
            ...(extracted.truncationSummary ? { truncationSummary: extracted.truncationSummary } : {})
          }
        };
      }

      if (!stat.isFile()) {
        return { success: false, error: 'Attachment path is not a file.' };
      }

      if (!Number.isFinite(stat.size) || stat.size <= 0) {
        return { success: false, error: 'Attachment file is empty.' };
      }

      const mediaClass = classifyMediaPath(attachmentPath, hintedMime);
      if (mediaClass?.kind === 'gif') {
        const gifMeta = this.mediaInspector.inspectGifFile(attachmentPath, this.fsImpl);
        let previewDataUrl: string | undefined;
        try {
          if (stat.size <= 4 * 1024 * 1024) {
            const rawGif = this.fsImpl.readFileSync(attachmentPath);
            previewDataUrl = `data:image/gif;base64,${rawGif.toString('base64')}`;
          } else {
            const thumb = await this.mediaInspector.extractVideoFrame(attachmentPath, 0, {
              maxDimension: 256,
              durationSec: gifMeta.durationSec,
              deps: { fsImpl: this.fsImpl }
            });
            previewDataUrl = `data:image/jpeg;base64,${thumb.buffer.toString('base64')}`;
          }
        } catch (error) {
          this.logger.warn?.(`GIF preview generation failed for "${outputName}":`, error);
        }
        return {
          success: true,
          attachment: {
            kind: 'gif',
            type: 'gif',
            name: outputName,
            mimeType: 'image/gif',
            path: attachmentPath,
            sizeBytes: stat.size,
            width: gifMeta.width,
            height: gifMeta.height,
            frameCount: gifMeta.frameCount,
            durationSec: gifMeta.durationSec,
            isAnimated: gifMeta.isAnimated,
            ...(previewDataUrl ? { previewDataUrl } : {})
          }
        };
      }

      if (mediaClass?.kind === 'video') {
        const videoMeta = await this.mediaInspector.probeVideoFile(attachmentPath, { fsImpl: this.fsImpl });
        let previewDataUrl: string | undefined;
        try {
          const thumbTs = computeEvenTimestamps(videoMeta.durationSec, 1)[0] ?? 0;
          const thumb = await this.mediaInspector.extractVideoFrame(attachmentPath, thumbTs, {
            maxDimension: 256,
            durationSec: videoMeta.durationSec,
            deps: { fsImpl: this.fsImpl }
          });
          previewDataUrl = `data:image/jpeg;base64,${thumb.buffer.toString('base64')}`;
        } catch (error) {
          this.logger.warn?.(`Video thumbnail generation failed for "${outputName}":`, error);
        }
        return {
          success: true,
          attachment: {
            kind: 'video',
            type: 'video',
            name: outputName,
            mimeType: mediaClass.mimeType,
            path: attachmentPath,
            sizeBytes: stat.size,
            width: videoMeta.width,
            height: videoMeta.height,
            durationSec: videoMeta.durationSec,
            hasAudio: videoMeta.hasAudio,
            ...(videoMeta.videoCodec ? { videoCodec: videoMeta.videoCodec } : {}),
            ...(videoMeta.audioCodec ? { audioCodec: videoMeta.audioCodec } : {}),
            ...(previewDataUrl ? { previewDataUrl } : {})
          }
        };
      }

      const imageMime = detectImageMimeType(attachmentPath, hintedMime);
      if (imageMime) {
        if (stat.size > this.maxFileBytes) {
          return { success: false, error: 'Image file is too large.' };
        }
        return {
          success: true,
          attachment: {
            kind: 'image',
            type: 'image',
            name: outputName,
            mimeType: imageMime,
            path: attachmentPath,
            sizeBytes: stat.size
          }
        };
      }

      const classification = classifyDocumentPath(attachmentPath, hintedMime);
      if (!classification.supported) {
        return { success: false, error: classification.error };
      }

      if (classification.format === 'pdf') {
        if (stat.size > this.maxFileBytes) {
          return { success: false, error: 'PDF file is too large.' };
        }
        const extracted = await this.extractDocumentContent(attachmentPath, {
          fsImpl: this.fsImpl,
          maxFileBytes: this.maxFileBytes,
          maxChars: MAX_EXTRACTED_PDF_TEXT_CHARS,
          extractPdfPages: this.getPdfPagesExtractor()
        });
        return {
          success: true,
          attachment: {
            kind: 'pdf',
            type: 'pdf',
            name: ensurePdfFilename(outputName),
            mimeType: 'application/pdf',
            path: attachmentPath,
            sizeBytes: stat.size,
            charCount: extracted.charCount,
            truncated: extracted.truncated,
            ...(extracted.truncationSummary ? { truncationSummary: extracted.truncationSummary } : {})
          }
        };
      }

      const extracted = await this.extractDocumentContent(attachmentPath, {
        fsImpl: this.fsImpl,
        maxFileBytes: this.maxDocumentFileBytes,
        maxChars: this.maxDocumentChars,
        extractEmbeddedImages: false
      });
      return {
        success: true,
        attachment: {
          kind: 'document',
          type: 'document',
          name: outputName,
          mimeType: extracted.mimeType,
          path: attachmentPath,
          sizeBytes: stat.size,
          charCount: extracted.charCount,
          truncated: extracted.truncated,
          ...(extracted.truncationSummary ? { truncationSummary: extracted.truncationSummary } : {}),
          ...(extracted.embeddedImageCount ? { embeddedImageCount: extracted.embeddedImageCount } : {})
        }
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to inspect attachment file.'
      };
    }
  }

  /**
   * Persist incoming turn attachments onto local disk and extract text for PDFs and documents.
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
        if (
          (resolvedExisting && this.fsImpl.existsSync(resolvedExisting))
          || (alreadyStored.sourcePath && this.fsImpl.existsSync(alreadyStored.sourcePath))
        ) {
          usedNames.add(alreadyStored.name.toLowerCase());
          persisted.push(alreadyStored);
          continue;
        }
      }

      const inputRecord = rawInput as Record<string, unknown>;
      const inputPath = typeof inputRecord.path === 'string' ? inputRecord.path.trim() : '';
      const hintedMime = typeof inputRecord.mimeType === 'string' ? inputRecord.mimeType.trim().toLowerCase() : '';
      const mediaClass = inputPath ? classifyMediaPath(inputPath, hintedMime) : null;
      if (mediaClass && inputPath && this.fsImpl.existsSync(inputPath)) {
        const mediaMeta = await this.persistMediaAttachment({
          folder,
          localPath: inputPath,
          rawName: sanitizeAttachmentFilename(inputRecord.name, path.basename(inputPath) || 'media'),
          kind: mediaClass.kind,
          mimeType: mediaClass.mimeType,
          source: inputRecord.source === 'screenshot' ? 'screenshot' : 'file',
          usedNames
        });
        if (mediaMeta) {
          persisted.push(mediaMeta);
        }
        continue;
      }

      const readResult = await this.readPendingInputBytes(inputRecord);
      if (!readResult) {
        continue;
      }

      const maxAllowedBytes = readResult.kind === 'document' ? this.maxDocumentFileBytes : this.maxFileBytes;
      if (readResult.buffer.length === 0 || readResult.buffer.length > maxAllowedBytes) {
        this.logger.warn?.(`Skipping attachment "${readResult.rawName}" due to invalid size (${readResult.buffer.length} bytes).`);
        continue;
      }

      const uniqueName = disambiguateAttachmentName(
        readResult.kind === 'pdf' ? ensurePdfFilename(readResult.rawName) : readResult.rawName,
        usedNames
      );
      const id = crypto.randomUUID();
      const ext = resolveStoredExtension(readResult.rawName, readResult.kind, readResult.mimeType);
      const relativePath = `${folder}/${id}${ext}`;
      const diskPath = path.join(this.baseDir, relativePath);
      this.fsImpl.writeFileSync(diskPath, readResult.buffer);

      let extractedTextPath: string | null = null;
      let charCount: number | undefined;
      let truncated: boolean | undefined;
      let truncationSummary: string | undefined;
      let embeddedImages: StoredEmbeddedImageMeta[] | undefined;

      if (readResult.kind === 'pdf') {
        try {
          const pdfResult = await this.extractDocumentContent(diskPath, {
            fsImpl: this.fsImpl,
            maxFileBytes: this.maxFileBytes,
            maxChars: MAX_EXTRACTED_PDF_TEXT_CHARS,
            extractPdfPages: this.getPdfPagesExtractor()
          });
          charCount = pdfResult.charCount;
          truncated = pdfResult.truncated;
          truncationSummary = pdfResult.truncationSummary;
          if (pdfResult.text) {
            extractedTextPath = `${folder}/${id}.txt`;
            this.fsImpl.writeFileSync(path.join(this.baseDir, extractedTextPath), pdfResult.text, 'utf8');
          }
        } catch (error) {
          this.logger.warn?.(`PDF text extraction failed for "${uniqueName}":`, error);
        }
      } else if (readResult.kind === 'document') {
        try {
          const docResult = await this.extractDocumentContent(diskPath, {
            fsImpl: this.fsImpl,
            maxFileBytes: this.maxDocumentFileBytes,
            maxChars: this.maxDocumentChars
          });
          charCount = docResult.charCount;
          truncated = docResult.truncated;
          truncationSummary = docResult.truncationSummary;
          extractedTextPath = `${folder}/${id}.txt`;
          this.fsImpl.writeFileSync(path.join(this.baseDir, extractedTextPath), docResult.text, 'utf8');

          if (Array.isArray(docResult.embeddedImages) && docResult.embeddedImages.length > 0) {
            const storedImages: StoredEmbeddedImageMeta[] = [];
            for (let i = 0; i < docResult.embeddedImages.length; i += 1) {
              const img = docResult.embeddedImages[i];
              const imgExt = EXT_BY_MIME[img.mimeType] || path.extname(img.name).toLowerCase() || '.png';
              const imgRelPath = `${folder}/${id}-img-${i + 1}${imgExt}`;
              this.fsImpl.writeFileSync(path.join(this.baseDir, imgRelPath), img.buffer);
              storedImages.push({
                name: img.name,
                mimeType: img.mimeType,
                relativePath: imgRelPath,
                sizeBytes: img.buffer.length
              });
            }
            embeddedImages = storedImages;
          }
        } catch (error) {
          this.logger.warn?.(`Document extraction failed for "${uniqueName}":`, error);
          this.fsImpl.rmSync(diskPath, { force: true });
          continue;
        }
      }

      persisted.push({
        id,
        kind: readResult.kind,
        name: uniqueName,
        mimeType: readResult.mimeType,
        sizeBytes: readResult.buffer.length,
        relativePath,
        ...(extractedTextPath ? { extractedTextPath } : {}),
        ...(readResult.source ? { source: readResult.source } : {}),
        ...(charCount !== undefined ? { charCount } : {}),
        ...(truncated !== undefined ? { truncated } : {}),
        ...(truncationSummary ? { truncationSummary } : {}),
        ...(embeddedImages && embeddedImages.length > 0 ? { embeddedImages } : {})
      });
    }

    return persisted;
  }

  /**
   * Read raw bytes and normalized type metadata from a pending attachment input.
   * @param {Record<string, unknown>} record - Raw attachment input object.
   * @returns {Promise<{ kind: AttachmentKind; rawName: string; mimeType: string; buffer: Buffer; source?: AttachmentSource } | null>}
   */
  private async readPendingInputBytes(record: Record<string, unknown>): Promise<{
    kind: AttachmentKind;
    rawName: string;
    mimeType: string;
    buffer: Buffer;
    source?: AttachmentSource;
  } | null> {
    const rawSource = record.source === 'screenshot' ? 'screenshot' : (record.source === 'file' ? 'file' : undefined);
    const localPath = typeof record.path === 'string' ? record.path.trim() : '';

    if (localPath) {
      try {
        if (!this.fsImpl.existsSync(localPath)) {
          return null;
        }
        const stat = this.fsImpl.statSync(localPath);
        const expectedType = String(record.kind || record.type || '').trim().toLowerCase();
        const hintedMime = String(record.mimeType || '').trim().toLowerCase();
        const rawName = sanitizeAttachmentFilename(record.name, path.basename(localPath) || 'attachment');

        if (stat.isDirectory()) {
          if (path.extname(localPath).toLowerCase() !== '.key') {
            return null;
          }
          const zipped = await zipKeynoteDirectory(localPath, this.fsImpl);
          return {
            kind: 'document',
            rawName,
            mimeType: 'application/vnd.apple.keynote',
            buffer: zipped,
            source: rawSource ?? 'file'
          };
        }

        if (!stat.isFile() || stat.size <= 0) {
          return null;
        }

        const imageMime = expectedType === 'image'
          ? (resolveAttachmentMimeType(localPath, 'image', hintedMime) ?? 'image/png')
          : detectImageMimeType(localPath, hintedMime);
        if (imageMime && expectedType !== 'pdf' && expectedType !== 'document') {
          if (stat.size > this.maxFileBytes) {
            return null;
          }
          return {
            kind: 'image',
            rawName,
            mimeType: imageMime,
            buffer: this.fsImpl.readFileSync(localPath),
            source: rawSource ?? 'file'
          };
        }

        const classification = classifyDocumentPath(localPath, hintedMime);
        if (classification.supported && classification.format === 'pdf') {
          if (stat.size > this.maxFileBytes) {
            return null;
          }
          return {
            kind: 'pdf',
            rawName,
            mimeType: 'application/pdf',
            buffer: this.fsImpl.readFileSync(localPath),
            source: rawSource ?? 'file'
          };
        }

        if (classification.supported && stat.size <= this.maxDocumentFileBytes) {
          return {
            kind: 'document',
            rawName,
            mimeType: classification.mimeType,
            buffer: this.fsImpl.readFileSync(localPath),
            source: rawSource ?? 'file'
          };
        }

        return null;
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
    if (isPdf) {
      return {
        kind: 'pdf',
        rawName: rawName || 'document.pdf',
        mimeType: 'application/pdf',
        buffer: decoded.buffer,
        source: rawSource
      };
    }
    if (isImage && rawKind !== 'document') {
      return {
        kind: 'image',
        rawName: rawName || (rawSource === 'screenshot' ? 'screenshot.png' : 'image.png'),
        mimeType: decoded.mimeType.startsWith('image/') ? decoded.mimeType : 'image/png',
        buffer: decoded.buffer,
        source: rawSource
      };
    }

    const fallbackDocName = rawName || 'document.txt';
    const docClass = classifyDocumentPath(fallbackDocName, decoded.mimeType);
    if (!docClass.supported) {
      return null;
    }

    return {
      kind: 'document',
      rawName: fallbackDocName,
      mimeType: docClass.mimeType,
      buffer: decoded.buffer,
      source: rawSource
    };
  }

  /**
   * Persist a GIF or video attachment without duplicating arbitrarily large video files on disk.
   * Extracts lightweight thumbnails and overview keyframes for multi-turn use.
   * @param {object} params - Persistence parameters.
   * @returns {Promise<StoredAttachmentMeta | null>}
   */
  private async persistMediaAttachment(params: {
    folder: string;
    localPath: string;
    rawName: string;
    kind: 'gif' | 'video';
    mimeType: string;
    source: AttachmentSource;
    usedNames: Set<string>;
  }): Promise<StoredAttachmentMeta | null> {
    try {
      const stat = this.fsImpl.statSync(params.localPath);
      if (!stat.isFile() || stat.size <= 0) {
        return null;
      }

      const uniqueName = disambiguateAttachmentName(params.rawName, params.usedNames);
      const id = crypto.randomUUID();
      const ext = resolveStoredExtension(params.rawName, params.kind, params.mimeType);

      if (params.kind === 'gif') {
        const gifMeta = this.mediaInspector.inspectGifFile(params.localPath, this.fsImpl);
        const relativePath = `${params.folder}/${id}${ext}`;
        const diskPath = path.join(this.baseDir, relativePath);
        this.fsImpl.copyFileSync(params.localPath, diskPath);

        let thumbnailPath: string | undefined;
        let keyframes: StoredMediaFrameMeta[] | undefined;

        if (gifMeta.isAnimated) {
          try {
            const extracted = await this.mediaInspector.extractGifFrames(
              diskPath,
              DEFAULT_OVERVIEW_FRAME_COUNT,
              {
                maxDimension: DEFAULT_FRAME_MAX_DIMENSION,
                durationSec: gifMeta.durationSec,
                deps: { fsImpl: this.fsImpl }
              }
            );
            keyframes = this.writeExtractedKeyframes(params.folder, id, extracted);
            thumbnailPath = keyframes[0]?.relativePath;
          } catch (error) {
            this.logger.warn?.(`GIF keyframe extraction failed for "${uniqueName}":`, error);
          }
        }

        return {
          id,
          kind: 'gif',
          name: uniqueName,
          mimeType: 'image/gif',
          sizeBytes: stat.size,
          relativePath,
          source: params.source,
          width: gifMeta.width,
          height: gifMeta.height,
          frameCount: gifMeta.frameCount,
          durationSec: gifMeta.durationSec,
          isAnimated: gifMeta.isAnimated,
          ...(thumbnailPath ? { thumbnailPath } : {}),
          ...(keyframes && keyframes.length > 0 ? { keyframes } : {})
        };
      }

      const videoMeta = await this.mediaInspector.probeVideoFile(params.localPath, { fsImpl: this.fsImpl });
      const copyOriginal = stat.size <= DEFAULT_STORED_VIDEO_COPY_MAX_BYTES;
      let relativePath: string;
      let sourcePath: string | undefined;
      let workingVideoPath: string;

      if (copyOriginal) {
        relativePath = `${params.folder}/${id}${ext}`;
        workingVideoPath = path.join(this.baseDir, relativePath);
        this.fsImpl.copyFileSync(params.localPath, workingVideoPath);
      } else {
        relativePath = `${params.folder}/${id}.video.json`;
        sourcePath = params.localPath;
        workingVideoPath = params.localPath;
        this.fsImpl.writeFileSync(
          path.join(this.baseDir, relativePath),
          JSON.stringify({
            name: uniqueName,
            mimeType: params.mimeType,
            sizeBytes: stat.size,
            durationSec: videoMeta.durationSec,
            width: videoMeta.width,
            height: videoMeta.height,
            hasAudio: videoMeta.hasAudio
          }),
          'utf8'
        );
      }

      let thumbnailPath: string | undefined;
      let keyframes: StoredMediaFrameMeta[] | undefined;
      try {
        const timestamps = computeEvenTimestamps(videoMeta.durationSec, DEFAULT_OVERVIEW_FRAME_COUNT);
        const extracted = await this.mediaInspector.extractVideoFrames(workingVideoPath, timestamps, {
          maxDimension: DEFAULT_FRAME_MAX_DIMENSION,
          durationSec: videoMeta.durationSec,
          deps: { fsImpl: this.fsImpl }
        });
        keyframes = this.writeExtractedKeyframes(params.folder, id, extracted);
        thumbnailPath = keyframes[0]?.relativePath;
      } catch (error) {
        this.logger.warn?.(`Video keyframe extraction failed for "${uniqueName}":`, error);
      }

      return {
        id,
        kind: 'video',
        name: uniqueName,
        mimeType: params.mimeType,
        sizeBytes: stat.size,
        relativePath,
        ...(sourcePath ? { sourcePath } : {}),
        source: params.source,
        durationSec: videoMeta.durationSec,
        width: videoMeta.width,
        height: videoMeta.height,
        hasAudio: videoMeta.hasAudio,
        ...(videoMeta.videoCodec ? { videoCodec: videoMeta.videoCodec } : {}),
        ...(videoMeta.audioCodec ? { audioCodec: videoMeta.audioCodec } : {}),
        ...(thumbnailPath ? { thumbnailPath } : {}),
        ...(keyframes && keyframes.length > 0 ? { keyframes } : {})
      };
    } catch (error) {
      this.logger.warn?.(`Media persistence failed for "${params.rawName}":`, error);
      return null;
    }
  }

  /**
   * Persist extracted JPEG keyframes into the conversation attachment directory.
   * @param {string} folder - Sanitized conversation folder name.
   * @param {string} attachmentId - Owning attachment identifier.
   * @param {ExtractedFrame[]} frames - Extracted JPEG frames.
   * @returns {StoredMediaFrameMeta[]}
   */
  private writeExtractedKeyframes(
    folder: string,
    attachmentId: string,
    frames: ExtractedFrame[]
  ): StoredMediaFrameMeta[] {
    const stored: StoredMediaFrameMeta[] = [];
    for (let i = 0; i < frames.length; i += 1) {
      const frame = frames[i];
      const frameRelPath = `${folder}/${attachmentId}-frame-${i + 1}.jpg`;
      this.fsImpl.writeFileSync(path.join(this.baseDir, frameRelPath), frame.buffer);
      stored.push({
        timestampSec: frame.timestampSec,
        relativePath: frameRelPath,
        width: frame.width,
        height: frame.height,
        sizeBytes: frame.buffer.length
      });
    }
    return stored;
  }

  /**
   * Resolve the local readable video path for a stored video attachment.
   * @param {StoredAttachmentMeta} meta - Stored video metadata.
   * @returns {string | null}
   */
  private resolveVideoFilePath(meta: StoredAttachmentMeta): string | null {
    if (meta.sourcePath && this.fsImpl.existsSync(meta.sourcePath)) {
      return meta.sourcePath;
    }
    const stored = this.resolveSafePath(meta.relativePath);
    if (stored && !stored.endsWith('.video.json') && this.fsImpl.existsSync(stored)) {
      return stored;
    }
    return null;
  }

  /**
   * Hydrate conversation messages with per-turn attachments, media routing, and provider capabilities.
   * @param {ConversationMessageWithAttachments[]} messages - Ordered conversation messages.
   * @param {HydrateMessagesOptions} options - Provider capabilities and binary attachment budget.
   * @returns {Promise<HydratedProviderMessage[]>}
   */
  async hydrateMessagesForProvider(
    messages: ConversationMessageWithAttachments[],
    options: HydrateMessagesOptions
  ): Promise<HydratedProviderMessage[]> {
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
        if (att.kind === 'image' || att.kind === 'gif' || att.kind === 'video' || (att.kind === 'pdf' && options.supportsNativePdf)) {
          binaryIdsInOrder.push(att.id);
        }
        if (att.kind === 'document' && Array.isArray(att.embeddedImages)) {
          for (let idx = 0; idx < att.embeddedImages.length; idx += 1) {
            binaryIdsInOrder.push(`${att.id}:img:${idx}`);
          }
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
        const attachmentParts = await this.buildAttachmentParts(meta, options, activeBinaryIds);
        parts.push(...attachmentParts);
      }

      if (parts.length > 0) {
        hydrated.push({ role: 'user', content: parts });
      }
    }

    return hydrated;
  }

  /**
   * Build read-only partial-read, search, and on-demand video inspection tools for attachments in this conversation.
   * Returns null when no truncated documents/PDFs or video attachments are present.
   * @param {ConversationMessageWithAttachments[]} messages - Ordered conversation messages.
   * @param {{ supportsNativePdf: boolean; supportsNativeVideo?: boolean }} _options - Provider capabilities.
   * @returns {Record<string, unknown> | null}
   */
  createToolsForMessages(
    messages: ConversationMessageWithAttachments[],
    _options: { supportsNativePdf: boolean; supportsNativeVideo?: boolean }
  ): Record<string, unknown> | null {
    const allowedAttachments = new Map<string, StoredAttachmentMeta>();
    const videoAttachments = new Map<string, StoredAttachmentMeta>();
    const transcriptAttachments = new Map<string, StoredAttachmentMeta>();

    for (const msg of messages) {
      if (msg.role !== 'user' || !Array.isArray(msg.attachments)) {
        continue;
      }
      for (const att of msg.attachments) {
        if ((att.kind === 'document' || att.kind === 'pdf') && att.truncated) {
          allowedAttachments.set(att.id, att);
        }
        if (att.kind === 'video') {
          videoAttachments.set(att.id, att);
          const cachedTranscript = this.transcriptCache.get(att.id);
          if (att.transcriptPath || cachedTranscript?.transcriptPath) {
            transcriptAttachments.set(att.id, att);
          }
        }
      }
    }

    if (allowedAttachments.size === 0 && videoAttachments.size === 0) {
      return null;
    }

    const tools: Record<string, unknown> = {};

    if (allowedAttachments.size > 0) {
      tools.read_attachment = tool({
        description: 'Read a specific section of a truncated attached document or PDF in this conversation. Supports line ranges (text/code/csv/tsv/docx), sheet + row ranges (xlsx), slide ranges (pptx/key), and page ranges (pdf).',
        inputSchema: z.object({
          attachmentId: z.string().min(1).describe('The attachmentId from the truncated file notice.'),
          startLine: z.number().int().min(1).optional().describe('1-indexed start line for text/code/csv/tsv/docx files.'),
          endLine: z.number().int().min(1).optional().describe('1-indexed inclusive end line for text/code/csv/tsv/docx files.'),
          sheetName: z.string().min(1).optional().describe('Worksheet name for .xlsx spreadsheets.'),
          startRow: z.number().int().min(1).optional().describe('1-indexed start row for .xlsx spreadsheets.'),
          maxRows: z.number().int().min(1).max(500).optional().describe('Maximum rows to return for .xlsx spreadsheets.'),
          startSlide: z.number().int().min(1).optional().describe('1-indexed start slide for .pptx or .key presentations.'),
          endSlide: z.number().int().min(1).optional().describe('1-indexed inclusive end slide for .pptx or .key presentations.'),
          startPage: z.number().int().min(1).optional().describe('1-indexed start page for .pdf files.'),
          endPage: z.number().int().min(1).optional().describe('1-indexed inclusive end page for .pdf files.')
        }),
        execute: async (args) => {
          const meta = allowedAttachments.get(args.attachmentId);
          if (!meta) {
            return {
              ok: false,
              error: 'Attachment not found in this conversation.'
            };
          }
          const resolvedPath = this.resolveSafePath(meta.relativePath);
          if (!resolvedPath || !this.fsImpl.existsSync(resolvedPath)) {
            return {
              ok: false,
              error: `Attachment "${meta.name}" is not available on this device.`
            };
          }
          try {
            this.logger.info?.(`[AttachmentManager] read_attachment "${meta.name}"`, {
              attachmentId: meta.id,
              startLine: args.startLine,
              endLine: args.endLine,
              sheetName: args.sheetName,
              startRow: args.startRow,
              maxRows: args.maxRows,
              startSlide: args.startSlide,
              endSlide: args.endSlide,
              startPage: args.startPage,
              endPage: args.endPage
            });
            const result = await this.extractDocumentContent(resolvedPath, {
              fsImpl: this.fsImpl,
              maxFileBytes: meta.kind === 'pdf' ? this.maxFileBytes : this.maxDocumentFileBytes,
              maxChars: TOOL_SLICE_MAX_CHARS,
              startLine: args.startLine,
              endLine: args.endLine,
              sheetName: args.sheetName,
              startRow: args.startRow,
              maxRows: args.maxRows,
              startSlide: args.startSlide,
              endSlide: args.endSlide,
              startPage: args.startPage,
              endPage: args.endPage,
              extractEmbeddedImages: false,
              extractPdfPages: this.getPdfPagesExtractor()
            });
            this.logger.info?.(`[AttachmentManager] read_attachment "${meta.name}" done (${result.charCount} chars, truncated=${result.truncated})`);
            return {
              ok: true,
              attachmentId: meta.id,
              name: meta.name,
              format: result.format,
              content: result.text,
              charCount: result.charCount,
              truncated: result.truncated,
              ...(result.truncationSummary ? { truncationSummary: result.truncationSummary } : {}),
              ...(result.structure ? { structure: result.structure } : {})
            };
          } catch (error) {
            this.logger.warn?.(`[AttachmentManager] read_attachment "${meta.name}" failed:`, error);
            return {
              ok: false,
              attachmentId: meta.id,
              name: meta.name,
              error: error instanceof Error ? error.message : 'Failed to read attachment.'
            };
          }
        }
      });

      tools.search_attachment = tool({
        description: 'Search case-insensitively inside a truncated attached document or PDF in this conversation and return matching snippets with line, sheet/row, slide, or page locations.',
        inputSchema: z.object({
          attachmentId: z.string().min(1).describe('The attachmentId from the truncated file notice.'),
          query: z.string().min(1).max(200).describe('Text to search for inside the file.'),
          sheetName: z.string().min(1).optional().describe('Optional worksheet name filter for .xlsx files.'),
          maxMatches: z.number().int().min(1).max(25).optional().describe('Maximum number of matches to return (1-25).')
        }),
        execute: async (args) => {
          const meta = allowedAttachments.get(args.attachmentId);
          if (!meta) {
            return {
              ok: false,
              error: 'Attachment not found in this conversation.'
            };
          }
          const resolvedPath = this.resolveSafePath(meta.relativePath);
          if (!resolvedPath || !this.fsImpl.existsSync(resolvedPath)) {
            return {
              ok: false,
              error: `Attachment "${meta.name}" is not available on this device.`
            };
          }
          try {
            this.logger.info?.(`[AttachmentManager] search_attachment "${meta.name}" query="${args.query}"`);
            const result = await this.searchDocumentContent(resolvedPath, args.query, {
              fsImpl: this.fsImpl,
              sheetName: args.sheetName,
              maxMatches: args.maxMatches,
              extractPdfPages: this.getPdfPagesExtractor()
            });
            this.logger.info?.(`[AttachmentManager] search_attachment "${meta.name}" found ${result.totalMatches} match(es)`);
            return {
              ok: true,
              attachmentId: meta.id,
              name: meta.name,
              ...result
            };
          } catch (error) {
            this.logger.warn?.(`[AttachmentManager] search_attachment "${meta.name}" failed:`, error);
            return {
              ok: false,
              attachmentId: meta.id,
              name: meta.name,
              error: error instanceof Error ? error.message : 'Failed to search attachment.'
            };
          }
        }
      });
    }

    if (videoAttachments.size > 0) {
      tools.inspect_video_frames = tool({
        description: 'Extract and inspect specific video frames on demand from an attached video of any length. Provide explicit timestampsSec OR a startSec/endSec range with count (1-6).',
        inputSchema: z.object({
          attachmentId: z.string().min(1).describe('The attachmentId from the attached video notice.'),
          timestampsSec: z.array(z.number().min(0)).max(MAX_INSPECT_VIDEO_FRAMES).optional().describe('Explicit timestamps in seconds to capture.'),
          startSec: z.number().min(0).optional().describe('Start of time range in seconds.'),
          endSec: z.number().min(0).optional().describe('End of time range in seconds.'),
          count: z.number().int().min(1).max(MAX_INSPECT_VIDEO_FRAMES).optional().describe('Number of evenly spaced frames to extract inside [startSec, endSec].')
        }),
        execute: async (args) => {
          const meta = videoAttachments.get(args.attachmentId);
          if (!meta) {
            return { ok: false, error: 'Video attachment not found in this conversation.', frames: [] as Array<{ timestampSec: number; base64: string; width: number; height: number }> };
          }
          const videoPath = this.resolveVideoFilePath(meta);
          if (!videoPath) {
            return { ok: false, error: `Video "${meta.name}" is not available on this device.`, frames: [] as Array<{ timestampSec: number; base64: string; width: number; height: number }> };
          }
          const durationSec = meta.durationSec ?? 0;
          let targetTimestamps: number[] = [];
          if (Array.isArray(args.timestampsSec) && args.timestampsSec.length > 0) {
            targetTimestamps = args.timestampsSec.slice(0, MAX_INSPECT_VIDEO_FRAMES);
          } else {
            const rangeStart = Math.max(0, args.startSec ?? 0);
            const rangeEnd = Math.min(durationSec > 0 ? durationSec : rangeStart + 10, args.endSec ?? (durationSec > 0 ? durationSec : rangeStart + 10));
            const frameCount = Math.min(MAX_INSPECT_VIDEO_FRAMES, Math.max(1, args.count ?? 3));
            const span = Math.max(0, rangeEnd - rangeStart);
            targetTimestamps = frameCount === 1
              ? [Number((rangeStart + span / 2).toFixed(2))]
              : Array.from({ length: frameCount }, (_, idx) => Number((rangeStart + (span * idx) / (frameCount - 1)).toFixed(2)));
          }

          try {
            const extracted = await this.mediaInspector.extractVideoFrames(videoPath, targetTimestamps, {
              maxDimension: INSPECT_FRAME_MAX_DIMENSION,
              durationSec: durationSec > 0 ? durationSec : undefined,
              deps: { fsImpl: this.fsImpl }
            });
            return {
              ok: true,
              name: meta.name,
              frames: extracted.map((frame) => ({
                timestampSec: frame.timestampSec,
                width: frame.width,
                height: frame.height,
                base64: frame.buffer.toString('base64')
              }))
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Failed to extract video frames.',
              frames: [] as Array<{ timestampSec: number; base64: string; width: number; height: number }>
            };
          }
        },
        toModelOutput: ({ output }) => {
          if (!output.ok || output.frames.length === 0) {
            return {
              type: 'text',
              value: output.error || 'No video frames could be extracted.'
            };
          }
          const content: Array<
            | { type: 'text'; text: string }
            | { type: 'image-data'; data: string; mediaType: string }
          > = [
            {
              type: 'text',
              text: `Extracted ${output.frames.length} frame(s) from "${output.name ?? 'video'}".`
            }
          ];
          for (const frame of output.frames) {
            content.push({
              type: 'text',
              text: `Frame at ${formatMediaDuration(frame.timestampSec)} (${frame.timestampSec.toFixed(2)}s)`
            });
            content.push({
              type: 'image-data',
              data: frame.base64,
              mediaType: 'image/jpeg'
            });
          }
          return {
            type: 'content',
            value: content
          };
        }
      });

      tools.read_video_transcript = tool({
        description: 'Read a line or time-range slice from the cached transcript of an attached video.',
        inputSchema: z.object({
          attachmentId: z.string().min(1).describe('The attachmentId from the attached video notice.'),
          startLine: z.number().int().min(1).optional().describe('1-indexed start line in the transcript.'),
          endLine: z.number().int().min(1).optional().describe('1-indexed inclusive end line in the transcript.')
        }),
        execute: async (args) => {
          const meta = videoAttachments.get(args.attachmentId);
          const cachedPath = this.transcriptCache.get(args.attachmentId)?.transcriptPath ?? meta?.transcriptPath;
          if (!meta || !cachedPath) {
            return { ok: false, error: 'No transcript is available for this video.' };
          }
          const text = this.readExtractedText(cachedPath);
          if (!text) {
            return { ok: false, error: 'Transcript file could not be read.' };
          }
          const lines = text.split(/\r?\n/);
          const start = Math.max(1, args.startLine ?? 1);
          const end = Math.min(lines.length, args.endLine ?? Math.min(lines.length, start + 199));
          const slice = lines.slice(start - 1, end).join('\n');
          return {
            ok: true,
            attachmentId: meta.id,
            name: meta.name,
            totalLines: lines.length,
            startLine: start,
            endLine: end,
            content: slice.slice(0, TOOL_SLICE_MAX_CHARS)
          };
        }
      });

      tools.search_video_transcript = tool({
        description: 'Search case-insensitively inside the cached timestamped transcript of an attached video.',
        inputSchema: z.object({
          attachmentId: z.string().min(1).describe('The attachmentId from the attached video notice.'),
          query: z.string().min(1).max(200).describe('Text to search for inside the transcript.'),
          maxMatches: z.number().int().min(1).max(25).optional().describe('Maximum matches to return (1-25).')
        }),
        execute: async (args) => {
          const meta = videoAttachments.get(args.attachmentId);
          const cachedPath = this.transcriptCache.get(args.attachmentId)?.transcriptPath ?? meta?.transcriptPath;
          if (!meta || !cachedPath) {
            return { ok: false, error: 'No transcript is available for this video.' };
          }
          const text = this.readExtractedText(cachedPath);
          if (!text) {
            return { ok: false, error: 'Transcript file could not be read.' };
          }
          const needle = args.query.toLowerCase();
          const limit = Math.min(25, Math.max(1, args.maxMatches ?? 10));
          const matches: Array<{ line: number; text: string }> = [];
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i].toLowerCase().includes(needle)) {
              matches.push({ line: i + 1, text: lines[i] });
              if (matches.length >= limit) {
                break;
              }
            }
          }
          return {
            ok: true,
            attachmentId: meta.id,
            name: meta.name,
            totalMatches: matches.length,
            matches
          };
        }
      });
    }

    return tools;
  }

  /**
   * Build provider-agnostic AI SDK parts for a single stored attachment, including media routing.
   * @param {StoredAttachmentMeta} meta - Stored attachment metadata.
   * @param {HydrateMessagesOptions} options - Target provider capability options.
   * @param {Set<string>} activeBinaryIds - Attachment and embedded image keys permitted within the inline binary cap.
   * @returns {Promise<Array<Record<string, unknown>>>}
   */
  private async buildAttachmentParts(
    meta: StoredAttachmentMeta,
    options: HydrateMessagesOptions,
    activeBinaryIds: Set<string>
  ): Promise<Array<Record<string, unknown>>> {
    const supportsNativePdf = options.supportsNativePdf;
    const withinBinaryBudget = activeBinaryIds.has(meta.id);

    if (meta.kind === 'gif') {
      return this.buildGifParts(meta, withinBinaryBudget);
    }

    if (meta.kind === 'video') {
      return this.buildVideoParts(meta, options, withinBinaryBudget);
    }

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
      const toolHint = meta.truncated ? `\n\n${buildTruncationToolHint(meta)}` : '';
      if (supportsNativePdf) {
        if (!withinBinaryBudget) {
          if (extractedText) {
            return [{
              type: 'text',
              text: `[Attached PDF (extracted text): ${meta.name}]\n\n${extractedText}${toolHint}`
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
          text: `[Attached PDF: ${meta.name}]\n\n${extractedText}${toolHint}`
        }];
      }
      return [{
        type: 'text',
        text: `[Attached PDF: ${meta.name} — no selectable text could be extracted; this model does not support binary PDF input]`
      }];
    }

    const parts: Array<Record<string, unknown>> = [];
    const extractedText = this.readExtractedText(meta.extractedTextPath);
    const toolHint = meta.truncated ? `\n\n${buildTruncationToolHint(meta)}` : '';
    if (extractedText) {
      parts.push({
        type: 'text',
        text: `[Attached file: ${meta.name}]\n\n${extractedText}${toolHint}`
      });
    } else {
      parts.push({
        type: 'text',
        text: `[Attached file: ${meta.name} — no readable text could be extracted]`
      });
    }

    if (Array.isArray(meta.embeddedImages) && meta.embeddedImages.length > 0) {
      for (let idx = 0; idx < meta.embeddedImages.length; idx += 1) {
        const img = meta.embeddedImages[idx];
        const key = `${meta.id}:img:${idx}`;
        if (!activeBinaryIds.has(key)) {
          parts.push({
            type: 'text',
            text: `[Previously attached embedded image from ${meta.name}: ${img.name} — omitted to save context]`
          });
          continue;
        }
        const imgPath = this.resolveSafePath(img.relativePath);
        if (!imgPath || !this.fsImpl.existsSync(imgPath)) {
          continue;
        }
        const imgBuffer = this.fsImpl.readFileSync(imgPath);
        const dataUrl = `data:${img.mimeType};base64,${imgBuffer.toString('base64')}`;
        parts.push({ type: 'text', text: `[Embedded image from ${meta.name}: ${img.name}]` });
        parts.push({ type: 'image', image: dataUrl });
      }
    }

    return parts;
  }

  /**
   * Build provider-agnostic content parts for a static or animated GIF attachment.
   * @param {StoredAttachmentMeta} meta - Stored GIF metadata.
   * @param {boolean} withinBinaryBudget - Whether binary image parts are permitted within budget.
   * @returns {Array<Record<string, unknown>>}
   */
  private buildGifParts(
    meta: StoredAttachmentMeta,
    withinBinaryBudget: boolean
  ): Array<Record<string, unknown>> {
    if (!withinBinaryBudget) {
      return [{
        type: 'text',
        text: `[Previously attached GIF: ${meta.name} — omitted to save context]`
      }];
    }

    if (meta.isAnimated && Array.isArray(meta.keyframes) && meta.keyframes.length > 0) {
      const parts: Array<Record<string, unknown>> = [{
        type: 'text',
        text: `[Attached animated GIF: ${meta.name} (${meta.frameCount ?? meta.keyframes.length} frames, ${formatMediaDuration(meta.durationSec ?? 0)}) — showing ${meta.keyframes.length} keyframe(s)]`
      }];
      for (let i = 0; i < meta.keyframes.length; i += 1) {
        const frame = meta.keyframes[i];
        const framePath = this.resolveSafePath(frame.relativePath);
        if (!framePath || !this.fsImpl.existsSync(framePath)) {
          continue;
        }
        const buffer = this.fsImpl.readFileSync(framePath);
        parts.push({
          type: 'text',
          text: `[GIF frame ${i + 1}/${meta.keyframes.length} at ${formatMediaDuration(frame.timestampSec)}]`
        });
        parts.push({
          type: 'image',
          image: `data:image/jpeg;base64,${buffer.toString('base64')}`
        });
      }
      if (parts.length > 1) {
        return parts;
      }
    }

    const filePath = this.resolveSafePath(meta.relativePath);
    if (!filePath || !this.fsImpl.existsSync(filePath)) {
      return [{
        type: 'text',
        text: `[Previously attached GIF: ${meta.name} — file not available on this device]`
      }];
    }
    const buffer = this.fsImpl.readFileSync(filePath);
    return [
      { type: 'text', text: `[Attached GIF: ${meta.name}]` },
      { type: 'image', image: `data:image/gif;base64,${buffer.toString('base64')}` }
    ];
  }

  /**
   * Build provider-agnostic content parts for a video attachment using native pass-through,
   * Gemini Files API resumable upload, or overview keyframes + transcript + on-demand tools.
   * @param {StoredAttachmentMeta} meta - Stored video metadata.
   * @param {HydrateMessagesOptions} options - Provider routing capabilities.
   * @param {boolean} withinBinaryBudget - Whether binary parts are permitted within budget.
   * @returns {Promise<Array<Record<string, unknown>>>}
   */
  private async buildVideoParts(
    meta: StoredAttachmentMeta,
    options: HydrateMessagesOptions,
    withinBinaryBudget: boolean
  ): Promise<Array<Record<string, unknown>>> {
    const durationLabel = formatMediaDuration(meta.durationSec ?? 0);
    const dimLabel = meta.width && meta.height ? `${meta.width}x${meta.height}` : 'unknown resolution';
    const videoFilePath = this.resolveVideoFilePath(meta);

    if (!withinBinaryBudget) {
      return [{
        type: 'text',
        text: `[Previously attached video: ${meta.name} (${durationLabel}, ${dimLabel}, attachmentId: "${meta.id}") — omitted to save context. Use inspect_video_frames if needed.]`
      }];
    }

    const deliveryMode = resolveVideoDeliveryMode({
      providerId: options.providerId ?? '',
      modelId: options.modelId ?? '',
      sizeBytes: meta.sizeBytes,
      openRouterVideoModels: this.getOpenRouterVideoModels?.()
    });

    if (deliveryMode === 'native-inline' && videoFilePath) {
      const buffer = this.fsImpl.readFileSync(videoFilePath);
      const dataUrl = `data:${meta.mimeType};base64,${buffer.toString('base64')}`;
      return [
        { type: 'text', text: `[Attached video: ${meta.name} (${durationLabel}, ${dimLabel})]` },
        {
          type: 'file',
          data: dataUrl,
          mimeType: meta.mimeType,
          mediaType: meta.mimeType,
          filename: meta.name
        }
      ];
    }

    if (deliveryMode === 'native-gemini-files' && videoFilePath && options.credential) {
      try {
        const cached = this.geminiUploadCache.get(meta.id);
        let uri = cached && cached.expiresAt > Date.now()
          ? cached.uri
          : (meta.geminiFileUri && (meta.geminiFileExpiresAt ?? 0) > Date.now() ? meta.geminiFileUri : '');
        if (!uri) {
          options.onStatus?.('Uploading video to Gemini...');
          const uploaded = await this.uploadGeminiFile({
            apiKey: options.credential,
            filePath: videoFilePath,
            mimeType: meta.mimeType,
            displayName: meta.name,
            fsImpl: this.fsImpl
          });
          this.geminiUploadCache.set(meta.id, uploaded);
          uri = uploaded.uri;
        }
        return [
          { type: 'text', text: `[Attached video: ${meta.name} (${durationLabel}, ${dimLabel})]` },
          {
            type: 'file',
            data: new URL(uri),
            mimeType: meta.mimeType,
            mediaType: meta.mimeType,
            filename: meta.name
          }
        ];
      } catch (error) {
        this.logger.warn?.(`Gemini Files API upload failed for "${meta.name}", falling back to keyframes:`, error);
      }
    }

    const parts: Array<Record<string, unknown>> = [];
    const frameList = Array.isArray(meta.keyframes) ? meta.keyframes : [];
    parts.push({
      type: 'text',
      text: `[Attached video: ${meta.name} (attachmentId: "${meta.id}", ${durationLabel}, ${dimLabel}${meta.videoCodec ? `, ${meta.videoCodec}` : ''}) — showing ${frameList.length} overview keyframe(s). Call inspect_video_frames with attachmentId="${meta.id}" to examine any specific timestamp or range in higher detail.]`
    });

    for (let i = 0; i < frameList.length; i += 1) {
      const frame = frameList[i];
      const framePath = this.resolveSafePath(frame.relativePath);
      if (!framePath || !this.fsImpl.existsSync(framePath)) {
        continue;
      }
      const buffer = this.fsImpl.readFileSync(framePath);
      parts.push({
        type: 'text',
        text: `[Video "${meta.name}" — frame ${i + 1}/${frameList.length} at ${formatMediaDuration(frame.timestampSec)}]`
      });
      parts.push({
        type: 'image',
        image: `data:image/jpeg;base64,${buffer.toString('base64')}`
      });
    }

    let transcriptPath = meta.transcriptPath ?? this.transcriptCache.get(meta.id)?.transcriptPath;
    let transcriptProvider = meta.transcriptProvider ?? this.transcriptCache.get(meta.id)?.transcriptProvider;

    if (
      meta.hasAudio
      && !transcriptPath
      && videoFilePath
      && this.audioTranscriptionService
      && this.audioTranscriptionService.getCapability(options.modelId).available
    ) {
      try {
        options.onStatus?.('Transcribing video audio...');
        const transcript = await this.audioTranscriptionService.transcribeVideoFile(
          videoFilePath,
          meta.durationSec ?? 0,
          { preferredModelId: options.modelId }
        );
        const textToSave = transcript.formattedTranscript || transcript.text;
        if (textToSave.trim()) {
          const folder = path.posix.dirname(meta.relativePath.replace(/\\/g, '/'));
          const nextTranscriptPath = `${folder}/${meta.id}-transcript.txt`;
          const fullTranscriptPath = path.join(this.baseDir, nextTranscriptPath);
          this.fsImpl.mkdirSync(path.dirname(fullTranscriptPath), { recursive: true });
          this.fsImpl.writeFileSync(fullTranscriptPath, textToSave, 'utf8');
          transcriptPath = nextTranscriptPath;
          transcriptProvider = transcript.providerLabel;
          this.transcriptCache.set(meta.id, {
            transcriptPath: nextTranscriptPath,
            transcriptCharCount: textToSave.length,
            transcriptTruncated: textToSave.length > MAX_INLINE_TRANSCRIPT_CHARS,
            transcriptProvider: transcript.providerLabel
          });
        }
      } catch (error) {
        this.logger.warn?.(`Video audio transcription failed for "${meta.name}":`, error);
        parts.push({
          type: 'text',
          text: `[Audio note for "${meta.name}": transcription failed (${error instanceof Error ? error.message : 'unknown error'}).]`
        });
      }
    } else if (meta.hasAudio && !transcriptPath) {
      parts.push({
        type: 'text',
        text: `[Audio note for "${meta.name}": video has an audio track, but no speech-to-text provider is currently configured.]`
      });
    }

    if (transcriptPath) {
      const fullText = this.readExtractedText(transcriptPath);
      if (fullText) {
        const truncated = fullText.length > MAX_INLINE_TRANSCRIPT_CHARS;
        const inlineText = truncated ? fullText.slice(0, MAX_INLINE_TRANSCRIPT_CHARS) : fullText;
        const hint = truncated
          ? `\n\n[Note: Transcript truncated at ${MAX_INLINE_TRANSCRIPT_CHARS.toLocaleString()} chars. Call read_video_transcript or search_video_transcript with attachmentId="${meta.id}" to inspect more.]`
          : '';
        parts.push({
          type: 'text',
          text: `[Transcript for "${meta.name}"${transcriptProvider ? ` via ${transcriptProvider}` : ''}]\n\n${inlineText}${hint}`
        });
      }
    }

    return parts;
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
        : (IMAGE_MIME_BY_EXT[ext] || (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png'));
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

      const ext = path.extname(meta.relativePath) || resolveStoredExtension(meta.name, meta.kind, meta.mimeType);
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

      let nextEmbeddedImages: StoredEmbeddedImageMeta[] | undefined;
      if (Array.isArray(meta.embeddedImages) && meta.embeddedImages.length > 0) {
        const copiedImages: StoredEmbeddedImageMeta[] = [];
        for (let idx = 0; idx < meta.embeddedImages.length; idx += 1) {
          const img = meta.embeddedImages[idx];
          const sourceImgPath = this.resolveSafePath(img.relativePath);
          if (!sourceImgPath || !this.fsImpl.existsSync(sourceImgPath)) {
            continue;
          }
          const imgExt = path.extname(img.relativePath) || EXT_BY_MIME[img.mimeType] || '.png';
          const nextImgRelPath = `${folder}/${nextId}-img-${idx + 1}${imgExt}`;
          this.fsImpl.copyFileSync(sourceImgPath, path.join(this.baseDir, nextImgRelPath));
          copiedImages.push({
            ...img,
            relativePath: nextImgRelPath
          });
        }
        if (copiedImages.length > 0) {
          nextEmbeddedImages = copiedImages;
        }
      }

      let nextThumbnailPath: string | undefined = meta.thumbnailPath;
      if (meta.thumbnailPath) {
        const sourceThumbPath = this.resolveSafePath(meta.thumbnailPath);
        if (sourceThumbPath && this.fsImpl.existsSync(sourceThumbPath)) {
          nextThumbnailPath = `${folder}/${nextId}-thumb${path.extname(meta.thumbnailPath) || '.jpg'}`;
          this.fsImpl.copyFileSync(sourceThumbPath, path.join(this.baseDir, nextThumbnailPath));
        }
      }

      let nextKeyframes: StoredMediaFrameMeta[] | undefined;
      if (Array.isArray(meta.keyframes) && meta.keyframes.length > 0) {
        const copiedFrames: StoredMediaFrameMeta[] = [];
        for (let idx = 0; idx < meta.keyframes.length; idx += 1) {
          const frame = meta.keyframes[idx];
          const sourceFramePath = this.resolveSafePath(frame.relativePath);
          if (!sourceFramePath || !this.fsImpl.existsSync(sourceFramePath)) {
            continue;
          }
          const nextFrameRelPath = `${folder}/${nextId}-frame-${idx + 1}.jpg`;
          this.fsImpl.copyFileSync(sourceFramePath, path.join(this.baseDir, nextFrameRelPath));
          copiedFrames.push({
            ...frame,
            relativePath: nextFrameRelPath
          });
        }
        if (copiedFrames.length > 0) {
          nextKeyframes = copiedFrames;
          if (!nextThumbnailPath) {
            nextThumbnailPath = copiedFrames[0].relativePath;
          }
        }
      }

      let nextTranscriptPath: string | undefined = meta.transcriptPath;
      if (meta.transcriptPath) {
        const sourceTranscriptPath = this.resolveSafePath(meta.transcriptPath);
        if (sourceTranscriptPath && this.fsImpl.existsSync(sourceTranscriptPath)) {
          nextTranscriptPath = `${folder}/${nextId}-transcript.txt`;
          this.fsImpl.copyFileSync(sourceTranscriptPath, path.join(this.baseDir, nextTranscriptPath));
        }
      }

      copied.push({
        ...meta,
        id: nextId,
        relativePath: nextRelativePath,
        ...(nextExtractedTextPath ? { extractedTextPath: nextExtractedTextPath } : {}),
        ...(nextEmbeddedImages ? { embeddedImages: nextEmbeddedImages } : {}),
        ...(nextThumbnailPath ? { thumbnailPath: nextThumbnailPath } : {}),
        ...(nextKeyframes ? { keyframes: nextKeyframes } : {}),
        ...(nextTranscriptPath ? { transcriptPath: nextTranscriptPath } : {})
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

export { extractBufferContent, extractPdfPagesFromBuffer };
