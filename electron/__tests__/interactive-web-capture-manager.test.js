const test = require('node:test');
const assert = require('node:assert/strict');
const { InteractiveWebCaptureManager } = require('../interactive-web-capture-manager');

// Mock MainWindow
const mockMainWindow = {
  isDestroyed() { return false; },
  focus() { this.focused = true; },
  focused: false
};

// Mock BrowserWindow for testing
class MockBrowserWindow {
  constructor(options) {
    MockBrowserWindow.lastOptions = options;
    MockBrowserWindow.instances.push(this);
    this.options = options;
    this.destroyed = false;
    this.visible = false;
    this.focused = false;
    this.eventListeners = {};
    
    this.webContents = {
      setWindowOpenHandler(handler) {
        this.windowOpenHandler = handler;
      },
      on: (event, callback) => {
        this.eventListeners[event] = callback;
      },
      executeJavaScript: async () => {
        return MockBrowserWindow.executeJavaScriptResult;
      },
      getURL() {
        return MockBrowserWindow.currentURL;
      }
    };
  }

  show() {
    this.visible = true;
  }

  on(event, callback) {
    this.eventListeners[event] = callback;
  }

  focus() {
    this.focused = true;
  }

  async loadURL(url) {
    MockBrowserWindow.currentURL = url;
    // Simulate finished load
    if (this.eventListeners['did-finish-load']) {
      this.eventListeners['did-finish-load']();
    }
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    this.destroyed = true;
    if (this.eventListeners['closed']) {
      this.eventListeners['closed']();
    }
  }

  close() {
    this.destroy();
  }
}

MockBrowserWindow.instances = [];
MockBrowserWindow.lastOptions = null;
MockBrowserWindow.executeJavaScriptResult = null;
MockBrowserWindow.currentURL = '';

test('InteractiveWebCaptureManager opens one visible window with persistent partition and reuses it', async () => {
  MockBrowserWindow.instances = [];
  MockBrowserWindow.executeJavaScriptResult = {
    html: '<html><body><article><h1>Success Title</h1><p>' + 'long content '.repeat(50) + '</p></article></body></html>',
    url: 'https://example.com/page',
    title: 'Success Page',
    description: 'Success description'
  };

  const manager = new InteractiveWebCaptureManager(mockMainWindow, {
    BrowserWindow: MockBrowserWindow
  });

  const result = await manager.capture('https://example.com/page');
  
  assert.equal(result.status, 'success');
  assert.equal(result.blockedReason, null);
  assert.equal(MockBrowserWindow.instances.length, 1);
  
  // Verify partition and visible options
  assert.equal(MockBrowserWindow.lastOptions.webPreferences.partition, 'persist:web-fetch-interactive');
  const win = MockBrowserWindow.instances[0];
  assert.equal(win.webContents.__promptCatcherAllowInternalNavigation, true);
  assert.equal(win.visible, true);
  assert.equal(win.focused, true);

  // Capture another page to verify reuse of window
  const result2 = await manager.capture('https://example.com/page2');
  assert.equal(result2.status, 'success');
  assert.equal(MockBrowserWindow.instances.length, 1); // Still 1 instance!
});

test('InteractiveWebCaptureManager returns cancelled if the window is closed before capture completes', async () => {
  MockBrowserWindow.instances = [];
  // Keep returning captcha to keep capture pending
  MockBrowserWindow.executeJavaScriptResult = {
    html: '<html><body>Please solve this captcha</body></html>',
    url: 'https://example.com/captcha',
    title: 'Captcha',
    description: ''
  };

  const manager = new InteractiveWebCaptureManager(mockMainWindow, {
    BrowserWindow: MockBrowserWindow
  });

  const capturePromise = manager.capture('https://example.com/captcha');

  // Simulate user closing the window
  const win = MockBrowserWindow.instances[0];
  win.close();

  try {
    await capturePromise;
    assert.fail('Should have been rejected');
  } catch (error) {
    assert.equal(error.status, 'failed');
    assert.equal(error.blockedReason, 'cancelled');
  }
});

test('InteractiveWebCaptureManager returns timeout if usable content does not appear within 5 minutes', async () => {
  MockBrowserWindow.instances = [];
  // Keep returning captcha to keep capture pending
  MockBrowserWindow.executeJavaScriptResult = {
    html: '<html><body>Please solve this captcha</body></html>',
    url: 'https://example.com/captcha',
    title: 'Captcha',
    description: ''
  };

  // We will override setTimeout to trigger immediately for testing
  const originalSetTimeout = global.setTimeout;
  global.setTimeout = (fn, delay) => {
    // Trigger immediately if it's the 5-minute timeout
    if (delay === 5 * 60 * 1000) {
      originalSetTimeout(fn, 10);
      return;
    }
    return originalSetTimeout(fn, delay);
  };

  const manager = new InteractiveWebCaptureManager(mockMainWindow, {
    BrowserWindow: MockBrowserWindow
  });

  try {
    await manager.capture('https://example.com/captcha');
    assert.fail('Should have timed out');
  } catch (error) {
    assert.equal(error.status, 'failed');
    assert.equal(error.blockedReason, 'timeout');
  } finally {
    global.setTimeout = originalSetTimeout;
  }
});

test('InteractiveWebCaptureManager resolves when snapshot.forceCapture is true', async () => {
  MockBrowserWindow.instances = [];
  MockBrowserWindow.executeJavaScriptResult = {
    html: '<html><body>Please solve this captcha</body></html>',
    url: 'https://example.com/captcha',
    title: 'Captcha',
    description: '',
    forceCapture: true
  };

  const manager = new InteractiveWebCaptureManager(mockMainWindow, {
    BrowserWindow: MockBrowserWindow
  });

  const result = await manager.capture('https://example.com/captcha');
  assert.equal(result.status, 'success');
  assert.equal(result.blockedReason, null);
});
