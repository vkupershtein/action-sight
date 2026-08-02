const test = require('node:test');
const assert = require('node:assert/strict');

const electronPath = require.resolve('electron');
const externalLinkHandlerPath = require.resolve('../external-link-handler');

const shellOpenExternalCalls = [];

require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: {
    shell: {
      openExternal: async (url) => {
        shellOpenExternalCalls.push(url);
      }
    }
  }
};

delete require.cache[externalLinkHandlerPath];
const {
  attachExternalNavigationGuards,
  markWebContentsForInternalNavigation
} = require('../external-link-handler');

/**
 * Build one mock webContents instance with event capture helpers.
 * @returns {object}
 */
function createMockWebContents() {
  const listeners = new Map();

  return {
    setWindowOpenHandler(handler) {
      this.windowOpenHandler = handler;
    },
    on(eventName, handler) {
      listeners.set(eventName, handler);
    },
    emit(eventName, ...args) {
      const handler = listeners.get(eventName);
      if (typeof handler === 'function') {
        return handler(...args);
      }
      return undefined;
    }
  };
}

/**
 * Wait one turn so fire-and-forget async handlers can settle.
 * @returns {Promise<void>}
 */
async function flushAsyncWork() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('attachExternalNavigationGuards opens trusted top-level navigations externally by default', async () => {
  shellOpenExternalCalls.length = 0;
  const webContents = createMockWebContents();
  attachExternalNavigationGuards(webContents);

  let prevented = false;
  webContents.emit('will-navigate', {
    preventDefault() {
      prevented = true;
    }
  }, 'https://example.com/path');

  await flushAsyncWork();

  assert.equal(prevented, true);
  assert.deepEqual(shellOpenExternalCalls, ['https://example.com/path']);
});

test('attachExternalNavigationGuards skips external browser opening for internal-navigation webContents', async () => {
  shellOpenExternalCalls.length = 0;
  const webContents = createMockWebContents();
  markWebContentsForInternalNavigation(webContents);
  attachExternalNavigationGuards(webContents);

  let prevented = false;
  webContents.emit('will-navigate', {
    preventDefault() {
      prevented = true;
    }
  }, 'https://example.com/challenge');

  const popupResult = webContents.windowOpenHandler({ url: 'https://example.com/popup' });
  await flushAsyncWork();

  assert.equal(prevented, false);
  assert.deepEqual(popupResult, { action: 'deny' });
  assert.deepEqual(shellOpenExternalCalls, []);
});
