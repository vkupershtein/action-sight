const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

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

test('UITourRunner instantiates and computes popover positions correctly', async () => {
  const runnerModulePath = path.join(__dirname, '../../src/renderer/modules/main-window/ui-tour-runner.js');
  const { UITourRunner } = await import(`file:///${runnerModulePath.replace(/\\/g, '/')}`);

  const mockDoc = {
    createElement: (tag) => {
      return {
        tagName: tag.toUpperCase(),
        className: '',
        style: {},
        innerHTML: '',
        onclick: null,
        appendChild: () => {},
        remove: () => {}
      };
    },
    body: {
      appendChild: () => {}
    },
    getElementById: () => null,
    querySelector: () => null
  };

  const runner = new UITourRunner(mockDoc);
  assert.ok(runner, 'UITourRunner should be instantiated');

  const targetRect = { top: 100, left: 100, right: 300, bottom: 200, width: 200, height: 100 };
  const posBottom = runner.computeTooltipPosition(targetRect, 'bottom');
  assert.equal(typeof posBottom.top, 'number');
  assert.equal(typeof posBottom.left, 'number');

  const posTop = runner.computeTooltipPosition(targetRect, 'top');
  assert.equal(typeof posTop.top, 'number');
  assert.equal(typeof posTop.left, 'number');
});

/** Load the tour module using its renderer module boundary. */
async function loadRunner() {
  const modulePath = path.join(__dirname, '../../src/renderer/modules/main-window/ui-tour-runner.js');
  return import(`file:///${modulePath.replace(/\\/g, '/')}`);
}

test('tour placement uses measured card height and flips away from viewport edges', async () => {
  const { UITourRunner } = await loadRunner();
  const runner = new UITourRunner({ defaultView: { innerWidth: 900, innerHeight: 700 } });
  runner.tooltipEl = { getBoundingClientRect: () => ({ width: 400, height: 340 }) };
  const target = { top: 500, bottom: 530, left: 720, right: 850, height: 30, width: 130 };
  const position = runner.computeTooltipPosition(target, 'bottom');
  assert.equal(position.top, 146, 'Card should flip above the target using its real height');
  assert.equal(position.left, 484, 'Card should remain inside the right viewport edge');
});

test('tour clips highlights to scroll containers and rejects fully clipped targets', async () => {
  const { UITourRunner } = await loadRunner();
  const runner = new UITourRunner({ defaultView: {
    innerWidth: 900,
    innerHeight: 700,
    getComputedStyle: () => ({ overflowX: 'hidden', overflowY: 'auto' })
  } });
  const parent = { parentElement: null, getBoundingClientRect: () => ({ left: 0, right: 250, top: 80, bottom: 450 }) };
  const element = { parentElement: parent, getBoundingClientRect: () => ({ left: 10, right: 240, top: 20, bottom: 500 }) };
  assert.deepEqual(runner._getVisibleRect(element), { left: 10, right: 240, top: 80, bottom: 450, width: 230, height: 370 });
  parent.getBoundingClientRect = () => ({ left: 0, right: 250, top: 520, bottom: 650 });
  assert.equal(runner._getVisibleRect(element), null);
});

test('tour tracks separate targets as they move without inventing missing highlights', async () => {
  const { UITourRunner } = await loadRunner();
  let offset = 0;
  const elements = [
    { getBoundingClientRect: () => ({ left: 100 + offset, right: 200 + offset, top: 30, bottom: 60, width: 100, height: 30 }), getClientRects: () => [1] },
    { getBoundingClientRect: () => ({ left: 500, right: 800, top: 650, bottom: 680, width: 300, height: 30 }), getClientRects: () => [1] }
  ];
  const runner = new UITourRunner({
    defaultView: { innerWidth: 900, innerHeight: 700 },
    querySelectorAll: () => elements,
    createElement: () => ({ style: {} }),
    body: { appendChild: () => {} }
  });
  runner.tourSteps = [{ targetSelector: '#shortcut, #status', padding: 6 }];
  runner.overlayEl = { style: {} };
  runner.tooltipEl = { style: {}, getBoundingClientRect: () => ({ width: 400, height: 220 }) };
  runner._positionStep();
  assert.equal(runner.boxes.length, 2);
  assert.equal(runner.boxes[0].style.left, '94px');
  assert.equal(runner.boxes[1].style.top, '644px');
  offset = 80;
  runner._positionStep();
  assert.equal(runner.boxes[0].style.left, '174px');
  elements.length = 0;
  runner._positionStep();
  assert.ok(runner.boxes.every((box) => box.hidden));
});

test('tour reveals panels via controls and restores state and animation resources on exit', async () => {
  const { UITourRunner } = await loadRunner();
  const sidebar = { dataset: { collapsed: 'true' } };
  const context = { dataset: { collapsed: 'true' } };
  const controls = {
    leftRail: sidebar,
    templateContextPanel: context,
    sidebarCollapseToggle: { click: () => { sidebar.dataset.collapsed = sidebar.dataset.collapsed === 'true' ? 'false' : 'true'; } },
    templateContextToggleBtn: { click: () => { context.dataset.collapsed = context.dataset.collapsed === 'true' ? 'false' : 'true'; } }
  };
  let cancelled = null;
  let completed = 0;
  const runner = new UITourRunner({
    getElementById: (id) => controls[id],
    defaultView: { cancelAnimationFrame: (id) => { cancelled = id; } }
  });
  runner.initialLayout = { sidebar: 'true', context: 'true' };
  runner.animationFrame = 42;
  runner.onCompleteCallback = () => { completed += 1; };
  runner.executePreHook('reveal-sidebar');
  runner.executePreHook('expand-context');
  assert.equal(sidebar.dataset.collapsed, 'false');
  assert.equal(context.dataset.collapsed, 'false');
  runner.stop();
  runner.stop();
  assert.equal(sidebar.dataset.collapsed, 'true');
  assert.equal(context.dataset.collapsed, 'true');
  assert.equal(cancelled, 42);
  assert.equal(completed, 1);
});
