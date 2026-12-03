const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

/**
 * Load the compiled Preact tour geometry helpers.
 * @returns {object}
 */
function loadTourGeometry() {
  return require(path.join(__dirname, '../../dist/renderer-tests/renderer/stores/tour-geometry.js'));
}

test('tour-steps.json configuration exists and matches expected schema for 8 steps', () => {
  const jsonPath = path.join(__dirname, '../../src/renderer/config/tour-steps.json');
  assert.ok(fs.existsSync(jsonPath), 'tour-steps.json should exist');

  const rawData = fs.readFileSync(jsonPath, 'utf8');
  const steps = JSON.parse(rawData);

  assert.equal(Array.isArray(steps), true, 'tour-steps.json should contain an array of step objects');
  assert.equal(steps.length, 8, 'tour-steps.json should contain exactly 8 tour steps');

  for (const step of steps) {
    assert.ok(step.id, 'Step should have id');
    assert.ok(step.title, 'Step should have title');
    assert.ok(step.description, 'Step should have description');
    assert.ok(step.targetSelector, 'Step should have targetSelector');
    assert.ok(step.placement, 'Step should have placement');
  }
});

test('tour placement computes numeric coordinates for bottom and top preferences', () => {
  const { computeTooltipPosition } = loadTourGeometry();
  const viewport = { innerWidth: 1280, innerHeight: 800 };
  const targetRect = { top: 100, left: 100, right: 300, bottom: 200, width: 200, height: 100 };

  const posBottom = computeTooltipPosition(targetRect, viewport, null, 'bottom');
  assert.equal(typeof posBottom.top, 'number');
  assert.equal(typeof posBottom.left, 'number');

  const posTop = computeTooltipPosition(targetRect, viewport, null, 'top');
  assert.equal(typeof posTop.top, 'number');
  assert.equal(typeof posTop.left, 'number');
});

test('tour placement uses measured card height and flips away from viewport edges', () => {
  const { computeTooltipPosition } = loadTourGeometry();
  const viewport = { innerWidth: 900, innerHeight: 700 };
  const measured = { width: 400, height: 340 };
  const target = { top: 500, bottom: 530, left: 720, right: 850, height: 30, width: 130 };
  const position = computeTooltipPosition(target, viewport, measured, 'bottom');
  assert.equal(position.top, 146, 'Card should flip above the target using its real height');
  assert.equal(position.left, 484, 'Card should remain inside the right viewport edge');
});

test('tour clips highlights to scroll containers and rejects fully clipped targets', () => {
  const { getVisibleTargetRect } = loadTourGeometry();
  const viewport = { innerWidth: 900, innerHeight: 700 };
  const getStyle = () => ({ overflowX: 'hidden', overflowY: 'auto' });
  const parent = { parentElement: null, getBoundingClientRect: () => ({ left: 0, right: 250, top: 80, bottom: 450 }) };
  const element = { parentElement: parent, getBoundingClientRect: () => ({ left: 10, right: 240, top: 20, bottom: 500 }) };

  assert.deepEqual(
    getVisibleTargetRect(element, viewport, getStyle),
    { left: 10, right: 240, top: 80, bottom: 450, width: 230, height: 370 }
  );

  parent.getBoundingClientRect = () => ({ left: 0, right: 250, top: 520, bottom: 650 });
  assert.equal(getVisibleTargetRect(element, viewport, getStyle), null);
});

test('tour builds multi-target spotlight boxes and evenodd clip-path accurately', () => {
  const { buildSpotlightBoxes, buildSpotlightClipPath, getTourStepIconNumber } = loadTourGeometry();
  const viewport = { innerWidth: 900, innerHeight: 700 };
  const rects = [
    { left: 100, right: 200, top: 30, bottom: 60, width: 100, height: 30 },
    { left: 500, right: 800, top: 650, bottom: 680, width: 300, height: 30 }
  ];

  const boxes = buildSpotlightBoxes(rects, 6, viewport);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].left, 94);
  assert.equal(boxes[1].top, 644);

  const clipPath = buildSpotlightClipPath(boxes, viewport);
  assert.match(clipPath, /^path\(evenodd, "M0 0H900V700H0Z /);
  assert.equal(getTourStepIconNumber('settings'), 8);
  assert.equal(getTourStepIconNumber('unknown'), 1);
});
