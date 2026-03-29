const test = require('node:test');
const assert = require('node:assert/strict');
const { rankHealthyModels } = require('../openrouter-free-probe');

test('larger context wins over faster latency', () => {
  const results = [
    { model: 'provider/large-context', success: true, latencyMs: 420 },
    { model: 'provider/small-context', success: true, latencyMs: 110 }
  ];
  const metadataByModel = {
    'provider/large-context': { contextLength: 200000, created: 100 },
    'provider/small-context': { contextLength: 32000, created: 100 }
  };

  const ranked = rankHealthyModels(results, metadataByModel);
  assert.equal(ranked[0]?.model, 'provider/large-context');
});

test('latency wins when context length is equal', () => {
  const results = [
    { model: 'provider/model-a', success: true, latencyMs: 380 },
    { model: 'provider/model-b', success: true, latencyMs: 150 }
  ];
  const metadataByModel = {
    'provider/model-a': { contextLength: 131072, created: 100 },
    'provider/model-b': { contextLength: 131072, created: 100 }
  };

  const ranked = rankHealthyModels(results, metadataByModel);
  assert.equal(ranked[0]?.model, 'provider/model-b');
});

test('created timestamp wins when context and latency tie', () => {
  const results = [
    { model: 'provider/older', success: true, latencyMs: 210 },
    { model: 'provider/newer', success: true, latencyMs: 210 }
  ];
  const metadataByModel = {
    'provider/older': { contextLength: 64000, created: 1710000000 },
    'provider/newer': { contextLength: 64000, created: 1720000000 }
  };

  const ranked = rankHealthyModels(results, metadataByModel);
  assert.equal(ranked[0]?.model, 'provider/newer');
});

test('model id is stable lexical tie-break when all other fields tie', () => {
  const results = [
    { model: 'provider/model-b', success: true, latencyMs: 200 },
    { model: 'provider/model-a', success: true, latencyMs: 200 }
  ];
  const metadataByModel = {
    'provider/model-a': { contextLength: 16000, created: 1700000000 },
    'provider/model-b': { contextLength: 16000, created: 1700000000 }
  };

  const ranked = rankHealthyModels(results, metadataByModel);
  assert.equal(ranked[0]?.model, 'provider/model-a');
});
