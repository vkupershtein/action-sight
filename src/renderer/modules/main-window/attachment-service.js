/**
 * Handles attachment normalization, cloning, validation, and request-part building.
 */
export class AttachmentService {
  /**
   * Create one attachment service instance.
   * @param {{electronAPI: object}} deps
   */
  constructor(deps = {}) {
    this.electronAPI = deps.electronAPI || window.electronAPI;
  }

  /**
   * Check whether one tool supports attachment input modes.
   * @param {object} tool
   * @returns {boolean}
   */
  supportsToolAttachments(tool) {
    if (!tool || typeof tool !== 'object') return false;
    return Boolean(tool.allowPreSendInput || tool.allow_pre_send_input || tool.allowScreenshotInput || tool.allow_screenshot_input);
  }

  /**
   * Clone attachment entry models for safe replay.
   * @param {Array<object>} entries
   * @returns {Array<object>}
   */
  cloneEntries(entries) {
    if (!Array.isArray(entries)) return [];
    return entries.map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      if (entry.kind === 'inline') {
        return {
          kind: 'inline',
          type: entry.type === 'pdf' ? 'pdf' : 'image',
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : 'attachment',
          dataUrl: typeof entry.dataUrl === 'string' ? entry.dataUrl : ''
        };
      }
      if (entry.kind === 'fileRef') {
        return {
          kind: 'fileRef',
          type: entry.type === 'pdf' ? 'pdf' : 'image',
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : 'attachment',
          path: typeof entry.path === 'string' ? entry.path : ''
        };
      }
      return null;
    }).filter(Boolean);
  }

  /**
   * Normalize one selected local file into renderer attachment entry.
   * @param {File} file
   * @returns {{kind: 'fileRef', name: string, type: 'image'|'pdf', path: string}|null}
   */
  normalizeLocalFile(file) {
    if (!file || typeof file !== 'object') return null;
    const mime = String(file.type || '').toLowerCase();
    const name = String(file.name || '').trim();
    if (!name) return null;

    const isImage = mime.startsWith('image/');
    const isPdf = mime === 'application/pdf' || name.toLowerCase().endsWith('.pdf');
    if (!isImage && !isPdf) return null;

    const localPath = String(file.path || '').trim();
    if (!localPath) return null;

    return {
      kind: 'fileRef',
      name,
      type: isPdf ? 'pdf' : 'image',
      path: localPath
    };
  }

  /**
   * Normalize one incoming review attachment item.
   * @param {unknown} item
   * @returns {{kind: 'inline', name: string, type: 'image'|'pdf', dataUrl: string}|null}
   */
  normalizeIncoming(item) {
    if (!item || typeof item !== 'object') return null;

    const localName = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'attachment';
    const localType = item.type === 'image' ? 'image' : item.type === 'pdf' ? 'pdf' : null;
    const localDataUrl = typeof item.dataUrl === 'string' ? item.dataUrl.trim() : '';
    if (localType && localDataUrl.startsWith('data:')) {
      return { kind: 'inline', name: localName, type: localType, dataUrl: localDataUrl };
    }

    if (item.type === 'image_url') {
      const imageDataUrl = typeof item?.image_url?.url === 'string' ? item.image_url.url.trim() : '';
      if (imageDataUrl.startsWith('data:image/')) {
        return {
          kind: 'inline',
          name: localName === 'attachment' ? 'image' : localName,
          type: 'image',
          dataUrl: imageDataUrl
        };
      }
    }

    if (item.type === 'file') {
      const fileDataUrl = typeof item?.file?.file_data === 'string' ? item.file.file_data.trim() : '';
      if (!fileDataUrl.startsWith('data:')) return null;
      const fileName = typeof item?.file?.filename === 'string' && item.file.filename.trim()
        ? item.file.filename.trim()
        : localName;
      const fileType = fileDataUrl.startsWith('data:image/') ? 'image' : 'pdf';
      return {
        kind: 'inline',
        name: fileName,
        type: fileType,
        dataUrl: fileDataUrl
      };
    }

    return null;
  }

  /**
   * Resolve one normalized attachment entry into request payload part.
   * @param {object} entry
   * @returns {Promise<object|null>}
   */
  async resolveEntryToPart(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const entryType = entry.type === 'pdf' ? 'pdf' : 'image';
    const entryName = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : 'attachment';

    if (entry.kind === 'inline') {
      const dataUrl = typeof entry.dataUrl === 'string' ? entry.dataUrl.trim() : '';
      if (!dataUrl.startsWith('data:')) return null;
      if (entryType === 'image') {
        return { type: 'image_url', image_url: { url: dataUrl } };
      }
      return { type: 'file', file: { filename: entryName, file_data: dataUrl } };
    }

    if (entry.kind === 'fileRef') {
      const targetPath = typeof entry.path === 'string' ? entry.path.trim() : '';
      if (!targetPath) return null;
      const result = await this.electronAPI.resolveAttachmentFile({ path: targetPath, type: entryType, name: entryName });
      if (!result?.success) {
        throw new Error(result?.error || `Failed to read attachment: ${entryName}`);
      }

      const normalizedDataUrl = typeof result?.attachment?.dataUrl === 'string'
        ? result.attachment.dataUrl.trim()
        : '';
      if (!normalizedDataUrl.startsWith('data:')) {
        throw new Error(`Attachment payload is invalid: ${entryName}`);
      }

      const normalizedName = typeof result?.attachment?.name === 'string' && result.attachment.name.trim()
        ? result.attachment.name.trim()
        : entryName;
      const normalizedType = result?.attachment?.type === 'pdf' ? 'pdf' : 'image';
      if (normalizedType === 'image') {
        return { type: 'image_url', image_url: { url: normalizedDataUrl } };
      }
      return { type: 'file', file: { filename: normalizedName, file_data: normalizedDataUrl } };
    }

    return null;
  }

  /**
   * Build request attachment parts from normalized entries.
   * @param {Array<object>} entries
   * @returns {Promise<Array<object>>}
   */
  async buildRequestParts(entries) {
    const result = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      const part = await this.resolveEntryToPart(entry);
      if (part) result.push(part);
    }
    return result;
  }

  /**
   * Capture one screenshot attachment through main-process snipping flow.
   * @returns {Promise<{cancelled: boolean, entry: object|null}>}
   */
  async captureScreenshotAttachment() {
    if (typeof this.electronAPI?.captureScreenshotAttachment !== 'function') {
      throw new Error('Screenshot capture is unavailable.');
    }

    const result = await this.electronAPI.captureScreenshotAttachment();
    if (!result?.success) {
      throw new Error(result?.error || 'Screenshot capture failed.');
    }
    if (result?.cancelled) {
      return { cancelled: true, entry: null };
    }

    const normalized = this.normalizeIncoming(result?.attachment);
    if (!normalized) {
      throw new Error('Screenshot payload is invalid.');
    }

    return { cancelled: false, entry: normalized };
  }
}
