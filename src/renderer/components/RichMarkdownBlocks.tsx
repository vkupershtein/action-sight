import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { buildSandboxedPreviewSrcDoc } from '../modules/rich-markdown';

type MermaidApi = typeof import('mermaid')['default'];

let mermaidLoaderPromise: Promise<MermaidApi> | null = null;
let mermaidRenderCounter = 0;

/**
 * Lazily load the Mermaid library once on demand.
 * @returns {Promise<MermaidApi>}
 */
function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidLoaderPromise) {
    mermaidLoaderPromise = import('mermaid').then((mod) => mod.default);
  }
  return mermaidLoaderPromise;
}

/**
 * Copy source text to the clipboard and trigger temporary copied feedback.
 * @param {string} text - Text to copy.
 * @param {(copied: boolean) => void} setCopied - State setter for copied feedback.
 */
async function copyBlockSource(text: string, setCopied: (copied: boolean) => void): Promise<void> {
  try {
    await navigator.clipboard?.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  } catch {
    setCopied(false);
  }
}

/**
 * Trigger a browser download for a rendered Mermaid SVG string.
 * @param {string} svgMarkup - Rendered SVG markup.
 */
function downloadMermaidSvg(svgMarkup: string): void {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'diagram.svg';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Remove any temporary DOM element left behind by Mermaid after a failed render.
 * @param {string} renderId - Unique render element identifier.
 */
function cleanupFailedMermaidElement(renderId: string): void {
  const stray = document.getElementById(renderId) || document.getElementById(`d${renderId}`);
  stray?.remove();
}

export interface MermaidBlockProps {
  code: string;
  isComplete: boolean;
  theme: 'light' | 'dark';
}

/**
 * Render a Mermaid fenced code block as an inline theme-aware SVG with source toggle, copy, and download.
 * @param {MermaidBlockProps} props - Component props.
 * @returns {JSX.Element}
 */
export function MermaidBlock({ code, isComplete, theme }: MermaidBlockProps): JSX.Element {
  const [svgHtml, setSvgHtml] = useState<string>('');
  const [hasError, setHasError] = useState<boolean>(false);
  const [showSource, setShowSource] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (!isComplete || !code.trim()) {
      setSvgHtml('');
      setHasError(false);
      return;
    }

    let cancelled = false;
    const renderId = `actionsight-mermaid-${++mermaidRenderCounter}`;

    void (async () => {
      try {
        const mermaid = await loadMermaid();
        if (cancelled) {
          return;
        }
        const isDark = theme === 'dark';
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: isDark ? 'dark' : 'default',
          themeVariables: isDark
            ? {
                background: '#353A50',
                primaryColor: '#5D4849',
                primaryTextColor: '#E1E6F1',
                primaryBorderColor: '#FF822E',
                lineColor: '#8993A9',
                secondaryColor: '#394060',
                tertiaryColor: '#272B3F'
              }
            : {
                background: '#FFFFFF',
                primaryColor: '#FFE6D5',
                primaryTextColor: '#2F334B',
                primaryBorderColor: '#FF822E',
                lineColor: '#647089',
                secondaryColor: '#E1E6F1',
                tertiaryColor: '#F7F8F9'
              }
        });
        const result = await mermaid.render(renderId, code);
        if (cancelled) {
          return;
        }
        setSvgHtml(result.svg);
        setHasError(false);
      } catch {
        cleanupFailedMermaidElement(renderId);
        if (!cancelled) {
          setSvgHtml('');
          setHasError(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, isComplete, theme]);

  const canShowDiagram = isComplete && Boolean(svgHtml) && !hasError;

  return (
    <div className="rich-block rich-block-mermaid">
      <div className="rich-block-header">
        <span className="rich-block-label">
          {isComplete ? 'Mermaid' : 'Mermaid (streaming...)'}
        </span>
        <div className="rich-block-actions">
          {canShowDiagram ? (
            <button
              type="button"
              className="rich-block-btn"
              onClick={() => setShowSource((prev) => !prev)}
            >
              {showSource ? 'Diagram' : 'Source'}
            </button>
          ) : null}
          {canShowDiagram ? (
            <button
              type="button"
              className="rich-block-btn"
              onClick={() => downloadMermaidSvg(svgHtml)}
            >
              Download SVG
            </button>
          ) : null}
          <button
            type="button"
            className="rich-block-btn"
            onClick={() => void copyBlockSource(code, setCopied)}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {canShowDiagram && !showSource ? (
        <div
          className="rich-mermaid-canvas"
          dangerouslySetInnerHTML={{ __html: svgHtml }}
        />
      ) : (
        <pre className="rich-block-code">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

export interface CodePreviewBlockProps {
  language: 'html' | 'svg';
  code: string;
  isComplete: boolean;
  theme: 'light' | 'dark';
}

/**
 * Render an HTML or SVG code block with an optional strictly sandboxed iframe preview toggle.
 * @param {CodePreviewBlockProps} props - Component props.
 * @returns {JSX.Element}
 */
export function CodePreviewBlock({ language, code, isComplete, theme }: CodePreviewBlockProps): JSX.Element {
  const [showPreview, setShowPreview] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);
  const label = language.toUpperCase();

  return (
    <div className="rich-block rich-block-preview">
      <div className="rich-block-header">
        <span className="rich-block-label">
          {isComplete ? label : `${label} (streaming...)`}
        </span>
        <div className="rich-block-actions">
          <button
            type="button"
            className={`rich-block-btn ${showPreview && isComplete ? 'is-active' : ''}`}
            disabled={!isComplete}
            onClick={() => setShowPreview((prev) => !prev)}
          >
            {showPreview ? 'Code' : 'Preview'}
          </button>
          <button
            type="button"
            className="rich-block-btn"
            onClick={() => void copyBlockSource(code, setCopied)}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {showPreview && isComplete ? (
        <iframe
          className="rich-preview-frame"
          sandbox=""
          srcDoc={buildSandboxedPreviewSrcDoc(language, code, theme)}
          title={`${label} preview`}
        />
      ) : (
        <pre className="rich-block-code">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
