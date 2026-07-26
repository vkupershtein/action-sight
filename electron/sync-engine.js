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
    console.info('[Sync] Initializing sync engine:', {
      configured: this.status.configured,
      connected: this.status.connected,
      syncEnabled: this.status.syncEnabled,
      lastSyncAt: this.status.lastSyncAt,
      pendingLocalChanges: this.status.pendingLocalChanges
    });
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
      console.info('[Sync] Scheduling boot sync in 4000ms.');
      void this.scheduleSync('boot', { delayMs: 4000 });
    } else {
      console.info('[Sync] Boot sync not scheduled:', {
        syncEnabled: this.status.syncEnabled,
        connected: this.status.connected,
        alreadyScheduled: this.bootSyncScheduled
      });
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
    console.info('[Sync] Starting Google Drive connect flow.');
    await this.provider.authenticate();
    this.db.setSyncSetting('sync_enabled', 'true');
    this.db.setSyncSetting('sync_provider', 'google-drive');
    this.refreshStatusFromStorage();
    console.info('[Sync] Google Drive connected. Running initial sync.');
    await this.runSync({ reason: 'connect', interactive: true });
    return this.getStatus();
  }

  /**
   * Disconnect Google Drive sync and clear provider state.
   * @returns {Promise<object>}
   */
  async disconnect() {
    console.info('[Sync] Disconnecting Google Drive sync.');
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
      console.info('[Sync] Skipping scheduled sync because sync is disabled:', { reason });
      return;
    }
    const delayMs = Number.isFinite(Number(options?.delayMs)) ? Number(options.delayMs) : 2000;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      console.info('[Sync] Replaced pending scheduled sync:', { reason, delayMs });
    } else {
      console.info('[Sync] Scheduled sync:', { reason, delayMs });
    }
    await new Promise((resolve) => {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        console.info('[Sync] Running scheduled sync now:', { reason });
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
      console.info('[Sync] Reusing in-flight sync:', {
        reason: options?.reason || 'unspecified',
        interactive: Boolean(options?.interactive)
      });
      return this.syncPromise;
    }

    console.info('[Sync] Starting sync run:', {
      reason: options?.reason || 'unspecified',
      interactive: Boolean(options?.interactive),
      allowRetry: options?.allowRetry !== false
    });
    this.syncPromise = this.executeSync(options).finally(() => {
      console.info('[Sync] Sync run finished:', {
        reason: options?.reason || 'unspecified'
      });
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
      console.info('[Sync] Skipping quit-time sync flush:', {
        syncEnabled: this.db.isSyncEnabled(),
        connected: this.provider.getConnectionStatus().connected
      });
      return;
    }
    console.info('[Sync] Running quit-time sync flush.');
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
      console.info('[Sync] Sync run exited early because sync is disabled.');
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
      console.warn('[Sync] Sync run exited because provider is not connected:', {
        configured: connection.configured,
        connected: connection.connected
      });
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
      console.info('[Sync] Remote manifest loaded:', {
        hasManifest: Boolean(remoteManifest),
        remoteRevision,
        lastSyncAt
      });

      let appliedRemoteChanges = false;
      let appliedInteractionChanges = false;

      const remoteVersion = remoteManifest ? (remoteManifest.version || 1) : 2;
      const isLegacyMigration = remoteManifest && remoteVersion === 1;

      let remoteSnapshot = null;
      if (remoteManifest) {
        remoteSnapshot = await this.provider.downloadSnapshot();
        console.info('[Sync] Remote snapshot downloaded:', {
          templateCount: Array.isArray(remoteSnapshot?.templates) ? remoteSnapshot.templates.length : 0
        });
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
        console.info('[Sync] Remote interaction segments to download:', {
          totalSegments: existingSegments.length,
          segmentsToDownload: segmentsToDownload.length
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
      console.info('[Sync] Local sync payload prepared:', {
        templateCount: localTemplates.length,
        interactionEventCount: localEvents.length,
        existingSegmentCount: existingSegments.length,
        isLegacyMigration
      });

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
        console.info('[Sync] Snapshot and manifest uploaded:', {
          nextRevision,
          templateCount: localTemplates.length,
          interactionCount: totalInteractionCount,
          segmentCount: updatedSegments.length
        });
      } catch (error) {
        if (error?.code === 'revision_conflict' && options?.allowRetry !== false) {
          console.warn('[Sync] Revision conflict detected. Retrying sync once.');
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
        console.info('[Sync] Applied remote changes locally:', {
          templatesChanged: appliedRemoteChanges,
          interactionsChanged: appliedInteractionChanges
        });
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
      console.info('[Sync] No local interaction events to upload.');
      return segments;
    }

    let activeSegmentIndex = segments.findIndex((s) => !s.isFull);
    let activeSegment = activeSegmentIndex >= 0 ? segments[activeSegmentIndex] : null;
    let activeEvents = [];

    if (activeSegment) {
      try {
        const data = await this.provider.readJsonFile(activeSegment.fileName, accessToken);
        activeEvents = data && Array.isArray(data.events) ? data.events : [];
        console.info('[Sync] Loaded active interaction segment:', {
          fileName: activeSegment.fileName,
          existingEventCount: activeEvents.length
        });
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
        console.info('[Sync] Created new interaction segment:', { fileName, segmentIndex: activeSegmentIndex });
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
          console.info('[Sync] Wrote full interaction segment:', {
            fileName: activeSegment.fileName,
            eventCount: currentEvents.length,
            sizeBytes: activeSegment.sizeBytes
          });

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
      console.info('[Sync] Wrote active interaction segment:', {
        fileName: activeSegment.fileName,
        eventCount: currentEvents.length,
        sizeBytes: activeSegment.sizeBytes
      });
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
      console.info('[Sync] Ignored mutation because sync is disabled:', event);
      return;
    }

    if (event.entity === 'template' || event.entity === 'history') {
      console.info('[Sync] Mutation scheduled sync:', {
        entity: event.entity,
        operation: event.operation || 'change'
      });
      void this.scheduleSync(`${event.entity}:${event.operation || 'change'}`);
      return;
    }

    if (event.entity !== 'interaction') {
      console.info('[Sync] Ignored non-syncable mutation:', event);
      return;
    }

    if (event.row?.deleted_at) {
      console.info('[Sync] Interaction tombstone scheduled sync.');
      void this.scheduleSync('interaction:delete');
      return;
    }

    if (isSyncRelevantInteractionStatus(event.row?.status)) {
      console.info('[Sync] Interaction terminal status scheduled sync:', {
        status: event.row?.status
      });
      void this.scheduleSync(`interaction:${String(event.row?.status || 'change').toLowerCase()}`);
      return;
    }

    console.info('[Sync] Ignored interaction mutation because status is not terminal yet:', {
      status: event.row?.status || null
    });
  }
}

module.exports = {
  SyncEngine
};
