const { markWebContentsForInternalNavigation } = require('./external-link-handler');
const { isUrlAllowedForWebFetch, buildPageSnapshotScript, extractReadableDocument, classifyPage } = require('./web-page-extractor');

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

    markWebContentsForInternalNavigation(this.window.webContents);

    if (this.window.webContents?.setWindowOpenHandler) {
      this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    }

    // Revalidate every top-level navigation and redirect, not just the initial URL
    const checkSafety = (event, url) => {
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
          const snapshot = await this.window.webContents.executeJavaScript(buildPageSnapshotScript(), true);
          const finalUrl = snapshot?.url || this.window.webContents.getURL() || url;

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

          const classification = classifyPage(readable, url, finalUrl);

          if (classification.status === 'success') {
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
        console.error('[Interactive Capture] Initial loadURL error:', err);
      });
    });
  }
}

module.exports = {
  InteractiveWebCaptureManager
};
