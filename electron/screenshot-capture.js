const path = require('path');
const { BrowserWindow, desktopCapturer, ipcMain, screen } = require('electron');
const { randomUUID } = require('crypto');

class ScreenshotCaptureService {
  /**
   * @param {{preloadPath: string, iconPath?: string}} options
   */
  constructor(options = {}) {
    this.preloadPath = options.preloadPath;
    this.iconPath = options.iconPath || '';
    this.activeSession = null;
  }

  /**
   * Determine whether template requires screenshot capture.
   * @param {object} template
   * @returns {boolean}
   */
  templateRequiresScreenshotInput(template) {
    return !!(template?.allowScreenshotInput ?? template?.allow_screenshot_input);
  }

  /**
   * Capture a screenshot selection for templates with screenshot mode enabled.
   * @param {object} template
   * @returns {Promise<{cancelled: boolean, selectedAttachments: Array<object>, attachmentParts: Array<object>}>}
   */
  async captureForTemplate(template) {
    if (!this.templateRequiresScreenshotInput(template)) {
      return { cancelled: false, selectedAttachments: [], attachmentParts: [] };
    }

    const frame = await this.capturePrimaryDisplayFrame();
    if (!frame?.imageDataUrl) {
      return { cancelled: true, selectedAttachments: [], attachmentParts: [] };
    }

    return this.openSelectionOverlay(frame);
  }

  /**
   * Capture the current primary display frame via desktopCapturer.
   * @returns {Promise<{imageDataUrl: string, bounds: {x: number, y: number, width: number, height: number}}|null>}
   */
  async capturePrimaryDisplayFrame() {
    const primaryDisplay = screen.getPrimaryDisplay();
    const width = Math.max(1, Math.floor(primaryDisplay.size.width * primaryDisplay.scaleFactor));
    const height = Math.max(1, Math.floor(primaryDisplay.size.height * primaryDisplay.scaleFactor));

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      fetchWindowIcons: false,
      thumbnailSize: { width, height }
    });

    if (!Array.isArray(sources) || sources.length === 0) {
      return null;
    }

    const matchedSource = sources.find((entry) => String(entry.display_id || '') === String(primaryDisplay.id));
    const source = matchedSource || sources[0];
    const imageDataUrl = source?.thumbnail?.toDataURL?.();
    if (!imageDataUrl || typeof imageDataUrl !== 'string') {
      return null;
    }

    return {
      imageDataUrl,
      bounds: {
        x: primaryDisplay.bounds.x,
        y: primaryDisplay.bounds.y,
        width: primaryDisplay.bounds.width,
        height: primaryDisplay.bounds.height
      }
    };
  }

  /**
   * Open selection overlay and wait for confirm/cancel.
   * @param {{imageDataUrl: string, bounds: {x: number, y: number, width: number, height: number}}} frame
   * @returns {Promise<{cancelled: boolean, selectedAttachments: Array<object>, attachmentParts: Array<object>}>}
   */
  openSelectionOverlay(frame) {
    return new Promise((resolve) => {
      const token = typeof randomUUID === 'function'
        ? randomUUID()
        : `snip-${Date.now()}-${Math.random().toString(16).slice(2)}`;

      const selectionWindow = new BrowserWindow({
        x: frame.bounds.x,
        y: frame.bounds.y,
        width: frame.bounds.width,
        height: frame.bounds.height,
        frame: false,
        transparent: false,
        resizable: false,
        movable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        fullscreenable: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          preload: this.preloadPath
        },
        icon: this.iconPath || undefined
      });

      let settled = false;

      /**
       * Resolve once and clean up listeners/window.
       * @param {{cancelled: boolean, selectedAttachments: Array<object>, attachmentParts: Array<object>}} payload
       * @returns {void}
       */
      const finalize = (payload) => {
        if (settled) return;
        settled = true;
        ipcMain.removeListener('snip-overlay-confirm', onConfirm);
        ipcMain.removeListener('snip-overlay-cancel', onCancel);
        if (!selectionWindow.isDestroyed()) {
          selectionWindow.close();
        }
        this.activeSession = null;
        resolve(payload);
      };

      /**
       * Confirm handler for overlay result.
       * @param {Electron.IpcMainEvent} _event
       * @param {{token?: string, imageDataUrl?: string}} payload
       * @returns {void}
       */
      const onConfirm = (_event, payload = {}) => {
        if (payload?.token !== token) return;
        const imageDataUrl = typeof payload?.imageDataUrl === 'string' ? payload.imageDataUrl : '';
        if (!imageDataUrl.startsWith('data:image/')) {
          finalize({ cancelled: true, selectedAttachments: [], attachmentParts: [] });
          return;
        }

        const attachmentName = this.buildAttachmentName();
        finalize({
          cancelled: false,
          selectedAttachments: [{ name: attachmentName, type: 'image', dataUrl: imageDataUrl }],
          attachmentParts: [{ type: 'image_url', image_url: { url: imageDataUrl } }]
        });
      };

      /**
       * Cancel handler for overlay result.
       * @param {Electron.IpcMainEvent} _event
       * @param {{token?: string}} payload
       * @returns {void}
       */
      const onCancel = (_event, payload = {}) => {
        if (payload?.token !== token) return;
        finalize({ cancelled: true, selectedAttachments: [], attachmentParts: [] });
      };

      this.activeSession = { token };
      ipcMain.on('snip-overlay-confirm', onConfirm);
      ipcMain.on('snip-overlay-cancel', onCancel);

      selectionWindow.on('closed', () => {
        if (!settled) {
          finalize({ cancelled: true, selectedAttachments: [], attachmentParts: [] });
        }
      });

      selectionWindow.loadFile('src/renderer/snip-overlay.html', {
        query: { token: encodeURIComponent(token) }
      });

      selectionWindow.webContents.once('did-finish-load', () => {
        if (selectionWindow.isDestroyed()) return;
        selectionWindow.webContents.send('snip-overlay-source', {
          token,
          imageDataUrl: frame.imageDataUrl
        });
      });
    });
  }

  /**
   * Build deterministic screenshot attachment filename.
   * @returns {string}
   */
  buildAttachmentName() {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return `screenshot-${stamp}.png`;
  }
}

module.exports = ScreenshotCaptureService;
