export interface MarkdownSegment {
  type: 'markdown';
  content: string;
}

export interface MermaidSegment {
  type: 'mermaid';
  code: string;
  isComplete: boolean;
}

export interface CodePreviewSegment {
  type: 'code-preview';
  language: 'html' | 'svg';
  code: string;
  isComplete: boolean;
}

export type RichMarkdownSegment = MarkdownSegment | MermaidSegment | CodePreviewSegment;

const PREVIEW_CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:;">';

/**
 * Flush accumulated plain markdown lines into the segment list if non-empty.
 * @param {string[]} lines - Accumulated markdown lines.
 * @param {RichMarkdownSegment[]} segments - Output segment list.
 */
function flushMarkdownLines(lines: string[], segments: RichMarkdownSegment[]): void {
  if (lines.length === 0) {
    return;
  }
  const content = lines.join('\n');
  lines.length = 0;
  if (content.trim().length > 0) {
    segments.push({ type: 'markdown', content });
  }
}

/**
 * Parse a fenced code block opening line if present.
 * @param {string} line - Single line of markdown.
 * @returns {{ fenceChar: string, fenceLength: number, language: string } | null}
 */
function parseFenceOpen(line: string): { fenceChar: string; fenceLength: number; language: string } | null {
  const match = /^[ \t]{0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
  if (!match) {
    return null;
  }
  const fence = match[1];
  const fenceChar = fence[0];
  const info = match[2] ?? '';
  if (fenceChar === '`' && info.includes('`')) {
    return null;
  }
  const language = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return {
    fenceChar,
    fenceLength: fence.length,
    language
  };
}

/**
 * Check whether a line closes an open fenced code block.
 * @param {string} line - Single line of markdown.
 * @param {string} fenceChar - Opening fence character (` or ~).
 * @param {number} fenceLength - Minimum closing fence length.
 * @returns {boolean}
 */
function isFenceClose(line: string, fenceChar: string, fenceLength: number): boolean {
  const trimmed = line.replace(/^[ \t]{0,3}/, '').replace(/[ \t]+$/, '');
  if (trimmed.length < fenceLength) {
    return false;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== fenceChar) {
      return false;
    }
  }
  return true;
}

/**
 * Split markdown text into standard markdown, mermaid, and previewable html/svg segments.
 * @param {string} sourceText - Raw markdown source text.
 * @returns {RichMarkdownSegment[]}
 */
export function parseRichMarkdownSegments(sourceText: string): RichMarkdownSegment[] {
  if (typeof sourceText !== 'string' || !sourceText.trim()) {
    return [];
  }

  const lines = sourceText.replace(/\r\n?/g, '\n').split('\n');
  const segments: RichMarkdownSegment[] = [];
  const markdownLines: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const open = parseFenceOpen(line);

    if (!open) {
      markdownLines.push(line);
      i += 1;
      continue;
    }

    const isRichBlock = open.language === 'mermaid' || open.language === 'html' || open.language === 'svg';
    const bodyLines: string[] = [];
    let closed = false;
    let j = i + 1;

    while (j < lines.length) {
      if (isFenceClose(lines[j], open.fenceChar, open.fenceLength)) {
        closed = true;
        break;
      }
      bodyLines.push(lines[j]);
      j += 1;
    }

    if (!isRichBlock) {
      markdownLines.push(line, ...bodyLines);
      if (closed) {
        markdownLines.push(lines[j]);
        i = j + 1;
      } else {
        i = lines.length;
      }
      continue;
    }

    flushMarkdownLines(markdownLines, segments);
    const code = bodyLines.join('\n');

    if (open.language === 'mermaid') {
      segments.push({
        type: 'mermaid',
        code,
        isComplete: closed
      });
    } else {
      segments.push({
        type: 'code-preview',
        language: open.language as 'html' | 'svg',
        code,
        isComplete: closed
      });
    }

    i = closed ? j + 1 : lines.length;
  }

  flushMarkdownLines(markdownLines, segments);
  return segments;
}

/**
 * Build a strictly sandboxed HTML srcdoc string with network-blocking CSP for HTML or SVG preview.
 * @param {'html' | 'svg'} language - Source block language.
 * @param {string} code - Raw HTML or SVG source code.
 * @param {'light' | 'dark'} theme - Active UI theme.
 * @returns {string}
 */
export function buildSandboxedPreviewSrcDoc(
  language: 'html' | 'svg',
  code: string,
  theme: 'light' | 'dark'
): string {
  const isDark = theme === 'dark';
  const bgColor = isDark ? '#272B3F' : '#FFFFFF';
  const textColor = isDark ? '#E1E6F1' : '#2F334B';

  if (language === 'svg') {
    return [
      '<!DOCTYPE html>',
      '<html>',
      '<head>',
      '<meta charset="UTF-8">',
      PREVIEW_CSP_META,
      `<style>html,body{margin:0;padding:12px;min-height:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:${bgColor};color:${textColor};}svg{max-width:100%;height:auto;}</style>`,
      '</head>',
      `<body>${code}</body>`,
      '</html>'
    ].join('');
  }

  if (/<head(?:\s[^>]*)?>/i.test(code)) {
    return code.replace(/<head(?:\s[^>]*)?>/i, (match) => `${match}${PREVIEW_CSP_META}`);
  }

  if (/<html(?:\s[^>]*)?>/i.test(code)) {
    return code.replace(/<html(?:\s[^>]*)?>/i, (match) => `${match}<head>${PREVIEW_CSP_META}</head>`);
  }

  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="UTF-8">',
    PREVIEW_CSP_META,
    `<style>body{margin:12px;font-family:system-ui,-apple-system,sans-serif;background:${bgColor};color:${textColor};}</style>`,
    '</head>',
    `<body>${code}</body>`,
    '</html>'
  ].join('');
}
