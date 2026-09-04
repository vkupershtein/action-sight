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
      const listeners = {};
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
