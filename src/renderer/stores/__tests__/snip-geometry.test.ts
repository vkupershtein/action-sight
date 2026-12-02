import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRectFromDrag,
  computeCropRegion,
  computeShadeRects,
  isPointInSelection,
  moveRect,
  resizeRect,
  SNIP_MIN_SIZE
} from '../snip-geometry';

describe('SnipGeometry', () => {
  it('normalizes reverse drags and checks point containment', () => {
    const rect = buildRectFromDrag(200, 150, 80, 50);
    assert.deepEqual(rect, { x: 80, y: 50, width: 120, height: 100 });
    assert.equal(isPointInSelection(rect, 100, 100), true);
    assert.equal(isPointInSelection(rect, 79, 100), false);
    assert.equal(isPointInSelection(null, 100, 100), false);
  });

  it('clamps move operations within viewport bounds', () => {
    const viewport = { width: 800, height: 600 };
    const start = { x: 100, y: 100, width: 200, height: 150 };
    assert.deepEqual(moveRect(start, -250, -300, viewport), { x: 0, y: 0, width: 200, height: 150 });
    assert.deepEqual(moveRect(start, 900, 900, viewport), { x: 600, y: 450, width: 200, height: 150 });
  });

  it('enforces minimum size and viewport bounds across corner resize handles', () => {
    const viewport = { width: 800, height: 600 };
    const start = { x: 100, y: 100, width: 200, height: 150 };

    const nw = resizeRect(start, 'nw', 500, 500, viewport);
    assert.equal(nw.width, SNIP_MIN_SIZE);
    assert.equal(nw.height, SNIP_MIN_SIZE);
    assert.equal(nw.x, 300 - SNIP_MIN_SIZE);
    assert.equal(nw.y, 250 - SNIP_MIN_SIZE);

    const se = resizeRect(start, 'se', 1000, 1000, viewport);
    assert.deepEqual(se, { x: 100, y: 100, width: 700, height: 500 });
  });

  it('computes surrounding shade masks and HiDPI crop regions accurately', () => {
    const viewport = { width: 1000, height: 500 };
    const rect = { x: 100, y: 50, width: 200, height: 100 };
    const shades = computeShadeRects(rect, viewport);
    assert.deepEqual(shades.top, { x: 0, y: 0, width: 1000, height: 50 });
    assert.deepEqual(shades.left, { x: 0, y: 50, width: 100, height: 100 });
    assert.deepEqual(shades.right, { x: 300, y: 50, width: 700, height: 100 });
    assert.deepEqual(shades.bottom, { x: 0, y: 150, width: 1000, height: 350 });

    const crop = computeCropRegion(rect, { width: 1000, height: 500 }, { width: 2000, height: 1000 });
    assert.deepEqual(crop, { x: 200, y: 100, width: 400, height: 200 });
  });
});
