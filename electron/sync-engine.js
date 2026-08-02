const { randomUUID } = require('crypto');

/**
 * Return whether verbose sync diagnostics are enabled.
 * @returns {boolean}
 */
function isSyncDebugLoggingEnabled() {
  return process.env.IS_DEBUG_LOG === 'true';
}

/**
 * Emit one sync info log only during explicit debug runs.
 * @param {...unknown} args
 * @returns {void}
 */
function logSyncInfo(...args) {
  if (!isSyncDebugLoggingEnabled()) {
    return;
  }
  console.info(...args);
}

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

/**
 * Return whether one interaction status should trigger a background sync.
 * @param {string} status
 * @returns {boolean}
 */
function isSyncRelevantInteractionStatus(status) {
  const normalizedStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
  return normalizedStatus === 'completed'
    || normalizedStatus === 'error'
    || normalizedStatus === 'cancelled';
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
    logSyncInfo('[Sync] Initializing sync engine.');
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
    logSyncInfo('[Sync] Starting Google Drive connect flow.');
    await this.provider.authenticate();
    this.db.setSyncSetting('sync_enabled', 'true');
    this.db.setSyncSetting('sync_provider', 'google-drive');
    this.refreshStatusFromStorage();
    logSyncInfo('[Sync] Google Drive connected. Running initial sync.');
    await this.runSync({ reason: 'connect', interactive: true });
    return this.getStatus();
  }

  /**
   * Disconnect Google Drive sync and clear provider state.
   * @returns {Promise<object>}
   */
  async disconnect() {
    logSyncInfo('[Sync] Disconnecting Google Drive sync.');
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

    logSyncInfo(`[Sync] Starting sync run (reason: ${options?.reason || 'unspecified'}).`);
    this.syncPromise = this.executeSync(options).finally(() => {
      logSyncInfo('[Sync] Sync run finished.');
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
    logSyncInfo('[Sync] Running quit-time sync flush.');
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
      const accessToken = await this.provider.getAccessToken();
      const remoteManifest = await this.provider.readManifest();
      const remoteRevision = typeof remoteManifest?.revision === 'string' ? remoteManifest.revision : null;
      const lastSyncAt = this.db.getSetting('sync_last_sync_at') || null;

      let appliedRemoteChanges = false;
      let appliedInteractionChanges = false;

      const remoteVersion = remoteManifest ? (remoteManifest.version || 1) : 2;
      const isLegacyMigration = remoteManifest && remoteVersion === 1;

      let remoteSnapshot = null;
      if (remoteManifest) {
        remoteSnapshot = await this.provider.downloadSnapshot();
        const templatesApplyResult = this.db.applySyncSnapshot({
          templates: remoteSnapshot?.templates || []
        }, {
          remoteRevision
        });
        if (templatesApplyResult?.templateChanged) {
          appliedRemoteChanges = true;
        }
      }

      let existingSegments = [];
      if (remoteManifest && remoteManifest.interactionSegments) {
        existingSegments = remoteManifest.interactionSegments;
      }

      if (remoteManifest && !isLegacyMigration && existingSegments.length > 0) {
        const segmentsToDownload = existingSegments.filter(seg => {
          if (!lastSyncAt) return true;
          return new Date(seg.lastUpdatedAt) > new Date(lastSyncAt);
        });

        for (const seg of segmentsToDownload) {
          const segmentData = await this.provider.readJsonFile(seg.fileName, accessToken);
          if (segmentData && Array.isArray(segmentData.events)) {
            const replayResult = this.db.applyInteractionEvents(segmentData.events);
            if (replayResult && replayResult.appliedCount > 0) {
              appliedRemoteChanges = true;
              appliedInteractionChanges = true;
            }
          }
        }
      }

      const localSnapshot = this.db.exportSyncSnapshot();
      const localTemplates = Array.isArray(localSnapshot.templates) ? localSnapshot.templates : [];

      const localEventsQueryTime = isLegacyMigration ? null : lastSyncAt;
      const localEvents = this.db.exportInteractionEventsSince(localEventsQueryTime, this.db.getSyncClientId());

      const updatedSegments = await this.segmentAndUploadEvents(localEvents, existingSegments, accessToken);

      const nextRevision = randomUUID();
      const totalInteractionCount = this.db.getSyncInteractionCount();

      const manifest = {
        format: 'promptcatcher.sync.snapshot',
        version: 2,
        revision: nextRevision,
        updatedAt: new Date().toISOString(),
        updatedBy: this.db.getSyncClientId(),
        templateCount: localTemplates.length,
        interactionCount: totalInteractionCount,
        interactionSegments: updatedSegments
      };

      const snapshot = {
        format: 'promptcatcher.sync.snapshot',
        version: 2,
        exportedAt: new Date().toISOString(),
        templates: localTemplates,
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
          logSyncInfo('[Sync] Revision conflict detected. Retrying sync once.');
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
        logSyncInfo('[Sync] Applied remote changes locally.');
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
      console.error('[Sync] Sync run failed:', {
        reason: options?.reason || 'unspecified',
        message,
        code: error?.code || null,
        state: this.status.state
      });
      this.broadcastStatus();
      return this.getStatus();
    }
  }

  /**
   * Segment local events and upload them to Google Drive.
   * @param {Array<object>} localEvents
   * @param {Array<object>} existingSegments
   * @param {string} accessToken
   * @returns {Promise<Array<object>>}
   */
  async segmentAndUploadEvents(localEvents, existingSegments, accessToken) {
    const segments = [...existingSegments];
    if (localEvents.length === 0) {
      return segments;
    }

    let activeSegmentIndex = segments.findIndex((s) => !s.isFull);
    let activeSegment = activeSegmentIndex >= 0 ? segments[activeSegmentIndex] : null;
    let activeEvents = [];

    if (activeSegment) {
      try {
        const data = await this.provider.readJsonFile(activeSegment.fileName, accessToken);
        activeEvents = data && Array.isArray(data.events) ? data.events : [];
      } catch (error) {
        console.error(`[SyncEngine] Fatal: Failed to read active segment ${activeSegment.fileName}:`, error);
        throw error;
      }
    }

    let currentEvents = [...activeEvents];
    let eventIndex = 0;
    const maxSegmentSize = 1024 * 1024;

    const getSegmentSize = (events) => JSON.stringify({ events }).length;

    while (eventIndex < localEvents.length) {
      if (!activeSegment) {
        const nextNum = String(segments.length + 1).padStart(3, '0');
        const fileName = `interactions_segment_${nextNum}.json`;
        activeSegment = {
          fileName,
          firstEventAt: localEvents[eventIndex].timestamp,
          lastUpdatedAt: localEvents[eventIndex].timestamp,
          sizeBytes: 0,
          isFull: false
        };
        segments.push(activeSegment);
        activeSegmentIndex = segments.length - 1;
        currentEvents = [];
      }

      while (eventIndex < localEvents.length) {
        const event = localEvents[eventIndex];
        const newEvents = [...currentEvents, event];
        if (currentEvents.length > 0 && getSegmentSize(newEvents) > maxSegmentSize) {
          activeSegment.isFull = true;
          activeSegment.sizeBytes = getSegmentSize(currentEvents);
          activeSegment.lastUpdatedAt = currentEvents[currentEvents.length - 1].timestamp;

          await this.provider.writeJsonFile(activeSegment.fileName, {
            segmentId: activeSegment.fileName,
            events: currentEvents
          }, accessToken);

          activeSegment = null;
          break;
        } else {
          currentEvents.push(event);
          activeSegment.lastUpdatedAt = event.timestamp;
          eventIndex++;
        }
      }
    }

    if (activeSegment) {
      activeSegment.sizeBytes = getSegmentSize(currentEvents);
      await this.provider.writeJsonFile(activeSegment.fileName, {
        segmentId: activeSegment.fileName,
        events: currentEvents
      }, accessToken);
    }

    return segments;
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

    if (isSyncRelevantInteractionStatus(event.row?.status)) {
      void this.scheduleSync(`interaction:${String(event.row?.status || 'change').toLowerCase()}`);
      return;
    }
  }
}

module.exports = {
  SyncEngine
};
