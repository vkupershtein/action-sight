const test = require('node:test');
const assert = require('node:assert/strict');
const { SyncEngine } = require('../sync-engine');

/**
 * Create one database mock for sync engine tests.
 * @param {Record<string, string>} initialSettings
 * @returns {object}
 */
function createDbMock(initialSettings = {}) {
  const settings = new Map(Object.entries(initialSettings));
  let mutationListener = null;
  let appliedSnapshots = [];
  let exportedSnapshots = [{
    format: 'promptcatcher.sync.snapshot',
    version: 1,
    exportedAt: '2026-07-05T00:00:00.000Z',
    templates: [],
    interactions: []
  }];
  let appliedEventsList = [];

  return {
    appliedSnapshots,
    appliedEventsList,
    getSetting(key) {
      return settings.has(key) ? settings.get(key) : null;
    },
    setSetting(key, value) {
      settings.set(key, value);
      return { key, value };
    },
    setSyncSetting(key, value) {
      settings.set(key, String(value ?? ''));
    },
    getSyncClientId() {
      const existing = settings.get('sync_client_id');
      if (existing) return existing;
      settings.set('sync_client_id', 'client-1');
      return 'client-1';
    },
    getSyncSettings() {
      return {
        enabled: settings.get('sync_enabled') === 'true',
        provider: settings.get('sync_provider') || null,
        clientId: this.getSyncClientId(),
        refreshToken: settings.get('sync_google_refresh_token') || null,
        lastSyncAt: settings.get('sync_last_sync_at') || null,
        lastRemoteRevision: settings.get('sync_last_remote_revision') || null,
        lastError: settings.get('sync_last_error') || null
      };
    },
    isSyncEnabled() {
      return settings.get('sync_enabled') === 'true';
    },
    listPendingSyncChanges(lastSyncAt) {
      return !lastSyncAt;
    },
    setMutationListener(listener) {
      mutationListener = listener;
    },
    triggerMutation(event) {
      if (mutationListener) {
        mutationListener(event);
      }
    },
    getSyncInteractionCount() {
      return 1;
    },
    exportSyncSnapshot() {
      return exportedSnapshots[exportedSnapshots.length - 1];
    },
    setExportedSnapshots(nextSnapshots) {
      exportedSnapshots = nextSnapshots;
    },
    applySyncSnapshot(snapshot) {
      appliedSnapshots.push(snapshot);
      return {
        templateChanged: Array.isArray(snapshot?.templates) && snapshot.templates.length > 0,
        interactionChanged: Array.isArray(snapshot?.interactions) && snapshot.interactions.length > 0
      };
    },
    exportInteractionEventsSince(sinceTimestamp) {
      return [];
    },
    applyInteractionEvents(events) {
      appliedEventsList.push(...events);
      return { appliedCount: events.length };
    }
  };
}

/**
 * Create one Google Drive provider mock.
 * @returns {object}
 */
function createProviderMock() {
  return {
    manifest: null,
    snapshot: null,
    uploads: [],
    writtenFiles: {},
    authenticateCalls: 0,
    disconnectCalls: 0,
    getConnectionStatus() {
      return {
        configured: true,
        connected: true
      };
    },
    async authenticate() {
      this.authenticateCalls += 1;
      return { connected: true };
    },
    disconnect() {
      this.disconnectCalls += 1;
    },
    async readManifest() {
      return this.manifest;
    },
    async downloadSnapshot() {
      return this.snapshot;
    },
    async uploadSnapshot(payload) {
      this.uploads.push(payload);
      this.manifest = payload?.manifest || null;
      this.snapshot = payload?.snapshot || null;
      return { revision: payload?.manifest?.revision || '' };
    },
    async getAccessToken() {
      return 'mock-access-token';
    },
    async readJsonFile(fileName, accessToken) {
      if (fileName === 'snapshot.json') return this.snapshot;
      if (fileName === 'manifest.json') return this.manifest;
      return this.writtenFiles[fileName] || null;
    },
    async writeJsonFile(fileName, data, accessToken) {
      this.writtenFiles[fileName] = data;
    }
  };
}

test('runSync applies remote snapshot and uploads merged state', async () => {
  const db = createDbMock({
    sync_enabled: 'true',
    sync_provider: 'google-drive',
    sync_google_refresh_token: 'encrypted'
  });
  const provider = createProviderMock();
  provider.manifest = { revision: 'remote-1' };
  provider.snapshot = {
    templates: [{ sync_id: 'template-1', name: 'Remote Template', prompt: 'Prompt', updated_at: '2026-07-05T00:00:00.000Z' }],
    interactions: [{ conversation_id: 'conversation-1', turn_index: 1, model: 'model', prompt_text: 'Prompt', updated_at: '2026-07-05T00:00:00.000Z' }]
  };
  const dataChangedPayloads = [];
  const engine = new SyncEngine({
    db,
    provider,
    onDataChanged(payload) {
      dataChangedPayloads.push(payload);
    }
  });

  const status = await engine.runSync({ reason: 'manual', interactive: true });

  assert.equal(db.appliedSnapshots.length, 1);
  assert.equal(provider.uploads.length, 1);
  assert.equal(status.connected, true);
  assert.equal(status.syncing, false);
  assert.equal(dataChangedPayloads.length, 1);
  assert.equal(db.getSetting('sync_last_error'), '');
});

test('handleMutationEvent schedules sync only for completed interactions', async () => {
  const db = createDbMock({
    sync_enabled: 'true',
    sync_provider: 'google-drive',
    sync_google_refresh_token: 'encrypted'
  });
  const provider = createProviderMock();
  const engine = new SyncEngine({ db, provider });

  let scheduledReasons = [];
  engine.scheduleSync = async (reason) => {
    scheduledReasons.push(reason);
  };
  engine.initialize();

  db.triggerMutation({ entity: 'interaction', operation: 'upsert', row: { status: 'streaming' } });
  db.triggerMutation({ entity: 'interaction', operation: 'upsert', row: { status: 'completed' } });
  db.triggerMutation({ entity: 'template', operation: 'upsert', row: { id: 1 } });

  assert.deepEqual(scheduledReasons, ['boot', 'interaction:completed', 'template:upsert']);
});

test('runSync handles version 2 event-log syncing with segments', async () => {
  const db = createDbMock({
    sync_enabled: 'true',
    sync_provider: 'google-drive',
    sync_google_refresh_token: 'encrypted',
    sync_last_sync_at: '2026-07-26T11:00:00Z'
  });
  const provider = createProviderMock();
  provider.manifest = {
    format: 'promptcatcher.sync.snapshot',
    version: 2,
    revision: 'remote-2',
    updatedAt: '2026-07-26T12:00:00Z',
    interactionCount: 1,
    interactionSegments: [
      {
        fileName: 'interactions_segment_001.json',
        firstEventAt: '2026-07-26T12:00:00Z',
        lastUpdatedAt: '2026-07-26T12:00:00Z',
        sizeBytes: 150,
        isFull: false
      }
    ]
  };
  provider.snapshot = {
    templates: []
  };

  provider.writtenFiles['interactions_segment_001.json'] = {
    segmentId: 'interactions_segment_001.json',
    events: [
      {
        type: 'upsert',
        conversation_id: 'conversation-1',
        turn_index: 1,
        timestamp: '2026-07-26T12:00:00Z',
        data: {
          prompt_text: 'Remote interaction text',
          updated_at: '2026-07-26T12:00:00Z'
        }
      }
    ]
  };

  db.exportInteractionEventsSince = (sinceTimestamp) => {
    assert.equal(sinceTimestamp, '2026-07-26T11:00:00Z');
    return [
      {
        type: 'upsert',
        conversation_id: 'conversation-1',
        turn_index: 2,
        timestamp: '2026-07-26T13:00:00Z',
        data: {
          prompt_text: 'Local reply text',
          updated_at: '2026-07-26T13:00:00Z'
        }
      }
    ];
  };

  const engine = new SyncEngine({ db, provider });
  const status = await engine.runSync({ reason: 'manual', interactive: true });

  assert.equal(db.appliedEventsList.length, 1);
  assert.equal(db.appliedEventsList[0].conversation_id, 'conversation-1');
  assert.equal(db.appliedEventsList[0].data.prompt_text, 'Remote interaction text');

  assert.equal(provider.uploads.length, 1);
  const uploadedManifest = provider.uploads[0].manifest;
  assert.equal(uploadedManifest.version, 2);
  assert.equal(uploadedManifest.interactionSegments.length, 1);
  assert.equal(uploadedManifest.interactionSegments[0].fileName, 'interactions_segment_001.json');

  const uploadedSegmentData = provider.writtenFiles['interactions_segment_001.json'];
  assert.equal(uploadedSegmentData.events.length, 2);
  assert.equal(uploadedSegmentData.events[1].data.prompt_text, 'Local reply text');

  assert.equal(status.connected, true);
  assert.equal(status.syncing, false);
});

test('runSync aborts and reports error on active segment read failure', async () => {
  const db = createDbMock({
    sync_enabled: 'true',
    sync_provider: 'google-drive',
    sync_google_refresh_token: 'encrypted',
    sync_last_sync_at: '2026-07-26T11:00:00Z'
  });

  const provider = createProviderMock();
  provider.manifest = {
    format: 'promptcatcher.sync.snapshot',
    version: 2,
    revision: 'rev-remote-1',
    interactionSegments: [
      {
        fileName: 'interactions_segment_001.json',
        lastUpdatedAt: '2026-07-26T12:00:00Z',
        isFull: false
      }
    ]
  };
  provider.snapshot = { templates: [] };

  provider.readJsonFile = async (fileName) => {
    if (fileName === 'interactions_segment_001.json') {
      throw new Error('Transient read error');
    }
    return null;
  };

  db.exportInteractionEventsSince = (sinceTimestamp) => {
    return [
      {
        type: 'upsert',
        conversation_id: 'conversation-1',
        turn_index: 2,
        timestamp: '2026-07-26T13:00:00Z',
        data: {
          prompt_text: 'Local reply text',
          updated_at: '2026-07-26T13:00:00Z'
        }
      }
    ];
  };

  const engine = new SyncEngine({ db, provider });
  const status = await engine.runSync({ reason: 'manual', interactive: true });

  assert.equal(status.state, 'error');
  assert.match(status.lastError, /Transient read error/);
  assert.equal(provider.uploads.length, 0);
});

