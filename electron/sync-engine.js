const { randomUUID } = require('crypto');

/**
 * Return whether an error looks like an offline or transient connectivity failure.
 * @param {Error} error
 * @returns {boolean}
 */
function isOfflineError(error) {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return code.includes('offline')
    || code.includes('enotfound')
    || code.includes('econn')
    || message.includes('offline')
    || message.includes('network')
    || message.includes('fetch failed');
}

class SyncEngine {
  /**
   * @param {{db: object, provider: object, powerMonitor?: object, onStatusChange?: (status: object) => void, onDataChanged?: (payload: object) => void}} deps
   */
  constructor(deps = {}) {
    this.db = deps.db;
    this.provider = deps.provider;
    this.powerMonitor = deps.powerMonitor || null;
    this.onStatusChange = typeof deps.onStatusChange === 'function' ? deps.onStatusChange : null;
    this.onDataChanged = typeof deps.onDataChanged === 'function' ? deps.onDataChanged : null;
    this.syncPromise = null;
    this.bootSyncScheduled = false;
    this.debounceTimer = null;
    this.resumeListenerAttached = false;
    this.status = {
      state: 'disconnected',
      provider: 'google-drive',
      configured: false,
      connected: false,
      syncEnabled: false,
      syncing: false,
      lastSyncAt: null,
      lastError: null,
      lastRemoteRevision: null,
      pendingLocalChanges: false
    };
  }

  /**
   * Initialize the sync engine and attach background listeners.
   * @returns {void}
   */
  initialize() {
    this.refreshStatusFromStorage();
    this.db.setMutationListener((event) => {
      this.handleMutationEvent(event);
    });

    if (this.powerMonitor && !this.resumeListenerAttached) {
      this.powerMonitor.on('resume', () => {
        void this.scheduleSync('resume');
      });
      this.resumeListenerAttached = true;
    }

    if (this.status.syncEnabled && this.status.connected && !this.bootSyncScheduled) {
      this.bootSyncScheduled = true;
      void this.scheduleSync('boot', { delayMs: 4000 });
    }
  }

  /**
   * Return the current sync status payload.
   * @returns {object}
   */
  getStatus() {
    this.refreshStatusFromStorage();
    return { ...this.status };
  }

  /**
   * Start the Google connect flow and sync immediately after success.
   * @returns {Promise<object>}
   */
  async connectGoogle() {
    await this.provider.authenticate();
    this.db.setSyncSetting('sync_enabled', 'true');
    this.db.setSyncSetting('sync_provider', 'google-drive');
    this.refreshStatusFromStorage();
    await this.runSync({ reason: 'connect', interactive: true });
    return this.getStatus();
  }

  /**
   * Disconnect Google Drive sync and clear provider state.
   * @returns {Promise<object>}
   */
  async disconnect() {
    this.provider.disconnect();
    this.db.setSyncSetting('sync_enabled', 'false');
    this.db.setSyncSetting('sync_provider', '');
    this.db.setSyncSetting('sync_last_error', '');
    this.refreshStatusFromStorage();
    this.broadcastStatus();
    return this.getStatus();
  }

  /**
   * Schedule one debounced background sync run.
   * @param {string} reason
   * @param {{delayMs?: number}} options
   * @returns {Promise<void>}
   */
  async scheduleSync(reason, options = {}) {
    if (!this.db.isSyncEnabled()) {
      return;
    }
    const delayMs = Number.isFinite(Number(options?.delayMs)) ? Number(options.delayMs) : 2000;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    await new Promise((resolve) => {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.runSync({ reason, interactive: false }).finally(resolve);
      }, delayMs);
    });
  }

  /**
   * Run a sync cycle, coalescing concurrent callers into one promise.
   * @param {{reason?: string, interactive?: boolean, allowRetry?: boolean}} options
   * @returns {Promise<object>}
   */
  async runSync(options = {}) {
    if (this.syncPromise) {
      return this.syncPromise;
    }

    this.syncPromise = this.executeSync(options).finally(() => {
      this.syncPromise = null;
    });
    return this.syncPromise;
  }

  /**
   * Attempt one bounded sync before app shutdown.
   * @returns {Promise<void>}
   */
  async flushBeforeQuit() {
    if (!this.db.isSyncEnabled() || !this.provider.getConnectionStatus().connected) {
      return;
    }
    await Promise.race([
      this.runSync({ reason: 'quit', interactive: false }),
      new Promise((resolve) => setTimeout(resolve, 2500))
    ]);
  }

  /**
   * Execute one full sync cycle.
   * @param {{reason?: string, interactive?: boolean, allowRetry?: boolean}} options
   * @returns {Promise<object>}
   */
  async executeSync(options = {}) {
    this.refreshStatusFromStorage();

    if (!this.status.syncEnabled) {
      return this.getStatus();
    }

    const connection = this.provider.getConnectionStatus();
    if (!connection.connected) {
      this.status.state = connection.configured ? 'disconnected' : 'error';
      this.status.connected = false;
      this.status.configured = connection.configured;
      this.status.syncing = false;
      if (!connection.configured) {
        this.status.lastError = 'Google Drive sync is not configured.';
      }
      this.broadcastStatus();
      return this.getStatus();
    }

    this.status.state = 'syncing';
    this.status.syncing = true;
    this.status.lastError = null;
    this.broadcastStatus();

    try {
      const remoteManifest = await this.provider.readManifest();
      const remoteRevision = typeof remoteManifest?.revision === 'string' ? remoteManifest.revision : null;
      let remoteSnapshot = null;
      let appliedRemoteChanges = false;
      let appliedInteractionChanges = false;

      if (remoteManifest) {
        remoteSnapshot = await this.provider.downloadSnapshot();
        const applyResult = this.db.applySyncSnapshot(remoteSnapshot || {}, {
          remoteRevision
        });
        appliedRemoteChanges = Boolean(applyResult?.templateChanged || applyResult?.interactionChanged);
        appliedInteractionChanges = Boolean(applyResult?.interactionChanged);
      }

      const localSnapshot = this.db.exportSyncSnapshot();
      const nextRevision = randomUUID();
      const manifest = {
        format: 'promptcatcher.sync.snapshot',
        version: 1,
        revision: nextRevision,
        updatedAt: new Date().toISOString(),
        updatedBy: this.db.getSyncClientId(),
        templateCount: Array.isArray(localSnapshot.templates) ? localSnapshot.templates.length : 0,
        interactionCount: Array.isArray(localSnapshot.interactions) ? localSnapshot.interactions.length : 0
      };
      const snapshot = {
        ...localSnapshot,
        revision: nextRevision
      };

      try {
        await this.provider.uploadSnapshot({
          baseRevision: remoteRevision,
          manifest,
          snapshot
        });
      } catch (error) {
        if (error?.code === 'revision_conflict' && options?.allowRetry !== false) {
          return this.executeSync({
            ...options,
            allowRetry: false
          });
        }
        throw error;
      }

      this.db.setSyncSetting('sync_last_sync_at', manifest.updatedAt);
      this.db.setSyncSetting('sync_last_remote_revision', nextRevision);
      this.db.setSyncSetting('sync_last_error', '');

      this.status.state = 'idle';
      this.status.syncing = false;
      this.status.lastSyncAt = manifest.updatedAt;
      this.status.lastRemoteRevision = nextRevision;
      this.status.lastError = null;
      this.status.pendingLocalChanges = false;
      this.broadcastStatus();

      if (appliedRemoteChanges && this.onDataChanged) {
        this.onDataChanged({
          templatesChanged: appliedRemoteChanges,
          interactionsChanged: appliedInteractionChanges
        });
      }

      return this.getStatus();
    } catch (error) {
      const message = error?.message || 'Sync failed.';
      this.db.setSyncSetting('sync_last_error', message);
      this.status.state = isOfflineError(error) ? 'offline' : 'error';
      this.status.syncing = false;
      this.status.lastError = message;
      this.status.pendingLocalChanges = this.db.listPendingSyncChanges(this.db.getSetting('sync_last_sync_at'));
      this.broadcastStatus();
      return this.getStatus();
    }
  }

  /**
   * Refresh in-memory status from storage and provider state.
   * @returns {void}
   */
  refreshStatusFromStorage() {
    const syncSettings = this.db.getSyncSettings();
    const connection = this.provider.getConnectionStatus();
    this.status.provider = syncSettings.provider || 'google-drive';
    this.status.configured = connection.configured;
    this.status.connected = connection.connected;
    this.status.syncEnabled = Boolean(syncSettings.enabled);
    this.status.lastSyncAt = syncSettings.lastSyncAt;
    this.status.lastRemoteRevision = syncSettings.lastRemoteRevision;
    this.status.lastError = syncSettings.lastError;
    this.status.pendingLocalChanges = this.db.listPendingSyncChanges(syncSettings.lastSyncAt);
    if (!this.status.syncing) {
      if (!this.status.syncEnabled || !this.status.connected) {
        this.status.state = 'disconnected';
      } else if (this.status.lastError) {
        this.status.state = 'error';
      } else {
        this.status.state = 'idle';
      }
    }
  }

  /**
   * Broadcast the latest sync status.
   * @returns {void}
   */
  broadcastStatus() {
    this.refreshStatusFromStorage();
    if (this.onStatusChange) {
      this.onStatusChange(this.getStatus());
    }
  }

  /**
   * React to local data mutations by scheduling background sync when appropriate.
   * @param {{entity?: string, operation?: string, row?: object}} event
   * @returns {void}
   */
  handleMutationEvent(event = {}) {
    if (!this.db.isSyncEnabled()) {
      return;
    }

    if (event.entity === 'template' || event.entity === 'history') {
      void this.scheduleSync(`${event.entity}:${event.operation || 'change'}`);
      return;
    }

    if (event.entity !== 'interaction') {
      return;
    }

    if (event.row?.deleted_at) {
      void this.scheduleSync('interaction:delete');
      return;
    }

    if (event.row?.status === 'completed') {
      void this.scheduleSync('interaction:completed');
    }
  }
}

module.exports = {
  SyncEngine
};
