const { markWebContentsForInternalNavigation } = require('./external-link-handler');
const { isUrlAllowedForWebFetch, buildPageSnapshotScript, extractReadableDocument, classifyPage, saveDebugWebCapture } = require('./web-page-extractor');

class InteractiveWebCaptureManager {
  /**
   * @param {any} mainWindow - Reference to the main BrowserWindow instance
   * @param {object} [deps] - Dependency overrides
   */
  constructor(mainWindow, deps = {}) {
    this.mainWindow = mainWindow;
    this.window = null;
    this.activeCapture = null;
    this.BrowserWindowClass = deps.BrowserWindow || null;
  }

  /**
   * Ensure the interactive BrowserWindow exists and is configured.
   */
  ensureWindowExists() {
    if (this.window && !this.window.isDestroyed()) {
      return;
    }

    const BrowserWindowClass = this.BrowserWindowClass || require('electron').BrowserWindow;
    
    // The interactive browser window should be a normal visible browser window with standard controls, 
    // not a hidden or frameless utility window.
    this.window = new BrowserWindowClass({
      show: false,
      width: 1024,
      height: 768,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'persist:web-fetch-interactive'
      }
    });

    const session = this.window.webContents.session;
    if (session) {
      session.setPermissionCheckHandler((webContents, permission) => {
        if (permission === 'web-authn' || permission === 'bluetooth') {
          return false;
        }
        return true;
      });
      session.setDevicePermissionHandler(() => {
        return false;
      });
    }

    markWebContentsForInternalNavigation(this.window.webContents);

    if (typeof this.window.webContents.getUserAgent === 'function') {
      const defaultUA = this.window.webContents.getUserAgent();
      const maskedUA = defaultUA
        .replace(/Electron\/\S+\s?/g, '')
        .replace(/Chrome\/\d+(\.\d+)+/g, 'Chrome/128.0.0.0');
      if (typeof this.window.webContents.setUserAgent === 'function') {
        this.window.webContents.setUserAgent(maskedUA);
      }
    }

    const checkSafety = (event, url) => {
      if (url === 'about:blank') {
        return;
      }
      const allowed = isUrlAllowedForWebFetch(url);
      if (!allowed.ok) {
        event.preventDefault();
        if (this.activeCapture) {
          this.activeCapture.reject({
            status: 'failed',
            blockedReason: 'navigation_error',
            url: this.activeCapture.url,
            finalUrl: url,
            title: '',
            description: '',
            markdown: '',
            truncated: false,
            contentScore: 0,
            error: allowed.error || 'Blocked by security policy'
          });
          this.clearActiveCapture();
        }
      }
    };

    if (this.window.webContents?.setWindowOpenHandler) {
      this.window.webContents.setWindowOpenHandler(({ url }) => {
        const allowed = isUrlAllowedForWebFetch(url);
        if (!allowed.ok) {
          return { action: 'deny' };
        }
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: this.window,
            show: true,
            width: 800,
            height: 600,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              partition: 'persist:web-fetch-interactive'
            }
          }
        };
      });
    }

    this.window.webContents.on('did-create-window', (childWindow) => {
      if (!childWindow || childWindow.isDestroyed()) {
        return;
      }
      markWebContentsForInternalNavigation(childWindow.webContents);
      if (typeof childWindow.webContents.getUserAgent === 'function') {
        const defaultUA = childWindow.webContents.getUserAgent();
        const maskedUA = defaultUA
          .replace(/Electron\/\S+\s?/g, '')
          .replace(/Chrome\/\d+(\.\d+)+/g, 'Chrome/128.0.0.0');
        if (typeof childWindow.webContents.setUserAgent === 'function') {
          childWindow.webContents.setUserAgent(maskedUA);
        }
      }
      childWindow.webContents.on('will-navigate', checkSafety);
      childWindow.webContents.on('will-redirect', checkSafety);
      if (childWindow.webContents?.setWindowOpenHandler) {
        childWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      }
    });

    this.window.webContents.on('will-navigate', checkSafety);
    this.window.webContents.on('will-redirect', checkSafety);

    this.window.webContents.on('did-finish-load', () => {
      if (this.activeCapture) {
        this.activeCapture.attemptCapture();
      }
    });

    this.window.on('closed', () => {
      this.window = null;
      if (this.activeCapture) {
        this.activeCapture.reject({
          status: 'failed',
          blockedReason: 'cancelled',
          url: this.activeCapture.url,
          finalUrl: null,
          title: '',
          description: '',
          markdown: '',
          truncated: false,
          contentScore: 0,
          error: 'User closed the interactive browser window.'
        });
        this.clearActiveCapture();
      }
    });
  }

  /**
   * Clear timers and active capture details.
   */
  clearActiveCapture() {
    if (this.activeCapture) {
      if (this.activeCapture.timeoutId) {
        clearTimeout(this.activeCapture.timeoutId);
      }
      if (this.activeCapture.pollIntervalId) {
        clearInterval(this.activeCapture.pollIntervalId);
      }
      this.activeCapture = null;
    }
  }

  /**
   * Start capture flow for one URL.
   * @param {string} url
   * @param {Function} [onStatusUpdate]
   * @returns {Promise<object>}
   */
  async capture(url, onStatusUpdate) {
    const allowed = isUrlAllowedForWebFetch(url);
    if (!allowed.ok || !allowed.url) {
      return {
        status: 'failed',
        blockedReason: 'navigation_error',
        url,
        finalUrl: null,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: allowed.error || 'Invalid URL.'
      };
    }

    if (this.activeCapture) {
      this.activeCapture.reject({
        status: 'failed',
        blockedReason: 'cancelled',
        url: this.activeCapture.url,
        finalUrl: null,
        title: '',
        description: '',
        markdown: '',
        truncated: false,
        contentScore: 0,
        error: 'Overridden by a new capture request.'
      });
      this.clearActiveCapture();
    }

    return new Promise((resolve, reject) => {
      this.ensureWindowExists();

      this.window.show();
      this.window.focus();

      const timeoutId = setTimeout(() => {
        if (this.activeCapture) {
          this.activeCapture.reject({
            status: 'failed',
            blockedReason: 'timeout',
            url: this.activeCapture.url,
            finalUrl: null,
            title: '',
            description: '',
            markdown: '',
            truncated: false,
            contentScore: 0,
            error: 'Interactive capture timed out after 5 minutes.'
          });
          this.clearActiveCapture();
        }
      }, 5 * 60 * 1000); // 5 minutes

      const attemptCapture = async () => {
        if (!this.window || this.window.isDestroyed()) return;

        try {
          const snapshot = await this.window.webContents.executeJavaScript(buildPageSnapshotScript({ injectToolbar: true }), true);
          const finalUrl = snapshot?.url || this.window.webContents.getURL() || url;

          if (finalUrl === 'about:blank' || !finalUrl) {
            return;
          }

          const finalAllowed = isUrlAllowedForWebFetch(finalUrl);
          if (!finalAllowed.ok) {
            reject({
              status: 'failed',
              blockedReason: 'navigation_error',
              url,
              finalUrl,
              title: '',
              description: '',
              markdown: '',
              truncated: false,
              contentScore: 0,
              error: `Final URL blocked: ${finalAllowed.error}`
            });
            this.clearActiveCapture();
            return;
          }

          const readable = extractReadableDocument({
            html: snapshot?.html || '',
            url: finalUrl,
            title: snapshot?.title || '',
            description: snapshot?.description || ''
          });

          let classification = classifyPage(readable, url, finalUrl, { isInteractive: true });

          if (snapshot?.forceCapture) {
            classification = {
              status: 'success',
              blockedReason: null,
              contentScore: classification.contentScore
            };
          }

          if (classification.status === 'success') {
            saveDebugWebCapture(snapshot?.html || '', readable.markdown, 'interactive');

            resolve({
              status: 'success',
              blockedReason: null,
              url,
              finalUrl,
              title: readable.title,
              description: readable.description,
              markdown: readable.markdown,
              truncated: readable.truncated,
              contentScore: classification.contentScore,
              error: null
            });
            this.clearActiveCapture();

            if (this.mainWindow && !this.mainWindow.isDestroyed()) {
              this.mainWindow.focus();
            }
          } else {
            if (onStatusUpdate) {
              onStatusUpdate(classification.blockedReason);
            }
          }
        } catch (err) {
          console.error('[Interactive Capture] Extraction error during interaction:', err);
        }
      };

      this.activeCapture = {
        url,
        resolve,
        reject,
        timeoutId,
        pollIntervalId: setInterval(attemptCapture, 2500),
        attemptCapture
      };

      this.window.loadURL(allowed.url.toString()).catch((err) => {
        if (err && (err.code === 'ERR_ABORTED' || err.errno === -3)) {
          return;
        }
        console.error('[Interactive Capture] Initial loadURL error:', err);
      });
    });
  }
}

module.exports = {
  InteractiveWebCaptureManager
};
