export interface TourStep {
  id: string;
  targetSelector: string;
  title: string;
  icon?: string;
  description: string;
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'auto';
  padding?: number;
  preHook?: string;
}

export interface TourRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface TourViewport {
  innerWidth: number;
  innerHeight: number;
}

export interface TourSize {
  width: number;
  height: number;
}

export interface TourPosition {
  top: number;
  left: number;
}

export interface TourElementLike {
  getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width?: number; height?: number };
  parentElement?: TourElementLike | null;
}

const TOUR_ICON_NUMBERS: Record<string, number> = {
  rocket: 1,
  'new-action': 2,
  reasoning: 3,
  status: 4,
  details: 5,
  chat: 6,
  composer: 7,
  settings: 8
};

/**
 * Resolve the exported SVG step icon index for a tour step icon key.
 * @param {string | undefined} iconKey - Icon name from tour-steps.json.
 * @returns {number}
 */
export function getTourStepIconNumber(iconKey?: string): number {
  return (iconKey && TOUR_ICON_NUMBERS[iconKey]) || 1;
}

/**
 * Clip a target element's bounding rect against the viewport and any scrolling/clipping ancestors.
 * @param {TourElementLike} element - Target element.
 * @param {TourViewport} viewport - Current viewport dimensions.
 * @param {(el: TourElementLike) => { overflowX: string; overflowY: string } | null} getStyle - Computed style reader.
 * @returns {TourRect | null}
 */
export function getVisibleTargetRect(
  element: TourElementLike,
  viewport: TourViewport,
  getStyle?: (el: TourElementLike) => { overflowX: string; overflowY: string } | null
): TourRect | null {
  const source = element.getBoundingClientRect();
  let left = Math.max(0, source.left);
  let top = Math.max(0, source.top);
  let right = Math.min(viewport.innerWidth, source.right);
  let bottom = Math.min(viewport.innerHeight, source.bottom);

  for (let ancestor = element.parentElement ?? null; ancestor; ancestor = ancestor.parentElement ?? null) {
    const style = getStyle ? getStyle(ancestor) : null;
    if (!style) continue;
    const bounds = ancestor.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
    }
    if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
  }

  if (right <= left || bottom <= top) {
    return null;
  }

  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top
  };
}

/**
 * Expand visible target rects by step padding and clamp them inside the viewport.
 * @param {TourRect[]} rects - Visible target rectangles.
 * @param {number} padding - Highlight padding in pixels.
 * @param {TourViewport} viewport - Current viewport dimensions.
 * @returns {TourRect[]}
 */
export function buildSpotlightBoxes(
  rects: TourRect[],
  padding: number,
  viewport: TourViewport
): TourRect[] {
  return rects.map((rect) => {
    const left = Math.max(0, rect.left - padding);
    const top = Math.max(0, rect.top - padding);
    const right = Math.min(viewport.innerWidth, rect.right + padding);
    const bottom = Math.min(viewport.innerHeight, rect.bottom + padding);
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top
    };
  });
}

/**
 * Build the CSS evenodd clip-path string that cuts spotlight holes out of the dimmed overlay.
 * @param {TourRect[]} boxes - Clamped spotlight boxes.
 * @param {TourViewport} viewport - Current viewport dimensions.
 * @returns {string}
 */
export function buildSpotlightClipPath(boxes: TourRect[], viewport: TourViewport): string {
  const holes = boxes
    .map((box) => `M${box.left} ${box.top}H${box.right}V${box.bottom}H${box.left}Z`)
    .join(' ');
  return `path(evenodd, "M0 0H${viewport.innerWidth}V${viewport.innerHeight}H0Z ${holes}")`;
}

/**
 * Compute viewport-clamped tooltip card coordinates beside a target, flipping when needed.
 * @param {TourRect} rect - Anchor spotlight rectangle.
 * @param {TourViewport} viewport - Current viewport dimensions.
 * @param {TourSize | null} measured - Measured tooltip card size.
 * @param {string} [preference] - Preferred side ('top' | 'bottom' | 'left' | 'right' | 'auto').
 * @returns {TourPosition}
 */
export function computeTooltipPosition(
  rect: TourRect,
  viewport: TourViewport,
  measured?: TourSize | null,
  preference = 'auto'
): TourPosition {
  const width = measured?.width || Math.min(400, viewport.innerWidth - 32);
  const height = measured?.height || 220;
  const gap = 14;

  const positions: Record<'bottom' | 'top' | 'right' | 'left', TourPosition> = {
    bottom: { top: rect.bottom + gap, left: rect.left },
    top: { top: rect.top - height - gap, left: rect.left },
    right: { top: rect.top + (rect.height - height) / 2, left: rect.right + gap },
    left: { top: rect.top + (rect.height - height) / 2, left: rect.left - width - gap }
  };

  const fits: Record<'bottom' | 'top' | 'right' | 'left', boolean> = {
    bottom: rect.bottom + gap + height <= viewport.innerHeight - 16,
    top: rect.top - gap - height >= 16,
    right: rect.right + gap + width <= viewport.innerWidth - 16,
    left: rect.left - gap - width >= 16
  };

  const opposite: Record<string, 'bottom' | 'top' | 'right' | 'left'> = {
    bottom: 'top',
    top: 'bottom',
    right: 'left',
    left: 'right'
  };

  const candidates = [preference, opposite[preference], 'bottom', 'top', 'right', 'left'] as Array<
    'bottom' | 'top' | 'right' | 'left'
  >;
  const chosen = candidates.find((side) => side && fits[side])
    || (preference in positions ? (preference as 'bottom' | 'top' | 'right' | 'left') : 'bottom');
  const position = positions[chosen];

  return {
    top: Math.max(16, Math.min(position.top, viewport.innerHeight - height - 16)),
    left: Math.max(16, Math.min(position.left, viewport.innerWidth - width - 16))
  };
}
