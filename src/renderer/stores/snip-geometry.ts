export interface SnipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnipViewport {
  width: number;
  height: number;
}

export type SnipHandle = 'nw' | 'ne' | 'sw' | 'se';

export interface ShadeRects {
  top: SnipRect;
  left: SnipRect;
  right: SnipRect;
  bottom: SnipRect;
}

export const SNIP_MIN_SIZE = 12;

/**
 * Clamp a numeric value between inclusive lower and upper bounds.
 * @param {number} value - Input value.
 * @param {number} min - Lower bound.
 * @param {number} max - Upper bound.
 * @returns {number}
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Normalize a rectangle so width and height are non-negative.
 * @param {SnipRect} rect - Raw rectangle.
 * @returns {SnipRect}
 */
export function normalizeRect(rect: SnipRect): SnipRect {
  let { x, y, width, height } = rect;
  if (width < 0) {
    x += width;
    width = Math.abs(width);
  }
  if (height < 0) {
    y += height;
    height = Math.abs(height);
  }
  return { x, y, width, height };
}

/**
 * Check whether one pointer coordinate lies inside the selection rectangle.
 * @param {SnipRect | null} rect - Active selection rectangle.
 * @param {number} x - Pointer X coordinate.
 * @param {number} y - Pointer Y coordinate.
 * @returns {boolean}
 */
export function isPointInSelection(rect: SnipRect | null, x: number, y: number): boolean {
  if (!rect) {
    return false;
  }
  return (
    x >= rect.x
    && y >= rect.y
    && x <= rect.x + rect.width
    && y <= rect.y + rect.height
  );
}

/**
 * Build a normalized selection rectangle from pointer drag start and current anchors.
 * @param {number} startX - Drag start X.
 * @param {number} startY - Drag start Y.
 * @param {number} currentX - Current pointer X.
 * @param {number} currentY - Current pointer Y.
 * @returns {SnipRect}
 */
export function buildRectFromDrag(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number
): SnipRect {
  return normalizeRect({
    x: startX,
    y: startY,
    width: currentX - startX,
    height: currentY - startY
  });
}

/**
 * Translate a selection rectangle while keeping it strictly within viewport bounds.
 * @param {SnipRect} rect - Starting selection rectangle.
 * @param {number} deltaX - Horizontal drag offset.
 * @param {number} deltaY - Vertical drag offset.
 * @param {SnipViewport} viewport - Overlay viewport dimensions.
 * @returns {SnipRect}
 */
export function moveRect(
  rect: SnipRect,
  deltaX: number,
  deltaY: number,
  viewport: SnipViewport
): SnipRect {
  const maxX = Math.max(0, viewport.width - rect.width);
  const maxY = Math.max(0, viewport.height - rect.height);
  return {
    x: clamp(rect.x + deltaX, 0, maxX),
    y: clamp(rect.y + deltaY, 0, maxY),
    width: rect.width,
    height: rect.height
  };
}

/**
 * Resize a selection rectangle from one corner handle with viewport and minimum-size clamping.
 * @param {SnipRect} rect - Starting selection rectangle.
 * @param {SnipHandle} handle - Active corner handle.
 * @param {number} deltaX - Horizontal drag offset.
 * @param {number} deltaY - Vertical drag offset.
 * @param {SnipViewport} viewport - Overlay viewport dimensions.
 * @param {number} [minSize] - Minimum selection dimension in pixels.
 * @returns {SnipRect}
 */
export function resizeRect(
  rect: SnipRect,
  handle: SnipHandle,
  deltaX: number,
  deltaY: number,
  viewport: SnipViewport,
  minSize = SNIP_MIN_SIZE
): SnipRect {
  const left = rect.x;
  const top = rect.y;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;

  let nextLeft = left;
  let nextTop = top;
  let nextRight = right;
  let nextBottom = bottom;

  if (handle === 'nw' || handle === 'sw') {
    nextLeft = clamp(left + deltaX, 0, right - minSize);
  }
  if (handle === 'ne' || handle === 'se') {
    nextRight = clamp(right + deltaX, left + minSize, viewport.width);
  }
  if (handle === 'nw' || handle === 'ne') {
    nextTop = clamp(top + deltaY, 0, bottom - minSize);
  }
  if (handle === 'sw' || handle === 'se') {
    nextBottom = clamp(bottom + deltaY, top + minSize, viewport.height);
  }

  return {
    x: nextLeft,
    y: nextTop,
    width: nextRight - nextLeft,
    height: nextBottom - nextTop
  };
}

/**
 * Compute the four dimmed shade masks surrounding an active selection rectangle.
 * @param {SnipRect} rect - Active selection rectangle.
 * @param {SnipViewport} viewport - Overlay viewport dimensions.
 * @returns {ShadeRects}
 */
export function computeShadeRects(rect: SnipRect, viewport: SnipViewport): ShadeRects {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return {
    top: { x: 0, y: 0, width: viewport.width, height: rect.y },
    left: { x: 0, y: rect.y, width: rect.x, height: rect.height },
    right: { x: right, y: rect.y, width: Math.max(0, viewport.width - right), height: rect.height },
    bottom: { x: 0, y: bottom, width: viewport.width, height: Math.max(0, viewport.height - bottom) }
  };
}

/**
 * Map a CSS-pixel selection rectangle to natural image pixel crop coordinates.
 * @param {SnipRect} rect - Selection rectangle in CSS pixels.
 * @param {SnipViewport} clientSize - Rendered image CSS size.
 * @param {SnipViewport} naturalSize - Underlying source image pixel dimensions.
 * @returns {SnipRect}
 */
export function computeCropRegion(
  rect: SnipRect,
  clientSize: SnipViewport,
  naturalSize: SnipViewport
): SnipRect {
  const scaleX = naturalSize.width / clientSize.width;
  const scaleY = naturalSize.height / clientSize.height;
  return {
    x: Math.round(rect.x * scaleX),
    y: Math.round(rect.y * scaleY),
    width: Math.max(1, Math.round(rect.width * scaleX)),
    height: Math.max(1, Math.round(rect.height * scaleY))
  };
}
