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

  return {
    appliedSnapshots,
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
      return { revision: payload?.manifest?.revision || '' };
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
