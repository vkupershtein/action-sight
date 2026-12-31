import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import snappyjs from 'snappyjs';
import TurndownService from 'turndown';
import { gfm as turndownGfm } from 'turndown-plugin-gfm';

export const DEFAULT_MAX_DOCUMENT_FILE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_PDF_FILE_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_DOCUMENT_CHARS = 30_000;
export const DEFAULT_MAX_PDF_CHARS = 60_000;
export const DEFAULT_MAX_SEARCH_MATCHES = 25;
export const DEFAULT_MAX_EMBEDDED_IMAGES = 8;
export const DEFAULT_MAX_EMBEDDED_IMAGE_BYTES = 5 * 1024 * 1024;

const EMBEDDED_IMAGE_SRC_PREFIX = 'actionsight-embedded://';
const SUPPORTED_EMBEDDED_IMAGE_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp'
};
const SUPPORTED_EMBEDDED_IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
};

const BINARY_SAMPLE_BYTES = 8_192;
const MAX_CONTROL_BYTE_RATIO = 0.1;
const SEARCH_SNIPPET_RADIUS = 100;
const KEYNOTE_UNSUPPORTED_ERROR =
  'This Keynote (.key) file is encrypted or uses an unsupported format. Please export it as .pptx or .pdf.';

export type SupportedDocumentFormat =
  | 'text'
  | 'csv'
  | 'tsv'
  | 'xlsx'
  | 'docx'
  | 'pptx'
  | 'keynote'
  | 'pdf';

export interface DocumentSheetSummary {
  name: string;
  rowCount: number;
  columnCount: number;
}

export interface ExtractedFileStructure {
  totalLines?: number;
  totalPages?: number;
  totalSlides?: number;
  sheets?: DocumentSheetSummary[];
}

export interface ExtractedEmbeddedImage {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ExtractFileOptions {
  maxFileBytes?: number;
  maxChars?: number;
  startLine?: number;
  endLine?: number;
  sheetName?: string;
  startRow?: number;
  maxRows?: number;
  startSlide?: number;
  endSlide?: number;
  startPage?: number;
  endPage?: number;
  extractEmbeddedImages?: boolean;
  maxEmbeddedImages?: number;
  maxEmbeddedImageBytes?: number;
  fsImpl?: typeof fs;
  extractPdfPages?: (buffer: Buffer) => Promise<string[]>;
}

export interface ExtractedFileResult {
  format: SupportedDocumentFormat;
  mimeType: string;
  text: string;
  fullCharCount: number;
  charCount: number;
  truncated: boolean;
  truncationSummary?: string;
  structure?: ExtractedFileStructure;
  embeddedImages?: ExtractedEmbeddedImage[];
  embeddedImageCount?: number;
}

export interface SearchFileMatch {
  location: string;
  lineNumber?: number;
  sheetName?: string;
  rowNumber?: number;
  slideNumber?: number;
  pageNumber?: number;
  snippet: string;
}

export interface SearchFileResult {
  query: string;
  totalMatches: number;
  truncated: boolean;
  matches: SearchFileMatch[];
}

export interface SearchFileOptions {
  sheetName?: string;
  maxMatches?: number;
  fsImpl?: typeof fs;
  extractPdfPages?: (buffer: Buffer) => Promise<string[]>;
}

export type FileClassificationResult =
  | {
    supported: true;
    format: SupportedDocumentFormat;
    mimeType: string;
    requiresBinaryCheck: boolean;
  }
  | {
    supported: false;
    error: string;
  };

const LEGACY_OFFICE_ERRORS: Record<string, string> = {
  '.doc': 'Legacy .doc files are not supported. Please convert to .docx or .pdf.',
  '.xls': 'Legacy .xls files are not supported. Please convert to .xlsx or .csv.',
  '.ppt': 'Legacy .ppt files are not supported. Please convert to .pptx or .pdf.'
};

const REJECTED_BINARY_EXTENSIONS = new Set<string>([
  '.zip', '.7z', '.rar', '.tar', '.gz', '.bz2', '.xz',
  '.exe', '.dll', '.so', '.dylib', '.msi', '.dmg', '.pkg', '.deb', '.rpm', '.bin', '.iso',
  '.mp3', '.wav', '.flac', '.ogg', '.m4a',
  '.mp4', '.mov', '.avi', '.mkv', '.webm',
  '.psd', '.ai', '.sketch', '.fig',
  '.db', '.sqlite', '.sqlite3',
  '.wasm', '.class', '.pyc',
  '.ttf', '.otf', '.woff', '.woff2', '.eot'
]);

const TEXT_MIME_BY_EXTENSION: Record<string, string> = {
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.scss': 'text/plain',
  '.less': 'text/plain',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.mts': 'text/typescript',
  '.cts': 'text/typescript',
  '.py': 'text/x-python',
  '.rb': 'text/plain',
  '.go': 'text/plain',
  '.rs': 'text/plain',
  '.java': 'text/plain',
  '.kt': 'text/plain',
  '.kts': 'text/plain',
  '.c': 'text/plain',
  '.h': 'text/plain',
  '.cpp': 'text/plain',
  '.hpp': 'text/plain',
  '.cc': 'text/plain',
  '.cs': 'text/plain',
  '.php': 'text/plain',
  '.swift': 'text/plain',
  '.scala': 'text/plain',
  '.sh': 'text/plain',
  '.bash': 'text/plain',
  '.zsh': 'text/plain',
  '.ps1': 'text/plain',
  '.bat': 'text/plain',
  '.cmd': 'text/plain',
  '.sql': 'text/plain',
  '.graphql': 'text/plain',
  '.gql': 'text/plain',
  '.toml': 'text/plain',
  '.ini': 'text/plain',
  '.cfg': 'text/plain',
  '.conf': 'text/plain',
  '.env': 'text/plain',
  '.properties': 'text/plain',
  '.log': 'text/plain',
  '.diff': 'text/plain',
  '.patch': 'text/plain',
  '.tex': 'text/plain',
  '.rst': 'text/plain',
  '.vue': 'text/plain',
  '.svelte': 'text/plain',
  '.astro': 'text/plain',
  '.prisma': 'text/plain',
  '.proto': 'text/plain',
  '.tf': 'text/plain',
  '.hcl': 'text/plain',
  '.dockerfile': 'text/plain',
  '.gitignore': 'text/plain',
  '.gitattributes': 'text/plain',
  '.editorconfig': 'text/plain',
  '.npmrc': 'text/plain',
  '.lock': 'text/plain',
  '.r': 'text/plain',
  '.lua': 'text/plain',
  '.pl': 'text/plain',
  '.dart': 'text/plain',
  '.ex': 'text/plain',
  '.exs': 'text/plain',
  '.erl': 'text/plain',
  '.hs': 'text/plain',
  '.clj': 'text/plain',
  '.ml': 'text/plain',
  '.zig': 'text/plain',
  '.nim': 'text/plain',
  '.v': 'text/plain',
  '.sol': 'text/plain'
};

const KNOWN_EXTENSIONLESS_FILENAMES = new Set<string>([
  'makefile',
  'dockerfile',
  'license',
  'readme',
  'procfile',
  'gemfile',
  'rakefile',
  'justfile',
  'caddyfile',
  'cmakelists.txt'
]);

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const KEYNOTE_MIME = 'application/vnd.apple.keynote';
const PDF_MIME = 'application/pdf';

const importEsm = new Function('specifier', 'return import(specifier)') as <T>(specifier: string) => Promise<T>;
let unpdfModulePromise: Promise<{
  extractText: (data: Uint8Array, options?: { mergePages?: boolean }) => Promise<{ totalPages?: number; text?: string | string[] }>;
}> | null = null;

/**
 * Lazily load the ESM-only unpdf package from CommonJS Electron.
 * @returns {Promise<{ extractText: Function }>}
 */
function loadUnpdfModule(): Promise<{
  extractText: (data: Uint8Array, options?: { mergePages?: boolean }) => Promise<{ totalPages?: number; text?: string | string[] }>;
}> {
  if (!unpdfModulePromise) {
    unpdfModulePromise = importEsm('unpdf');
  }
  return unpdfModulePromise;
}

/**
 * Extract per-page selectable text from a PDF buffer using unpdf.
 * @param {Buffer} buffer - Raw PDF file bytes.
 * @returns {Promise<string[]>}
 */
export async function extractPdfPagesFromBuffer(buffer: Buffer): Promise<string[]> {
  try {
    const { extractText } = await loadUnpdfModule();
    const result = await extractText(new Uint8Array(buffer), { mergePages: false });
    const pages = Array.isArray(result.text)
      ? result.text
      : (typeof result.text === 'string' ? [result.text] : []);
    return pages.map((page) => normalizeLineEndings(String(page || '')).replace(/\n{3,}/g, '\n\n').trim());
  } catch {
    return [];
  }
}

/**
 * Extract selectable text from a PDF buffer using unpdf, capping length safely.
 * @param {Buffer} buffer - Raw PDF file bytes.
 * @returns {Promise<string>}
 */
export async function extractPdfTextFromBuffer(buffer: Buffer): Promise<string> {
  const result = await extractPdfBuffer(buffer, { maxChars: DEFAULT_MAX_PDF_CHARS });
  return result.text;
}

/**
 * Classify a document path by extension and MIME hint, rejecting legacy Office and binary types.
 * @param {string} filePath - Local file path or filename.
 * @param {string} [hintedMimeType] - Optional MIME type hint.
 * @returns {FileClassificationResult}
 */
export function classifyDocumentPath(filePath: string, hintedMimeType = ''): FileClassificationResult {
  const baseName = path.basename(filePath).toLowerCase();
  const ext = path.extname(baseName).toLowerCase();
  const hinted = hintedMimeType.trim().toLowerCase();

  if (ext && LEGACY_OFFICE_ERRORS[ext]) {
    return { supported: false, error: LEGACY_OFFICE_ERRORS[ext] };
  }

  if (ext && REJECTED_BINARY_EXTENSIONS.has(ext)) {
    return { supported: false, error: 'Unsupported binary file type.' };
  }

  if (ext === '.pdf' || hinted === PDF_MIME) {
    return { supported: true, format: 'pdf', mimeType: PDF_MIME, requiresBinaryCheck: false };
  }
  if (ext === '.docx' || hinted === DOCX_MIME) {
    return { supported: true, format: 'docx', mimeType: DOCX_MIME, requiresBinaryCheck: false };
  }
  if (ext === '.xlsx' || hinted === XLSX_MIME) {
    return { supported: true, format: 'xlsx', mimeType: XLSX_MIME, requiresBinaryCheck: false };
  }
  if (ext === '.pptx' || hinted === PPTX_MIME) {
    return { supported: true, format: 'pptx', mimeType: PPTX_MIME, requiresBinaryCheck: false };
  }
  if (ext === '.key' || hinted === KEYNOTE_MIME) {
    return { supported: true, format: 'keynote', mimeType: KEYNOTE_MIME, requiresBinaryCheck: false };
  }
  if (ext === '.csv' || hinted === 'text/csv') {
    return { supported: true, format: 'csv', mimeType: 'text/csv', requiresBinaryCheck: true };
  }
  if (ext === '.tsv' || hinted === 'text/tab-separated-values') {
    return { supported: true, format: 'tsv', mimeType: 'text/tab-separated-values', requiresBinaryCheck: true };
  }
  if (ext && TEXT_MIME_BY_EXTENSION[ext]) {
    return { supported: true, format: 'text', mimeType: TEXT_MIME_BY_EXTENSION[ext], requiresBinaryCheck: true };
  }
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(baseName)) {
    return { supported: true, format: 'text', mimeType: 'text/plain', requiresBinaryCheck: true };
  }

  return {
    supported: true,
    format: 'text',
    mimeType: hinted.startsWith('text/') ? hinted : 'text/plain',
    requiresBinaryCheck: true
  };
}

/**
 * Trim a byte sample backward up to 3 bytes so it does not end in the middle of a UTF-8 sequence.
 * @param {Uint8Array} sample - Sample byte slice.
 * @returns {Uint8Array}
 */
function trimIncompleteUtf8Tail(sample: Uint8Array): Uint8Array {
  let end = sample.length;
  let checked = 0;
  while (end > 0 && checked < 4) {
    const byte = sample[end - 1];
    if ((byte & 0x80) === 0) {
      return sample;
    }
    if ((byte & 0xc0) === 0xc0) {
      const expectedLength = (byte & 0xe0) === 0xc0 ? 2 : ((byte & 0xf0) === 0xe0 ? 3 : 4);
      const actualLength = sample.length - (end - 1);
      return actualLength < expectedLength ? sample.subarray(0, end - 1) : sample;
    }
    end -= 1;
    checked += 1;
  }
  return sample;
}

/**
 * Detect whether a buffer is likely binary by sniffing NUL bytes, control byte ratio, and UTF-8 validity.
 * @param {Buffer} buffer - File bytes to inspect.
 * @returns {boolean}
 */
export function isLikelyBinaryBuffer(buffer: Buffer): boolean {
  if (buffer.length === 0) {
    return false;
  }
  const sampleLength = Math.min(buffer.length, BINARY_SAMPLE_BYTES);
  const sample = buffer.subarray(0, sampleLength);
  let controlCount = 0;

  for (let i = 0; i < sample.length; i += 1) {
    const byte = sample[i];
    if (byte === 0x00) {
      return true;
    }
    if (byte < 0x08 || (byte > 0x0d && byte < 0x20 && byte !== 0x1b)) {
      controlCount += 1;
    }
  }

  if (controlCount / sample.length > MAX_CONTROL_BYTE_RATIO) {
    return true;
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    decoder.decode(trimIncompleteUtf8Tail(sample));
  } catch {
    return true;
  }

  return false;
}

/**
 * Normalize line endings and strip a leading UTF-8 BOM.
 * @param {string} raw - Raw text input.
 * @returns {string}
 */
function normalizeLineEndings(raw: string): string {
  const withoutBom = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  return withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Clamp a positive integer option, returning the fallback when undefined or invalid.
 * @param {number | undefined} value - Optional numeric input.
 * @param {number} fallback - Default value.
 * @param {number} min - Minimum allowed value.
 * @returns {number}
 */
function normalizePositiveInt(value: number | undefined, fallback: number, min = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.floor(value));
}

/**
 * Decode common and numeric XML entities into plain text.
 * @param {string} value - Raw XML text value.
 * @returns {string}
 */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Escape one CSV cell value according to RFC 4180.
 * @param {string} value - Raw cell string.
 * @returns {string}
 */
function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Convert an arbitrary ExcelJS cell value into a clean string representation.
 * @param {ExcelJS.CellValue} value - Raw worksheet cell value.
 * @returns {string}
 */
function formatExcelCellValue(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('');
    }
    if ('hyperlink' in value && 'text' in value) {
      return String(value.text || value.hyperlink || '');
    }
    if ('result' in value) {
      const result = value.result;
      if (result === null || result === undefined) {
        return '';
      }
      if (result instanceof Date) {
        return result.toISOString();
      }
      if (typeof result === 'object' && 'error' in result) {
        return String(result.error);
      }
      return String(result);
    }
    if ('error' in value) {
      return String(value.error);
    }
  }
  return '';
}

/**
 * Slice text by line range and apply a character cap with a clear truncation notice.
 * @param {string} text - Normalized full text.
 * @param {SupportedDocumentFormat} format - Document format label.
 * @param {string} mimeType - Document MIME type.
 * @param {ExtractFileOptions} [options] - Optional slice and cap overrides.
 * @returns {ExtractedFileResult}
 */
function extractTextLines(
  text: string,
  format: SupportedDocumentFormat,
  mimeType: string,
  options: ExtractFileOptions = {}
): ExtractedFileResult {
  const normalized = normalizeLineEndings(text);
  const fullCharCount = normalized.length;
  const lines = normalized.length === 0 ? [] : normalized.split('\n');
  const totalLines = lines.length;
  const maxChars = normalizePositiveInt(options.maxChars, DEFAULT_MAX_DOCUMENT_CHARS);

  const startLine = normalizePositiveInt(options.startLine, 1);
  const endLine = options.endLine !== undefined
    ? Math.min(totalLines, normalizePositiveInt(options.endLine, totalLines, startLine))
    : totalLines;

  if (totalLines === 0 || startLine > totalLines) {
    return {
      format,
      mimeType,
      text: '',
      fullCharCount,
      charCount: 0,
      truncated: false,
      structure: { totalLines }
    };
  }

  const selectedLines = lines.slice(startLine - 1, endLine);
  const joined = selectedLines.join('\n');
  const slicedByRange = startLine > 1 || endLine < totalLines;

  if (joined.length <= maxChars) {
    return {
      format,
      mimeType,
      text: joined,
      fullCharCount,
      charCount: joined.length,
      truncated: slicedByRange,
      ...(slicedByRange
        ? { truncationSummary: `Showing lines ${startLine}-${endLine} of ${totalLines}` }
        : {}),
      structure: { totalLines }
    };
  }

  let accLength = 0;
  let shownCount = 0;
  for (const line of selectedLines) {
    const addition = shownCount === 0 ? line.length : line.length + 1;
    if (accLength + addition > maxChars && shownCount > 0) {
      break;
    }
    accLength += addition;
    shownCount += 1;
  }

  let body: string;
  let truncationSummary: string;
  if (shownCount === 1 && selectedLines[0].length > maxChars) {
    body = selectedLines[0].slice(0, maxChars);
    const nextLineNote = startLine < totalLines
      ? `; advance to startLine ${startLine + 1} for remaining lines of ${totalLines}`
      : '';
    truncationSummary = `Truncated at ${maxChars.toLocaleString()} chars (line ${startLine} alone exceeded the cap and was cut off${nextLineNote})`;
  } else {
    body = selectedLines.slice(0, shownCount).join('\n');
    const shownEndLine = startLine + shownCount - 1;
    truncationSummary = `Truncated at ${maxChars.toLocaleString()} chars (showing lines ${startLine}-${shownEndLine} of ${totalLines})`;
  }

  return {
    format,
    mimeType,
    text: `${body}\n\n[${truncationSummary}]`,
    fullCharCount,
    charCount: body.length,
    truncated: true,
    truncationSummary,
    structure: { totalLines }
  };
}

/**
 * Copy a Node Buffer into a standalone ArrayBuffer for libraries expecting DOM-style ArrayBuffer types.
 * @param {Buffer} buffer - Source Node buffer.
 * @returns {ArrayBuffer}
 */
function toStandaloneArrayBuffer(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

/**
 * Format an Excel worksheet into compact CSV lines within the requested row slice.
 * @param {ExcelJS.Worksheet} worksheet - Worksheet instance.
 * @param {number} startRow - 1-indexed start row.
 * @param {number} maxRows - Maximum rows to include.
 * @returns {{ lines: string[]; fromRow: number; toRow: number; totalRows: number; columnCount: number }}
 */
function extractWorksheetCsvLines(
  worksheet: ExcelJS.Worksheet,
  startRow: number,
  maxRows: number
): { lines: string[]; fromRow: number; toRow: number; totalRows: number; columnCount: number } {
  const totalRows = worksheet.rowCount;
  const columnCount = worksheet.columnCount;
  if (totalRows === 0 || startRow > totalRows) {
    return { lines: [], fromRow: startRow, toRow: startRow - 1, totalRows, columnCount };
  }
  const toRow = Math.min(totalRows, startRow + maxRows - 1);
  const lines: string[] = [];

  for (let rowNum = startRow; rowNum <= toRow; rowNum += 1) {
    const row = worksheet.getRow(rowNum);
    const values: string[] = [];
    for (let colNum = 1; colNum <= columnCount; colNum += 1) {
      values.push(escapeCsvField(formatExcelCellValue(row.getCell(colNum).value)));
    }
    while (values.length > 0 && values[values.length - 1] === '') {
      values.pop();
    }
    lines.push(values.join(','));
  }

  return { lines, fromRow: startRow, toRow, totalRows, columnCount };
}

/**
 * Extract an Excel (.xlsx) buffer as compact CSV sections under sheet headers.
 * @param {Buffer} buffer - Raw XLSX bytes.
 * @param {ExtractFileOptions} [options] - Optional sheet/row slicing and character cap.
 * @returns {Promise<ExtractedFileResult>}
 */
async function extractXlsxBuffer(
  buffer: Buffer,
  options: ExtractFileOptions = {}
): Promise<ExtractedFileResult> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(toStandaloneArrayBuffer(buffer));

  const worksheets = workbook.worksheets;
  const sheets: DocumentSheetSummary[] = worksheets.map((ws) => ({
    name: ws.name,
    rowCount: ws.rowCount,
    columnCount: ws.columnCount
  }));

  let targetSheets = worksheets;
  if (options.sheetName && options.sheetName.trim()) {
    const requested = options.sheetName.trim();
    const exact = worksheets.find((ws) => ws.name === requested);
    const match = exact ?? worksheets.find((ws) => ws.name.toLowerCase() === requested.toLowerCase());
    if (!match) {
      const available = worksheets.map((ws) => `"${ws.name}"`).join(', ') || 'none';
      throw new Error(`Sheet "${requested}" not found. Available sheets: ${available}.`);
    }
    targetSheets = [match];
  }

  const maxChars = normalizePositiveInt(options.maxChars, DEFAULT_MAX_DOCUMENT_CHARS);
  const startRow = normalizePositiveInt(options.startRow, 1);
  const maxRows = normalizePositiveInt(options.maxRows, Number.MAX_SAFE_INTEGER);
  const sheetManifest = sheets.map((s) => `"${s.name}" (${s.rowCount} rows)`).join(', ');

  let fullCharCount = 0;
  let remaining = maxChars;
  let truncated = false;
  const sections: string[] = [];

  for (const ws of targetSheets) {
    const extracted = extractWorksheetCsvLines(ws, startRow, maxRows);
    const header = extracted.lines.length > 0
      ? `## Sheet: ${ws.name} (rows ${extracted.fromRow}-${extracted.toRow} of ${extracted.totalRows})`
      : `## Sheet: ${ws.name} (0 rows in range; total ${extracted.totalRows} rows)`;
    const fullSection = extracted.lines.length > 0
      ? `${header}\n${extracted.lines.join('\n')}`
      : header;
    fullCharCount += fullSection.length + 2;

    if (extracted.toRow < extracted.totalRows || startRow > 1) {
      truncated = true;
    }

    if (remaining <= 0) {
      truncated = true;
      continue;
    }

    const separatorCost = sections.length > 0 ? 2 : 0;
    if (fullSection.length + separatorCost <= remaining) {
      sections.push(fullSection);
      remaining -= fullSection.length + separatorCost;
      continue;
    }

    truncated = true;
    const budget = remaining - separatorCost;
    if (budget <= header.length + 2) {
      remaining = 0;
      continue;
    }

    const keptLines: string[] = [];
    let used = header.length;
    for (const line of extracted.lines) {
      if (used + 1 + line.length > budget) {
        break;
      }
      keptLines.push(line);
      used += 1 + line.length;
    }

    if (keptLines.length > 0) {
      const partialEnd = extracted.fromRow + keptLines.length - 1;
      const partialHeader = `## Sheet: ${ws.name} (rows ${extracted.fromRow}-${partialEnd} of ${extracted.totalRows})`;
      sections.push(`${partialHeader}\n${keptLines.join('\n')}`);
    }
    remaining = 0;
  }

  const body = sections.join('\n\n');
  const truncationSummary = truncated
    ? `Truncated at ${maxChars.toLocaleString()} chars. Sheets: ${sheetManifest}`
    : undefined;

  return {
    format: 'xlsx',
    mimeType: XLSX_MIME,
    text: truncated && truncationSummary ? `${body}\n\n[${truncationSummary}]` : body,
    fullCharCount,
    charCount: body.length,
    truncated,
    ...(truncationSummary ? { truncationSummary } : {}),
    structure: { sheets }
  };
}

/**
 * Extract a Word (.docx) buffer into clean Markdown using mammoth and turndown,
 * extracting embedded raster images separately instead of inlining base64 data URIs.
 * @param {Buffer} buffer - Raw DOCX bytes.
 * @param {ExtractFileOptions} [options] - Optional line slicing, character cap, and embedded image options.
 * @returns {Promise<ExtractedFileResult>}
 */
async function extractDocxBuffer(
  buffer: Buffer,
  options: ExtractFileOptions = {}
): Promise<ExtractedFileResult> {
  const shouldExtractImages = options.extractEmbeddedImages !== false;
  const maxImages = normalizePositiveInt(options.maxEmbeddedImages, DEFAULT_MAX_EMBEDDED_IMAGES);
  const maxImageBytes = normalizePositiveInt(options.maxEmbeddedImageBytes, DEFAULT_MAX_EMBEDDED_IMAGE_BYTES);
  const embeddedImages: ExtractedEmbeddedImage[] = [];
  let embeddedImageCount = 0;

  const convertImage = mammoth.images.imgElement(async (image) => {
    const contentType = String(image.contentType || '').trim().toLowerCase();
    const ext = SUPPORTED_EMBEDDED_IMAGE_EXT[contentType];
    if (!ext) {
      return { src: `${EMBEDDED_IMAGE_SRC_PREFIX}unsupported-image`, alt: image.altText || '' };
    }
    embeddedImageCount += 1;
    const name = `image-${embeddedImageCount}${ext}`;
    if (shouldExtractImages && embeddedImages.length < maxImages) {
      try {
        const imgBuffer = await image.readAsBuffer();
        if (imgBuffer.length > 0 && imgBuffer.length <= maxImageBytes) {
          embeddedImages.push({ name, mimeType: contentType, buffer: imgBuffer });
        }
      } catch {
        return { src: `${EMBEDDED_IMAGE_SRC_PREFIX}${name}`, alt: image.altText || '' };
      }
    }
    return { src: `${EMBEDDED_IMAGE_SRC_PREFIX}${name}`, alt: image.altText || '' };
  });

  const htmlResult = await mammoth.convertToHtml({ buffer }, { convertImage });
  let markdown = '';

  if (htmlResult.value.trim()) {
    const turndown = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-'
    });
    turndown.use(turndownGfm);
    turndown.addRule('embedded-image-placeholder', {
      filter: (node) => node.nodeName === 'IMG',
      replacement: (_content, node) => {
        const src = node.getAttribute?.('src') || '';
        const alt = (node.getAttribute?.('alt') || '').trim();
        if (src.startsWith(EMBEDDED_IMAGE_SRC_PREFIX)) {
          const name = src.slice(EMBEDDED_IMAGE_SRC_PREFIX.length);
          const suffix = alt ? ` — ${alt}` : '';
          return `\n\n[Embedded image: ${name}${suffix}]\n\n`;
        }
        return alt ? `\n\n[Embedded image: ${alt}]\n\n` : '\n\n[Embedded image]\n\n';
      }
    });
    markdown = turndown.turndown(htmlResult.value);
    markdown = markdown
      .replace(/<img\b([^>]*)\/?>/gi, (_match, attrs: string) => {
        const srcMatch = /\bsrc="([^"]*)"/i.exec(attrs);
        const altMatch = /\balt="([^"]*)"/i.exec(attrs);
        const src = srcMatch ? srcMatch[1] : '';
        const alt = altMatch ? altMatch[1].trim() : '';
        if (src.startsWith(EMBEDDED_IMAGE_SRC_PREFIX)) {
          const name = src.slice(EMBEDDED_IMAGE_SRC_PREFIX.length);
          const suffix = alt ? ` — ${alt}` : '';
          return `\n\n[Embedded image: ${name}${suffix}]\n\n`;
        }
        return alt ? `\n\n[Embedded image: ${alt}]\n\n` : '\n\n[Embedded image]\n\n';
      })
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  if (!markdown) {
    const rawResult = await mammoth.extractRawText({ buffer });
    markdown = normalizeLineEndings(rawResult.value).replace(/\n{3,}/g, '\n\n').trim();
  }

  const textResult = extractTextLines(markdown, 'docx', DOCX_MIME, options);
  return {
    ...textResult,
    ...(embeddedImageCount > 0 ? { embeddedImageCount } : {}),
    ...(embeddedImages.length > 0 ? { embeddedImages } : {})
  };
}

/**
 * Extract paragraph text from DrawingML/PresentationML XML content.
 * @param {string} xml - Slide or notes XML string.
 * @returns {string}
 */
function extractParagraphTextFromXml(xml: string): string {
  const paragraphRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  const textRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
  const paragraphs: string[] = [];

  let pMatch = paragraphRegex.exec(xml);
  while (pMatch !== null) {
    const runs: string[] = [];
    textRegex.lastIndex = 0;
    let tMatch = textRegex.exec(pMatch[1]);
    while (tMatch !== null) {
      runs.push(decodeXmlEntities(tMatch[1]));
      tMatch = textRegex.exec(pMatch[1]);
    }
    const line = runs.join('').trim();
    if (line) {
      paragraphs.push(line);
    }
    pMatch = paragraphRegex.exec(xml);
  }

  return paragraphs.join('\n');
}

/**
 * Resolve the notes XML archive path for a given PowerPoint slide number.
 * @param {JSZip} zip - Loaded PPTX archive.
 * @param {number} slideNumber - 1-indexed slide number.
 * @returns {Promise<string | null>}
 */
async function resolvePptxNotesPath(zip: JSZip, slideNumber: number): Promise<string | null> {
  const relsEntry = zip.file(`ppt/slides/_rels/slide${slideNumber}.xml.rels`);
  if (relsEntry) {
    const relsXml = await relsEntry.async('text');
    const targetMatch = /Target="([^"]*notesSlides\/[^"]+\.xml)"/i.exec(relsXml);
    if (targetMatch) {
      const normalized = path.posix.normalize(path.posix.join('ppt/slides', targetMatch[1]));
      if (zip.file(normalized)) {
        return normalized;
      }
    }
  }
  const fallback = `ppt/notesSlides/notesSlide${slideNumber}.xml`;
  return zip.file(fallback) ? fallback : null;
}

/**
 * Format an ordered list of presentation slides with range slicing and character truncation.
 * @param {Array<{ number: number; text: string }>} slides - Extracted slides.
 * @param {SupportedDocumentFormat} format - 'pptx' or 'keynote'.
 * @param {string} mimeType - Presentation MIME type.
 * @param {ExtractFileOptions} [options] - Optional slide slicing and character cap.
 * @returns {ExtractedFileResult}
 */
function formatSlideSections(
  slides: Array<{ number: number; text: string }>,
  format: SupportedDocumentFormat,
  mimeType: string,
  options: ExtractFileOptions = {}
): ExtractedFileResult {
  const totalSlides = slides.length;
  const maxChars = normalizePositiveInt(options.maxChars, DEFAULT_MAX_DOCUMENT_CHARS);
  const startSlide = normalizePositiveInt(options.startSlide, 1);
  const endSlide = options.endSlide !== undefined
    ? Math.min(totalSlides, normalizePositiveInt(options.endSlide, totalSlides, startSlide))
    : totalSlides;

  const fullText = slides.map((s) => `## Slide ${s.number}\n${s.text}`).join('\n\n');
  const fullCharCount = fullText.length;

  const selected = slides.filter((s) => s.number >= startSlide && s.number <= endSlide);
  const slicedByRange = startSlide > 1 || endSlide < totalSlides;
  const sections: string[] = [];
  let remaining = maxChars;
  let truncated = slicedByRange;
  let lastShownSlide = startSlide - 1;

  for (const slide of selected) {
    const section = `## Slide ${slide.number}\n${slide.text}`;
    const sepCost = sections.length > 0 ? 2 : 0;
    if (section.length + sepCost <= remaining) {
      sections.push(section);
      remaining -= section.length + sepCost;
      lastShownSlide = slide.number;
      continue;
    }
    truncated = true;
    if (sections.length === 0 && remaining > 0) {
      sections.push(section.slice(0, remaining));
      lastShownSlide = slide.number;
    }
    break;
  }

  const body = sections.join('\n\n');
  const shownEnd = lastShownSlide >= startSlide ? lastShownSlide : startSlide;
  const truncationSummary = truncated
    ? `Truncated at ${maxChars.toLocaleString()} chars (showing slides ${startSlide}-${shownEnd} of ${totalSlides})`
    : undefined;

  return {
    format,
    mimeType,
    text: truncated && truncationSummary && body.length > 0 && lastShownSlide < endSlide
      ? `${body}\n\n[${truncationSummary}]`
      : (slicedByRange && truncationSummary
        ? `${body}\n\n[${truncationSummary}]`
        : body),
    fullCharCount,
    charCount: body.length,
    truncated,
    ...(truncationSummary ? { truncationSummary } : {}),
    structure: { totalSlides }
  };
}

/**
 * Resolve embedded raster image archive paths referenced by a PowerPoint slide.
 * @param {JSZip} zip - Loaded PPTX archive.
 * @param {number} slideNumber - 1-indexed slide number.
 * @returns {Promise<string[]>}
 */
async function resolvePptxSlideImagePaths(zip: JSZip, slideNumber: number): Promise<string[]> {
  const relsEntry = zip.file(`ppt/slides/_rels/slide${slideNumber}.xml.rels`);
  if (!relsEntry) {
    return [];
  }
  const relsXml = await relsEntry.async('text');
  const targetRegex = /Target="([^"]*media\/[^"]+)"/gi;
  const imagePaths: string[] = [];
  const seen = new Set<string>();
  let match = targetRegex.exec(relsXml);
  while (match !== null) {
    const normalized = path.posix.normalize(path.posix.join('ppt/slides', match[1]));
    const ext = path.posix.extname(normalized).toLowerCase();
    if (SUPPORTED_EMBEDDED_IMAGE_MIME_BY_EXT[ext] && zip.file(normalized) && !seen.has(normalized)) {
      seen.add(normalized);
      imagePaths.push(normalized);
    }
    match = targetRegex.exec(relsXml);
  }
  return imagePaths;
}

/**
 * Extract slides, speaker notes, and embedded raster images from a PowerPoint (.pptx) archive.
 * @param {Buffer} buffer - Raw PPTX bytes.
 * @param {ExtractFileOptions} [options] - Optional embedded image extraction controls.
 * @returns {Promise<{ slides: Array<{ number: number; text: string }>; embeddedImages: ExtractedEmbeddedImage[]; embeddedImageCount: number }>}
 */
async function extractPptxSlides(
  buffer: Buffer,
  options: ExtractFileOptions = {}
): Promise<{
  slides: Array<{ number: number; text: string }>;
  embeddedImages: ExtractedEmbeddedImage[];
  embeddedImageCount: number;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries: Array<{ number: number; file: JSZip.JSZipObject }> = [];
  const shouldExtractImages = options.extractEmbeddedImages !== false;
  const maxImages = normalizePositiveInt(options.maxEmbeddedImages, DEFAULT_MAX_EMBEDDED_IMAGES);
  const maxImageBytes = normalizePositiveInt(options.maxEmbeddedImageBytes, DEFAULT_MAX_EMBEDDED_IMAGE_BYTES);
  const embeddedImages: ExtractedEmbeddedImage[] = [];
  const seenImagePaths = new Map<string, string>();
  let embeddedImageCount = 0;

  zip.forEach((relativePath, file) => {
    const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(relativePath);
    if (match && !file.dir) {
      slideEntries.push({ number: Number.parseInt(match[1], 10), file });
    }
  });

  slideEntries.sort((a, b) => a.number - b.number);
  const slides: Array<{ number: number; text: string }> = [];

  for (const entry of slideEntries) {
    const slideXml = await entry.file.async('text');
    const slideBody = extractParagraphTextFromXml(slideXml);
    const imagePaths = await resolvePptxSlideImagePaths(zip, entry.number);
    const imageMarkers: string[] = [];

    for (const imgPath of imagePaths) {
      let imgName = seenImagePaths.get(imgPath);
      if (!imgName) {
        embeddedImageCount += 1;
        const ext = path.posix.extname(imgPath).toLowerCase();
        const mimeType = SUPPORTED_EMBEDDED_IMAGE_MIME_BY_EXT[ext];
        imgName = `slide-image-${embeddedImageCount}${ext}`;
        seenImagePaths.set(imgPath, imgName);
        if (shouldExtractImages && embeddedImages.length < maxImages && mimeType) {
          const imgFile = zip.file(imgPath);
          if (imgFile) {
            const imgBuffer = await imgFile.async('nodebuffer');
            if (imgBuffer.length > 0 && imgBuffer.length <= maxImageBytes) {
              embeddedImages.push({ name: imgName, mimeType, buffer: imgBuffer });
            }
          }
        }
      }
      imageMarkers.push(`[Embedded image: ${imgName}]`);
    }

    const notesPath = await resolvePptxNotesPath(zip, entry.number);
    let notesText = '';
    if (notesPath) {
      const notesFile = zip.file(notesPath);
      if (notesFile) {
        notesText = extractParagraphTextFromXml(await notesFile.async('text'));
      }
    }

    const sections: string[] = [];
    if (slideBody) {
      sections.push(slideBody);
    }
    if (imageMarkers.length > 0) {
      sections.push(imageMarkers.join('\n'));
    }
    if (notesText) {
      sections.push(`### Speaker Notes\n${notesText}`);
    }
    slides.push({ number: entry.number, text: sections.join('\n\n') });
  }

  return { slides, embeddedImages, embeddedImageCount };
}

/**
 * Decompress an Apple iWork Archive (.iwa) buffer into raw protobuf message chunks.
 * @param {Uint8Array} iwaBytes - Raw IWA file bytes.
 * @returns {Uint8Array[]}
 */
export function decompressIwaBuffer(iwaBytes: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let offset = 0;

  while (offset + 4 <= iwaBytes.length) {
    const archiveType = iwaBytes[offset];
    const chunkLength =
      iwaBytes[offset + 1] |
      (iwaBytes[offset + 2] << 8) |
      (iwaBytes[offset + 3] << 16);
    offset += 4;
    if (chunkLength <= 0 || offset + chunkLength > iwaBytes.length) {
      break;
    }
    const payload = iwaBytes.subarray(offset, offset + chunkLength);
    offset += chunkLength;

    if (archiveType === 0x00) {
      try {
        chunks.push(snappyjs.uncompress(payload));
      } catch {
        return chunks;
      }
    }
  }

  return chunks;
}

/**
 * Read a base-128 protobuf varint from a byte slice.
 * @param {Uint8Array} bytes - Protobuf bytes.
 * @param {number} start - Starting offset.
 * @returns {{ value: number; nextOffset: number } | null}
 */
function readProtobufVarint(bytes: Uint8Array, start: number): { value: number; nextOffset: number } | null {
  let result = 0;
  let shift = 0;
  let offset = start;

  while (offset < bytes.length && shift <= 49) {
    const byte = bytes[offset];
    offset += 1;
    result += (byte & 0x7f) * (2 ** shift);
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: offset };
    }
    shift += 7;
  }

  return null;
}

/**
 * Determine whether a decoded UTF-8 string looks like human-readable Keynote slide text rather than metadata.
 * @param {string} value - Candidate string extracted from protobuf.
 * @returns {boolean}
 */
function isReadableKeynoteText(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 2) {
    return false;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return false;
  }
  if (/^(SFWP|TSWP|TSD|TST|TSCH|KN|TP|TN|TSP)[A-Za-z0-9._-]*$/.test(trimmed)) {
    return false;
  }
  if (/^[A-Za-z0-9+/=]{24,}$/.test(trimmed)) {
    return false;
  }
  let hasNonControl = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)) {
      return false;
    }
    if (code >= 0x20 && code !== 0x7f) {
      hasNonControl = true;
    }
  }
  if (!hasNonControl) {
    return false;
  }
  return /[A-Za-z0-9\p{L}]/u.test(trimmed);
}

/**
 * Recursively walk protobuf wire bytes to extract readable UTF-8 text strings.
 * @param {Uint8Array} bytes - Decompressed protobuf message bytes.
 * @param {number} [depth] - Current recursion depth.
 * @returns {string[]}
 */
function extractReadableStringsFromProtobuf(bytes: Uint8Array, depth = 0): string[] {
  if (depth > 6 || bytes.length === 0) {
    return [];
  }
  const results: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let offset = 0;

  while (offset < bytes.length) {
    const tag = readProtobufVarint(bytes, offset);
    if (!tag || tag.value === 0) {
      break;
    }
    offset = tag.nextOffset;
    const wireType = tag.value & 0x07;

    if (wireType === 0) {
      const val = readProtobufVarint(bytes, offset);
      if (!val) {
        break;
      }
      offset = val.nextOffset;
    } else if (wireType === 1) {
      if (offset + 8 > bytes.length) {
        break;
      }
      offset += 8;
    } else if (wireType === 5) {
      if (offset + 4 > bytes.length) {
        break;
      }
      offset += 4;
    } else if (wireType === 2) {
      const len = readProtobufVarint(bytes, offset);
      if (!len || len.value < 0 || len.nextOffset + len.value > bytes.length) {
        break;
      }
      const slice = bytes.subarray(len.nextOffset, len.nextOffset + len.value);
      offset = len.nextOffset + len.value;

      const nested = extractReadableStringsFromProtobuf(slice, depth + 1);
      if (nested.length > 0) {
        results.push(...nested);
      } else {
        try {
          const decoded = decoder.decode(slice);
          if (isReadableKeynoteText(decoded)) {
            results.push(decoded.trim());
          }
        } catch {
          continue;
        }
      }
    } else {
      break;
    }
  }

  return results;
}

/**
 * Extract readable text lines from a single decompressed .iwa buffer.
 * @param {Uint8Array} iwaBytes - Raw IWA file bytes.
 * @returns {string}
 */
function extractTextFromIwaBytes(iwaBytes: Uint8Array): string {
  const decompressedChunks = decompressIwaBuffer(iwaBytes);
  const uniqueLines: string[] = [];
  const seen = new Set<string>();

  for (const chunk of decompressedChunks) {
    let offset = 0;
    while (offset < chunk.length) {
      const msgLen = readProtobufVarint(chunk, offset);
      if (!msgLen || msgLen.value <= 0 || msgLen.nextOffset + msgLen.value > chunk.length) {
        break;
      }
      const messageBytes = chunk.subarray(msgLen.nextOffset, msgLen.nextOffset + msgLen.value);
      offset = msgLen.nextOffset + msgLen.value;

      for (const candidate of extractReadableStringsFromProtobuf(messageBytes)) {
        if (!seen.has(candidate)) {
          seen.add(candidate);
          uniqueLines.push(candidate);
        }
      }
    }
  }

  return uniqueLines.join('\n');
}

/**
 * Extract slides from a Keynote (.key) ZIP archive buffer.
 * @param {Buffer} buffer - Raw Keynote archive bytes.
 * @returns {Promise<Array<{ number: number; text: string }>>}
 */
async function extractKeynoteSlidesFromZip(buffer: Buffer): Promise<Array<{ number: number; text: string }>> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(KEYNOTE_UNSUPPORTED_ERROR);
  }

  const slideFiles: Array<{ name: string; file: JSZip.JSZipObject }> = [];
  const fallbackFiles: Array<{ name: string; file: JSZip.JSZipObject }> = [];
  let legacyXmlFile: JSZip.JSZipObject | null = null;

  zip.forEach((relativePath, file) => {
    if (file.dir) {
      return;
    }
    const lower = relativePath.toLowerCase();
    if (/^index\/slide[^/]*\.iwa$/i.test(lower)) {
      slideFiles.push({ name: relativePath, file });
    } else if (/^index\/document\.iwa$/i.test(lower)) {
      fallbackFiles.push({ name: relativePath, file });
    } else if (lower === 'index.apxl') {
      legacyXmlFile = file;
    }
  });

  if (legacyXmlFile) {
    const xml = await (legacyXmlFile as JSZip.JSZipObject).async('text');
    const text = extractParagraphTextFromXml(xml);
    if (text.trim()) {
      return [{ number: 1, text }];
    }
  }

  const targets = slideFiles.length > 0 ? slideFiles : fallbackFiles;
  targets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const slides: Array<{ number: number; text: string }> = [];
  let slideNumber = 1;
  for (const target of targets) {
    const bytes = await target.file.async('uint8array');
    const text = extractTextFromIwaBytes(bytes);
    if (text.trim()) {
      slides.push({ number: slideNumber, text });
      slideNumber += 1;
    }
  }

  if (slides.length === 0) {
    throw new Error(KEYNOTE_UNSUPPORTED_ERROR);
  }

  return slides;
}

/**
 * Extract slides from a macOS Keynote (.key) directory bundle.
 * @param {string} dirPath - Path to the .key package directory.
 * @param {typeof fs} fsImpl - Filesystem implementation.
 * @returns {Promise<Array<{ number: number; text: string }>>}
 */
async function extractKeynoteSlidesFromDirectory(
  dirPath: string,
  fsImpl: typeof fs
): Promise<Array<{ number: number; text: string }>> {
  const indexZipPath = path.join(dirPath, 'Index.zip');
  if (fsImpl.existsSync(indexZipPath)) {
    const zipBuffer = fsImpl.readFileSync(indexZipPath);
    return extractKeynoteSlidesFromZip(zipBuffer);
  }

  const legacyApxlPath = path.join(dirPath, 'index.apxl');
  if (fsImpl.existsSync(legacyApxlPath)) {
    const xml = fsImpl.readFileSync(legacyApxlPath, 'utf8');
    const text = extractParagraphTextFromXml(xml);
    if (text.trim()) {
      return [{ number: 1, text }];
    }
  }

  const indexDir = path.join(dirPath, 'Index');
  if (!fsImpl.existsSync(indexDir)) {
    throw new Error(KEYNOTE_UNSUPPORTED_ERROR);
  }

  const entries = fsImpl.readdirSync(indexDir);
  const slideNames = entries
    .filter((name) => /^slide.*\.iwa$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const targetNames = slideNames.length > 0
    ? slideNames
    : entries.filter((name) => /^document\.iwa$/i.test(name));

  const slides: Array<{ number: number; text: string }> = [];
  let slideNumber = 1;
  for (const fileName of targetNames) {
    const bytes = new Uint8Array(fsImpl.readFileSync(path.join(indexDir, fileName)));
    const text = extractTextFromIwaBytes(bytes);
    if (text.trim()) {
      slides.push({ number: slideNumber, text });
      slideNumber += 1;
    }
  }

  if (slides.length === 0) {
    throw new Error(KEYNOTE_UNSUPPORTED_ERROR);
  }

  return slides;
}

/**
 * Recursively add all files from a directory into a JSZip instance.
 * @param {JSZip} zip - Target JSZip archive.
 * @param {string} currentDir - Directory currently being walked.
 * @param {string} rootDir - Root bundle directory.
 * @param {typeof fs} fsImpl - Filesystem implementation.
 * @returns {void}
 */
function addDirectoryToZip(zip: JSZip, currentDir: string, rootDir: string, fsImpl: typeof fs): void {
  const entries = fsImpl.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relativePath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      addDirectoryToZip(zip, fullPath, rootDir, fsImpl);
    } else if (entry.isFile()) {
      zip.file(relativePath, fsImpl.readFileSync(fullPath));
    }
  }
}

/**
 * Zip a macOS .key directory bundle into a single Buffer for local attachment persistence.
 * @param {string} dirPath - Path to the .key package directory.
 * @param {typeof fs} [fsImpl] - Optional filesystem implementation.
 * @returns {Promise<Buffer>}
 */
export async function zipKeynoteDirectory(dirPath: string, fsImpl: typeof fs = fs): Promise<Buffer> {
  const zip = new JSZip();
  addDirectoryToZip(zip, dirPath, dirPath, fsImpl);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * Extract selectable PDF text per page with optional page slicing and character truncation.
 * @param {Buffer} buffer - Raw PDF bytes.
 * @param {ExtractFileOptions} [options] - Optional page slice and character cap.
 * @returns {Promise<ExtractedFileResult>}
 */
async function extractPdfBuffer(
  buffer: Buffer,
  options: ExtractFileOptions = {}
): Promise<ExtractedFileResult> {
  const pageExtractor = options.extractPdfPages ?? extractPdfPagesFromBuffer;
  const pages = await pageExtractor(buffer);
  const totalPages = pages.length;
  const maxChars = normalizePositiveInt(options.maxChars, DEFAULT_MAX_PDF_CHARS);

  if (totalPages === 0) {
    return {
      format: 'pdf',
      mimeType: PDF_MIME,
      text: '',
      fullCharCount: 0,
      charCount: 0,
      truncated: false,
      structure: { totalPages: 0 }
    };
  }

  const startPage = normalizePositiveInt(options.startPage, 1);
  const endPage = options.endPage !== undefined
    ? Math.min(totalPages, normalizePositiveInt(options.endPage, totalPages, startPage))
    : totalPages;
  const formatPage = (pageText: string, pageNum: number): string => (
    totalPages > 1 ? `## Page ${pageNum}\n${pageText}` : pageText
  );

  const fullText = pages.map((p, idx) => formatPage(p, idx + 1)).join('\n\n').trim();
  const fullCharCount = fullText.length;

  const slicedByRange = startPage > 1 || endPage < totalPages;
  const sections: string[] = [];
  let remaining = maxChars;
  let truncated = slicedByRange;
  let lastShownPage = startPage - 1;

  for (let pageNum = startPage; pageNum <= endPage; pageNum += 1) {
    const section = formatPage(pages[pageNum - 1], pageNum);
    const sepCost = sections.length > 0 ? 2 : 0;
    if (section.length + sepCost <= remaining) {
      sections.push(section);
      remaining -= section.length + sepCost;
      lastShownPage = pageNum;
      continue;
    }
    truncated = true;
    if (sections.length === 0 && remaining > 0) {
      sections.push(section.slice(0, remaining));
      lastShownPage = pageNum;
    }
    break;
  }

  const body = sections.join('\n\n').trim();
  const shownEnd = lastShownPage >= startPage ? lastShownPage : startPage;
  const truncationSummary = truncated
    ? `Truncated at ${maxChars.toLocaleString()} chars (showing pages ${startPage}-${shownEnd} of ${totalPages})`
    : undefined;

  return {
    format: 'pdf',
    mimeType: PDF_MIME,
    text: truncated && truncationSummary && body.length > 0
      ? `${body}\n\n[${truncationSummary}]`
      : body,
    fullCharCount,
    charCount: body.length,
    truncated,
    ...(truncationSummary ? { truncationSummary } : {}),
    structure: { totalPages }
  };
}

/**
 * Extract readable content from an in-memory file buffer using filename classification.
 * @param {Buffer} buffer - Raw file bytes.
 * @param {string} filename - Original filename used to determine format.
 * @param {ExtractFileOptions} [options] - Optional slicing, size, and PDF extraction overrides.
 * @returns {Promise<ExtractedFileResult>}
 */
export async function extractBufferContent(
  buffer: Buffer,
  filename: string,
  options: ExtractFileOptions = {}
): Promise<ExtractedFileResult> {
  const classification = classifyDocumentPath(filename);
  if (!classification.supported) {
    throw new Error(classification.error);
  }

  const defaultMaxBytes = classification.format === 'pdf'
    ? DEFAULT_MAX_PDF_FILE_BYTES
    : DEFAULT_MAX_DOCUMENT_FILE_BYTES;
  const maxFileBytes = normalizePositiveInt(options.maxFileBytes, defaultMaxBytes);

  if (buffer.length === 0) {
    throw new Error('File is empty.');
  }
  if (buffer.length > maxFileBytes) {
    const limitMb = Math.round((maxFileBytes / (1024 * 1024)) * 10) / 10;
    throw new Error(`File is too large (max ${limitMb} MB).`);
  }

  if (classification.requiresBinaryCheck && isLikelyBinaryBuffer(buffer)) {
    throw new Error('Binary files are not supported as text documents.');
  }

  switch (classification.format) {
    case 'pdf':
      return extractPdfBuffer(buffer, options);
    case 'xlsx':
      return extractXlsxBuffer(buffer, options);
    case 'docx':
      return extractDocxBuffer(buffer, options);
    case 'pptx': {
      const pptx = await extractPptxSlides(buffer, options);
      const slideResult = formatSlideSections(pptx.slides, 'pptx', PPTX_MIME, options);
      return {
        ...slideResult,
        ...(pptx.embeddedImageCount > 0 ? { embeddedImageCount: pptx.embeddedImageCount } : {}),
        ...(pptx.embeddedImages.length > 0 ? { embeddedImages: pptx.embeddedImages } : {})
      };
    }
    case 'keynote':
      return formatSlideSections(await extractKeynoteSlidesFromZip(buffer), 'keynote', KEYNOTE_MIME, options);
    case 'csv':
    case 'tsv':
    case 'text':
      return extractTextLines(buffer.toString('utf8'), classification.format, classification.mimeType, options);
  }
}

/**
 * Extract readable content from a local file path (or macOS .key package directory).
 * @param {string} filePath - Absolute or relative local file path.
 * @param {ExtractFileOptions} [options] - Optional slicing, size, filesystem, and PDF extractor overrides.
 * @returns {Promise<ExtractedFileResult>}
 */
export async function extractFileContent(
  filePath: string,
  options: ExtractFileOptions = {}
): Promise<ExtractedFileResult> {
  const fsImpl = options.fsImpl ?? fs;
  if (!fsImpl.existsSync(filePath)) {
    throw new Error('File was not found.');
  }

  const stat = fsImpl.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (stat.isDirectory()) {
    if (ext !== '.key') {
      throw new Error('Attachment path is not a file.');
    }
    const slides = await extractKeynoteSlidesFromDirectory(filePath, fsImpl);
    return formatSlideSections(slides, 'keynote', KEYNOTE_MIME, options);
  }

  if (!stat.isFile()) {
    throw new Error('Attachment path is not a file.');
  }

  const classification = classifyDocumentPath(filePath);
  if (!classification.supported) {
    throw new Error(classification.error);
  }

  const defaultMaxBytes = classification.format === 'pdf'
    ? DEFAULT_MAX_PDF_FILE_BYTES
    : DEFAULT_MAX_DOCUMENT_FILE_BYTES;
  const maxFileBytes = normalizePositiveInt(options.maxFileBytes, defaultMaxBytes);

  if (stat.size <= 0) {
    throw new Error('File is empty.');
  }
  if (stat.size > maxFileBytes) {
    const limitMb = Math.round((maxFileBytes / (1024 * 1024)) * 10) / 10;
    throw new Error(`File is too large (max ${limitMb} MB).`);
  }

  const buffer = fsImpl.readFileSync(filePath);
  return extractBufferContent(buffer, filePath, options);
}

/**
 * Build a bounded snippet centered around the first match occurrence.
 * @param {string} text - Full unit text.
 * @param {number} matchIndex - Character index of the match.
 * @param {number} queryLength - Length of the query string.
 * @returns {string}
 */
function buildSearchSnippet(text: string, matchIndex: number, queryLength: number): string {
  const start = Math.max(0, matchIndex - SEARCH_SNIPPET_RADIUS);
  const end = Math.min(text.length, matchIndex + queryLength + SEARCH_SNIPPET_RADIUS);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

/**
 * Search a local document file case-insensitively across all un-truncated lines, sheet rows, slides, or pages.
 * @param {string} filePath - Local document path.
 * @param {string} query - Non-empty search query.
 * @param {SearchFileOptions} [options] - Optional sheet filter, match limit, and injected dependencies.
 * @returns {Promise<SearchFileResult>}
 */
export async function searchFileContent(
  filePath: string,
  query: string,
  options: SearchFileOptions = {}
): Promise<SearchFileResult> {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    throw new Error('Search query must not be empty.');
  }

  const fsImpl = options.fsImpl ?? fs;
  const maxMatches = Math.min(
    DEFAULT_MAX_SEARCH_MATCHES,
    normalizePositiveInt(options.maxMatches, DEFAULT_MAX_SEARCH_MATCHES)
  );
  const needle = trimmedQuery.toLowerCase();
  const classification = classifyDocumentPath(filePath);
  if (!classification.supported) {
    throw new Error(classification.error);
  }

  const matches: SearchFileMatch[] = [];
  let totalMatches = 0;

  const recordMatch = (match: SearchFileMatch): void => {
    totalMatches += 1;
    if (matches.length < maxMatches) {
      matches.push(match);
    }
  };

  if (classification.format === 'xlsx') {
    const buffer = fsImpl.readFileSync(filePath);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(toStandaloneArrayBuffer(buffer));
    const filterName = options.sheetName?.trim().toLowerCase();

    for (const ws of workbook.worksheets) {
      if (filterName && ws.name.toLowerCase() !== filterName) {
        continue;
      }
      for (let rowNum = 1; rowNum <= ws.rowCount; rowNum += 1) {
        const row = ws.getRow(rowNum);
        const cells: string[] = [];
        for (let colNum = 1; colNum <= ws.columnCount; colNum += 1) {
          cells.push(escapeCsvField(formatExcelCellValue(row.getCell(colNum).value)));
        }
        const rowText = cells.join(',');
        const idx = rowText.toLowerCase().indexOf(needle);
        if (idx !== -1) {
          recordMatch({
            location: `Sheet "${ws.name}", row ${rowNum}`,
            sheetName: ws.name,
            rowNumber: rowNum,
            snippet: buildSearchSnippet(rowText, idx, trimmedQuery.length)
          });
        }
      }
    }

    return {
      query: trimmedQuery,
      totalMatches,
      truncated: totalMatches > maxMatches,
      matches
    };
  }

  if (classification.format === 'pptx' || classification.format === 'keynote') {
    const stat = fsImpl.statSync(filePath);
    const slides = classification.format === 'pptx'
      ? (await extractPptxSlides(fsImpl.readFileSync(filePath), { extractEmbeddedImages: false })).slides
      : (stat.isDirectory()
        ? await extractKeynoteSlidesFromDirectory(filePath, fsImpl)
        : await extractKeynoteSlidesFromZip(fsImpl.readFileSync(filePath)));

    for (const slide of slides) {
      const idx = slide.text.toLowerCase().indexOf(needle);
      if (idx !== -1) {
        recordMatch({
          location: `Slide ${slide.number}`,
          slideNumber: slide.number,
          snippet: buildSearchSnippet(slide.text, idx, trimmedQuery.length)
        });
      }
    }

    return {
      query: trimmedQuery,
      totalMatches,
      truncated: totalMatches > maxMatches,
      matches
    };
  }

  if (classification.format === 'pdf') {
    const pageExtractor = options.extractPdfPages ?? extractPdfPagesFromBuffer;
    const pages = await pageExtractor(fsImpl.readFileSync(filePath));
    for (let i = 0; i < pages.length; i += 1) {
      const idx = pages[i].toLowerCase().indexOf(needle);
      if (idx !== -1) {
        recordMatch({
          location: `Page ${i + 1}`,
          pageNumber: i + 1,
          snippet: buildSearchSnippet(pages[i], idx, trimmedQuery.length)
        });
      }
    }

    return {
      query: trimmedQuery,
      totalMatches,
      truncated: totalMatches > maxMatches,
      matches
    };
  }

  const fullExtracted = await extractFileContent(filePath, {
    fsImpl,
    maxChars: Number.MAX_SAFE_INTEGER
  });
  const lines = fullExtracted.text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const idx = lines[i].toLowerCase().indexOf(needle);
    if (idx !== -1) {
      recordMatch({
        location: `Line ${i + 1}`,
        lineNumber: i + 1,
        snippet: buildSearchSnippet(lines[i], idx, trimmedQuery.length)
      });
    }
  }

  return {
    query: trimmedQuery,
    totalMatches,
    truncated: totalMatches > maxMatches,
    matches
  };
}
