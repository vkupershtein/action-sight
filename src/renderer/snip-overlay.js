const overlayRoot = document.getElementById('overlayRoot');
const sourceImage = document.getElementById('sourceImage');
const selectionBox = document.getElementById('selectionBox');
const shadeTop = document.getElementById('shadeTop');
const shadeLeft = document.getElementById('shadeLeft');
const shadeRight = document.getElementById('shadeRight');
const shadeBottom = document.getElementById('shadeBottom');
const confirmBtn = document.getElementById('confirmBtn');
const cancelBtn = document.getElementById('cancelBtn');
const toolbar = document.getElementById('toolbar');

const params = new URLSearchParams(window.location.search);
const overlayToken = decodeURIComponent(params.get('token') || '');

const MIN_SIZE = 12;

let sourceReady = false;
let pointerMode = 'idle';
let activeHandle = '';
let dragStart = null;
let startRect = null;
let selectionRect = null;

/**
 * Normalize one rectangle with positive dimensions.
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function normalizeRect(rect) {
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
 * Clamp a value between lower and upper bounds.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Return viewport rectangle for current overlay.
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function getViewportRect() {
  return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
}

/**
 * Determine whether one point is inside the current selection.
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function isPointInSelection(x, y) {
  if (!selectionRect) return false;
  return (
    x >= selectionRect.x &&
    y >= selectionRect.y &&
    x <= selectionRect.x + selectionRect.width &&
    y <= selectionRect.y + selectionRect.height
  );
}

/**
 * Build one rectangle from drag anchors.
 * @param {number} startX
 * @param {number} startY
 * @param {number} currentX
 * @param {number} currentY
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function buildRectFromDrag(startX, startY, currentX, currentY) {
  return normalizeRect({
    x: startX,
    y: startY,
    width: currentX - startX,
    height: currentY - startY
  });
}

/**
 * Update selection box and shade masks from current selection state.
 * @returns {void}
 */
function renderSelection() {
  if (!selectionRect || selectionRect.width < 1 || selectionRect.height < 1) {
    selectionBox.hidden = true;
    shadeTop.style.display = 'none';
    shadeLeft.style.display = 'none';
    shadeRight.style.display = 'none';
    shadeBottom.style.display = 'none';
    confirmBtn.disabled = true;
    return;
  }

  selectionBox.hidden = false;
  selectionBox.style.left = `${selectionRect.x}px`;
  selectionBox.style.top = `${selectionRect.y}px`;
  selectionBox.style.width = `${selectionRect.width}px`;
  selectionBox.style.height = `${selectionRect.height}px`;

  const viewport = getViewportRect();
  const left = selectionRect.x;
  const top = selectionRect.y;
  const right = selectionRect.x + selectionRect.width;
  const bottom = selectionRect.y + selectionRect.height;

  shadeTop.style.display = 'block';
  shadeTop.style.left = '0px';
  shadeTop.style.top = '0px';
  shadeTop.style.width = `${viewport.width}px`;
  shadeTop.style.height = `${top}px`;

  shadeLeft.style.display = 'block';
  shadeLeft.style.left = '0px';
  shadeLeft.style.top = `${top}px`;
  shadeLeft.style.width = `${left}px`;
  shadeLeft.style.height = `${selectionRect.height}px`;

  shadeRight.style.display = 'block';
  shadeRight.style.left = `${right}px`;
  shadeRight.style.top = `${top}px`;
  shadeRight.style.width = `${Math.max(0, viewport.width - right)}px`;
  shadeRight.style.height = `${selectionRect.height}px`;

  shadeBottom.style.display = 'block';
  shadeBottom.style.left = '0px';
  shadeBottom.style.top = `${bottom}px`;
  shadeBottom.style.width = `${viewport.width}px`;
  shadeBottom.style.height = `${Math.max(0, viewport.height - bottom)}px`;

  confirmBtn.disabled = selectionRect.width < MIN_SIZE || selectionRect.height < MIN_SIZE;
}

/**
 * Create one constrained rectangle for move operation.
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {number} deltaX
 * @param {number} deltaY
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function moveRect(rect, deltaX, deltaY) {
  const viewport = getViewportRect();
  const maxX = viewport.width - rect.width;
  const maxY = viewport.height - rect.height;
  const nextX = clamp(rect.x + deltaX, 0, Math.max(0, maxX));
  const nextY = clamp(rect.y + deltaY, 0, Math.max(0, maxY));
  return { x: nextX, y: nextY, width: rect.width, height: rect.height };
}

/**
 * Create one constrained rectangle for resize operation.
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {string} handle
 * @param {number} deltaX
 * @param {number} deltaY
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function resizeRect(rect, handle, deltaX, deltaY) {
  const viewport = getViewportRect();
  const left = rect.x;
  const top = rect.y;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;

  let nextLeft = left;
  let nextTop = top;
  let nextRight = right;
  let nextBottom = bottom;

  if (handle === 'nw' || handle === 'sw') {
    nextLeft = clamp(left + deltaX, 0, right - MIN_SIZE);
  }
  if (handle === 'ne' || handle === 'se') {
    nextRight = clamp(right + deltaX, left + MIN_SIZE, viewport.width);
  }
  if (handle === 'nw' || handle === 'ne') {
    nextTop = clamp(top + deltaY, 0, bottom - MIN_SIZE);
  }
  if (handle === 'sw' || handle === 'se') {
    nextBottom = clamp(bottom + deltaY, top + MIN_SIZE, viewport.height);
  }

  return {
    x: nextLeft,
    y: nextTop,
    width: nextRight - nextLeft,
    height: nextBottom - nextTop
  };
}

/**
 * Read event-local pointer coordinates.
 * @param {MouseEvent} event
 * @returns {{x: number, y: number}}
 */
function getPointer(event) {
  return { x: event.clientX, y: event.clientY };
}

/**
 * Handle pointer press for draw/move/resize interaction.
 * @param {MouseEvent} event
 * @returns {void}
 */
function handleMouseDown(event) {
  if (!sourceReady) return;
  if (event.button !== 0) return;
  if (event.target?.closest?.('.toolbar')) return;

  const pointer = getPointer(event);
  const handle = event.target?.dataset?.handle || '';

  dragStart = pointer;
  startRect = selectionRect ? { ...selectionRect } : null;

  if (handle && selectionRect) {
    pointerMode = 'resizing';
    activeHandle = handle;
    return;
  }

  if (selectionRect && isPointInSelection(pointer.x, pointer.y)) {
    pointerMode = 'moving';
    activeHandle = '';
    return;
  }

  pointerMode = 'drawing';
  activeHandle = '';
  selectionRect = { x: pointer.x, y: pointer.y, width: 0, height: 0 };
  renderSelection();
}

/**
 * Keep toolbar interactions from propagating to selection handlers.
 * @param {Event} event
 * @returns {void}
 */
function stopToolbarPointerEvent(event) {
  event.stopPropagation();
}

/**
 * Handle pointer move for active interaction mode.
 * @param {MouseEvent} event
 * @returns {void}
 */
function handleMouseMove(event) {
  if (!sourceReady) return;
  if (pointerMode === 'idle' || !dragStart) return;

  const pointer = getPointer(event);

  if (pointerMode === 'drawing') {
    selectionRect = buildRectFromDrag(dragStart.x, dragStart.y, pointer.x, pointer.y);
    renderSelection();
    return;
  }

  if (!startRect) return;
  const deltaX = pointer.x - dragStart.x;
  const deltaY = pointer.y - dragStart.y;

  if (pointerMode === 'moving') {
    selectionRect = moveRect(startRect, deltaX, deltaY);
    renderSelection();
    return;
  }

  if (pointerMode === 'resizing') {
    selectionRect = resizeRect(startRect, activeHandle, deltaX, deltaY);
    renderSelection();
  }
}

/**
 * End current pointer interaction.
 * @returns {void}
 */
function handleMouseUp() {
  pointerMode = 'idle';
  activeHandle = '';
  dragStart = null;
  startRect = null;
}

/**
 * Convert current selection to cropped PNG data URL.
 * @returns {string}
 */
function buildCroppedDataUrl() {
  if (!selectionRect || !sourceImage) return '';
  if (!sourceImage.naturalWidth || !sourceImage.naturalHeight) return '';
  if (!sourceImage.clientWidth || !sourceImage.clientHeight) return '';

  const scaleX = sourceImage.naturalWidth / sourceImage.clientWidth;
  const scaleY = sourceImage.naturalHeight / sourceImage.clientHeight;
  const cropX = Math.round(selectionRect.x * scaleX);
  const cropY = Math.round(selectionRect.y * scaleY);
  const cropW = Math.max(1, Math.round(selectionRect.width * scaleX));
  const cropH = Math.max(1, Math.round(selectionRect.height * scaleY));

  const canvas = document.createElement('canvas');
  canvas.width = cropW;
  canvas.height = cropH;
  const context = canvas.getContext('2d');
  if (!context) return '';

  context.drawImage(sourceImage, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return canvas.toDataURL('image/png');
}

/**
 * Confirm and send selected screenshot back to main process.
 * @returns {void}
 */
function confirmSelection() {
  if (!overlayToken) return;
  if (!selectionRect || selectionRect.width < MIN_SIZE || selectionRect.height < MIN_SIZE) return;
  const imageDataUrl = buildCroppedDataUrl();
  if (!imageDataUrl) return;
  window.electronAPI.snipOverlayConfirm({ token: overlayToken, imageDataUrl });
}

/**
 * Cancel current selection flow.
 * @returns {void}
 */
function cancelSelection() {
  if (!overlayToken) return;
  window.electronAPI.snipOverlayCancel({ token: overlayToken });
}

/**
 * Handle keyboard shortcuts for confirm/cancel.
 * @param {KeyboardEvent} event
 * @returns {void}
 */
function handleKeyDown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    cancelSelection();
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    confirmSelection();
  }
}

/**
 * Initialize source image and interaction listeners.
 * @returns {void}
 */
function init() {
  confirmBtn.disabled = true;

  window.electronAPI.onSnipOverlaySource((payload) => {
    if (payload?.token !== overlayToken) return;
    const imageDataUrl = typeof payload?.imageDataUrl === 'string' ? payload.imageDataUrl : '';
    if (!imageDataUrl) return;
    sourceImage.src = imageDataUrl;
    sourceReady = true;
  });

  overlayRoot.addEventListener('mousedown', handleMouseDown);
  window.addEventListener('mousemove', handleMouseMove);
  window.addEventListener('mouseup', handleMouseUp);
  window.addEventListener('keydown', handleKeyDown);
  toolbar?.addEventListener('mousedown', stopToolbarPointerEvent);
  toolbar?.addEventListener('click', stopToolbarPointerEvent);
  confirmBtn.addEventListener('click', confirmSelection);
  cancelBtn.addEventListener('click', cancelSelection);
}

init();
