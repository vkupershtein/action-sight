const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');

const DEFAULT_CACHE_SIZE = 50;
const CACHE_DIR_NAME = 'web-fetch-cache';

/**
 * Resolves the default cache directory path in user data folder.
 * @returns {string}
 */
function getDefaultCacheDir() {
  if (app && typeof app.getPath === 'function') {
    try {
      return path.join(app.getPath('userData'), CACHE_DIR_NAME);
    } catch (_err) {
      // Fallback if app is not ready or in test environment
    }
  }
  return path.join(process.cwd(), '.tmp_web_fetch_cache');
}

/**
 * Resolves configured maximum cache size from environment variables or default.
 * @returns {number}
 */
function resolveMaxCacheSize() {
  const envVal = process.env.WEB_FETCH_CACHE_SIZE || process.env.PROMPTCATCHER_WEB_FETCH_CACHE_SIZE;
  if (envVal !== undefined && envVal !== null && envVal !== '') {
    const parsed = parseInt(String(envVal).trim(), 10);
    if (!isNaN(parsed)) {
      return parsed;
    }
  }
  return DEFAULT_CACHE_SIZE;
}

/**
 * Manages local disk caching of web fetch Markdown results and metadata with LRU eviction.
 */
class WebFetchCache {
  /**
   * @param {{cacheDir?: string, maxCacheSize?: number}} [options]
   */
  constructor(options = {}) {
    this.cacheDir = options.cacheDir || getDefaultCacheDir();
    this.maxCacheSize = typeof options.maxCacheSize === 'number'
      ? options.maxCacheSize
      : resolveMaxCacheSize();
  }

  /**
   * Generates a deterministic SHA-256 hash filename for a given URL.
   * @param {string} url
   * @returns {string}
   */
  hashUrl(url) {
    const normalized = String(url || '').trim();
    const hash = crypto.createHash('sha256').update(normalized).digest('hex');
    return `${hash}.json`;
  }

  /**
   * Gets full file path for a cached URL entry.
   * @param {string} url
   * @returns {string}
   */
  getFilePath(url) {
    return path.join(this.cacheDir, this.hashUrl(url));
  }

  /**
   * Ensures cache directory exists on disk.
   */
  ensureCacheDir() {
    if (!fs.existsSync(this.cacheDir)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  /**
   * Retrieves a cached page result for a URL if available.
   * @param {string} url
   * @returns {object|null}
   */
  get(url) {
    if (this.maxCacheSize <= 0 || !url) {
      return null;
    }

    const filePath = this.getFilePath(url);
    if (!fs.existsSync(filePath)) {
      return null;
    }

    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(content);

      // Update mtime to mark recently used
      const now = new Date();
      try {
        fs.utimesSync(filePath, now, now);
      } catch (_err) {
        // Non-critical if utimes fails
      }

      return data;
    } catch (_err) {
      return null;
    }
  }

  /**
   * Stores a page result payload in the cache and triggers LRU eviction.
   * @param {string} url
   * @param {object} pageResult
   * @returns {boolean}
   */
  set(url, pageResult) {
    if (this.maxCacheSize <= 0 || !url || !pageResult) {
      return false;
    }

    try {
      this.ensureCacheDir();
      const filePath = this.getFilePath(url);
      const payload = {
        ...pageResult,
        cachedAt: new Date().toISOString()
      };

      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
      this.evictOldest();
      return true;
    } catch (_err) {
      return false;
    }
  }

  /**
   * Evicts oldest cache files if total file count exceeds maxCacheSize.
   */
  evictOldest() {
    if (this.maxCacheSize <= 0 || !fs.existsSync(this.cacheDir)) {
      return;
    }

    try {
      const files = fs.readdirSync(this.cacheDir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
          const filePath = path.join(this.cacheDir, file);
          try {
            const stat = fs.statSync(filePath);
            return { filePath, mtime: stat.mtimeMs };
          } catch (_err) {
            return null;
          }
        })
        .filter(Boolean);

      if (files.length <= this.maxCacheSize) {
        return;
      }

      // Sort ascending by mtime (oldest first)
      files.sort((a, b) => a.mtime - b.mtime);

      const itemsToRemove = files.length - this.maxCacheSize;
      for (let i = 0; i < itemsToRemove; i++) {
        try {
          fs.unlinkSync(files[i].filePath);
        } catch (_err) {
          // Ignore deletion errors for individual files
        }
      }
    } catch (_err) {
      // Non-critical error handling
    }
  }

  /**
   * Clears all cached files from the cache directory.
   */
  clear() {
    if (!fs.existsSync(this.cacheDir)) {
      return;
    }

    try {
      const files = fs.readdirSync(this.cacheDir).filter((file) => file.endsWith('.json'));
      for (const file of files) {
        try {
          fs.unlinkSync(path.join(this.cacheDir, file));
        } catch (_err) {
          // Ignore individual unlink errors
        }
      }
    } catch (_err) {
      // Ignore directory read errors
    }
  }
}

module.exports = {
  DEFAULT_CACHE_SIZE,
  CACHE_DIR_NAME,
  WebFetchCache,
  getDefaultCacheDir,
  resolveMaxCacheSize
};
