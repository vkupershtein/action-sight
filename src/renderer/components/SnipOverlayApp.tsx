import type { JSX } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  buildRectFromDrag,
  computeCropRegion,
  computeShadeRects,
  isPointInSelection,
  moveRect,
  resizeRect,
  SNIP_MIN_SIZE,
  type SnipHandle,
  type SnipRect
} from '../stores/snip-geometry';

export interface SnipOverlayAppProps {
  overlayToken: string;
}

type PointerMode = 'idle' | 'drawing' | 'moving' | 'resizing';

/**
 * Render the interactive screenshot snipping overlay with draw, move, resize, and PNG crop confirm.
 * @param {SnipOverlayAppProps} props - Overlay session token.
 * @returns {JSX.Element}
 */
export function SnipOverlayApp({ overlayToken }: SnipOverlayAppProps): JSX.Element {
  const [sourceSrc, setSourceSrc] = useState('');
  const [selectionRect, setSelectionRect] = useState<SnipRect | null>(null);

  const sourceImageRef = useRef<HTMLImageElement>(null);
  const sourceReadyRef = useRef(false);
  const pointerModeRef = useRef<PointerMode>('idle');
  const activeHandleRef = useRef<SnipHandle | ''>('');
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const startRectRef = useRef<SnipRect | null>(null);
  const selectionRef = useRef<SnipRect | null>(null);

  const updateSelection = useCallback((next: SnipRect | null) => {
    selectionRef.current = next;
    setSelectionRect(next);
  }, []);

  const cancelSelection = useCallback(() => {
    if (!overlayToken) return;
    window.electronAPI?.snipOverlayCancel?.({ token: overlayToken });
  }, [overlayToken]);

  const confirmSelection = useCallback(() => {
    const rect = selectionRef.current;
    const img = sourceImageRef.current;
    if (!overlayToken || !rect || rect.width < SNIP_MIN_SIZE || rect.height < SNIP_MIN_SIZE) {
      return;
    }
    if (!img || !img.naturalWidth || !img.naturalHeight || !img.clientWidth || !img.clientHeight) {
      return;
    }
    const crop = computeCropRegion(
      rect,
      { width: img.clientWidth, height: img.clientHeight },
      { width: img.naturalWidth, height: img.naturalHeight }
    );
    const canvas = document.createElement('canvas');
    canvas.width = crop.width;
    canvas.height = crop.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
    const imageDataUrl = canvas.toDataURL('image/png');
    if (!imageDataUrl) return;
    window.electronAPI?.snipOverlayConfirm?.({ token: overlayToken, imageDataUrl });
  }, [overlayToken]);

  useLayoutEffect(() => {
    window.electronAPI?.onSnipOverlaySource?.((payload) => {
      if (payload?.token !== overlayToken) return;
      const imageDataUrl = typeof payload?.imageDataUrl === 'string' ? payload.imageDataUrl : '';
      if (!imageDataUrl) return;
      sourceReadyRef.current = true;
      setSourceSrc(imageDataUrl);
    });
  }, [overlayToken]);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent): void => {
      if (!sourceReadyRef.current || pointerModeRef.current === 'idle' || !dragStartRef.current) {
        return;
      }
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      if (pointerModeRef.current === 'drawing') {
        updateSelection(
          buildRectFromDrag(dragStartRef.current.x, dragStartRef.current.y, event.clientX, event.clientY)
        );
        return;
      }
      if (!startRectRef.current) return;
      const deltaX = event.clientX - dragStartRef.current.x;
      const deltaY = event.clientY - dragStartRef.current.y;
      if (pointerModeRef.current === 'moving') {
        updateSelection(moveRect(startRectRef.current, deltaX, deltaY, viewport));
        return;
      }
      if (pointerModeRef.current === 'resizing' && activeHandleRef.current) {
        updateSelection(resizeRect(startRectRef.current, activeHandleRef.current, deltaX, deltaY, viewport));
      }
    };

    const handleMouseUp = (): void => {
      pointerModeRef.current = 'idle';
      activeHandleRef.current = '';
      dragStartRef.current = null;
      startRectRef.current = null;
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelSelection();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        confirmSelection();
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [updateSelection, cancelSelection, confirmSelection]);

  const handleMouseDown = (event: MouseEvent): void => {
    if (!sourceReadyRef.current || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('.toolbar')) return;

    const pointer = { x: event.clientX, y: event.clientY };
    const handle = (target?.dataset?.handle || '') as SnipHandle | '';
    const current = selectionRef.current;

    dragStartRef.current = pointer;
    startRectRef.current = current ? { ...current } : null;

    if (handle && current) {
      pointerModeRef.current = 'resizing';
      activeHandleRef.current = handle;
      return;
    }

    if (current && isPointInSelection(current, pointer.x, pointer.y)) {
      pointerModeRef.current = 'moving';
      activeHandleRef.current = '';
      return;
    }

    pointerModeRef.current = 'drawing';
    activeHandleRef.current = '';
    updateSelection({ x: pointer.x, y: pointer.y, width: 0, height: 0 });
  };

  const hasVisibleSelection = Boolean(selectionRect && selectionRect.width >= 1 && selectionRect.height >= 1);
  const canConfirm = Boolean(
    selectionRect && selectionRect.width >= SNIP_MIN_SIZE && selectionRect.height >= SNIP_MIN_SIZE
  );
  const shades = hasVisibleSelection && selectionRect
    ? computeShadeRects(selectionRect, { width: window.innerWidth, height: window.innerHeight })
    : null;

  return (
    <div id="overlayRoot" className="overlay-root" onMouseDown={handleMouseDown}>
      <img
        ref={sourceImageRef}
        id="sourceImage"
        className="source-image"
        src={sourceSrc || undefined}
        alt="Screen capture"
      />
      <div
        id="shadeTop"
        className="shade"
        style={shades ? {
          display: 'block',
          left: `${shades.top.x}px`,
          top: `${shades.top.y}px`,
          width: `${shades.top.width}px`,
          height: `${shades.top.height}px`
        } : { display: 'none' }}
      />
      <div
        id="shadeLeft"
        className="shade"
        style={shades ? {
          display: 'block',
          left: `${shades.left.x}px`,
          top: `${shades.left.y}px`,
          width: `${shades.left.width}px`,
          height: `${shades.left.height}px`
        } : { display: 'none' }}
      />
      <div
        id="shadeRight"
        className="shade"
        style={shades ? {
          display: 'block',
          left: `${shades.right.x}px`,
          top: `${shades.right.y}px`,
          width: `${shades.right.width}px`,
          height: `${shades.right.height}px`
        } : { display: 'none' }}
      />
      <div
        id="shadeBottom"
        className="shade"
        style={shades ? {
          display: 'block',
          left: `${shades.bottom.x}px`,
          top: `${shades.bottom.y}px`,
          width: `${shades.bottom.width}px`,
          height: `${shades.bottom.height}px`
        } : { display: 'none' }}
      />

      <div
        id="selectionBox"
        className="selection-box"
        hidden={!hasVisibleSelection}
        style={hasVisibleSelection && selectionRect ? {
          left: `${selectionRect.x}px`,
          top: `${selectionRect.y}px`,
          width: `${selectionRect.width}px`,
          height: `${selectionRect.height}px`
        } : undefined}
      >
        <div className="handle handle-nw" data-handle="nw" />
        <div className="handle handle-ne" data-handle="ne" />
        <div className="handle handle-sw" data-handle="sw" />
        <div className="handle handle-se" data-handle="se" />
      </div>

      <div
        id="toolbar"
        className="toolbar"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <span className="toolbar-hint">Drag to select. Move/resize selection, then Enter to confirm.</span>
        <button
          id="confirmBtn"
          className="toolbar-btn toolbar-btn-primary"
          type="button"
          disabled={!canConfirm}
          onClick={confirmSelection}
        >
          Confirm
        </button>
        <button
          id="cancelBtn"
          className="toolbar-btn"
          type="button"
          onClick={cancelSelection}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
