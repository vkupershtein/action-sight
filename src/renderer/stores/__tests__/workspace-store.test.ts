import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceStore, type WorkspaceApi } from '../workspace-store';
import {
  formatOneOffPreviewText,
  getConversationTimestamp,
  getTemplateParams,
  isConversationUntitledOneOff,
  resolveConversationActionLabel,
  setTemplateParams
} from '../workspace-utils';
import type {
  ActionTemplate,
  AppTheme,
  ConversationMetadata,
  InteractionRecord,
  OneOffActionFolderSummary
} from '../../../types/electron-api';

/**
 * Create a controllable in-memory fake for the WorkspaceApi seam.
 * @param {object} [overrides] - Optional method overrides.
 * @returns {object}
 */
function createFakeWorkspaceApi(overrides: Partial<WorkspaceApi> = {}) {
  const notifications: Array<{ message: string; type: string }> = [];
  const appliedThemes: AppTheme[] = [];
  let savedTheme: AppTheme = 'light';
  let defaultTemplateId: string | number | null = null;
  let templates: ActionTemplate[] = [
    { id: 1, name: 'Summarize', prompt: 'Summarize {{input}}' },
    { id: 2, name: 'Chat', sync_id: 'chat-basic', prompt: '{{input}}' },
    { id: 3, name: 'Translate', prompt: 'Translate {{input}}' }
  ];

  const api: WorkspaceApi = {
    async getTemplates() {
      return templates;
    },
    async getDefaultTemplateId() {
      return defaultTemplateId;
    },
    async setDefaultTemplateId(id) {
      defaultTemplateId = id || null;
      return { success: true, id: defaultTemplateId };
    },
    async deleteTemplate(id) {
      templates = templates.filter((t) => t.id !== id);
      return { success: true };
    },
    async getConversationsCount() {
      return 2;
    },
    async getConversationsMetadata() {
      return [
        {
          conversation_id: 'conv-1',
          template_id: 2,
          template_name: 'Chat',
          title: 'First chat',
          model: 'openrouter/free',
          turn_count: 1,
          created_at: '2026-12-01T10:00:00.000Z'
        },
        {
          conversation_id: 'conv-2',
          template_id: 1,
          template_name: 'Summarize',
          title: 'Summary chat',
          model: 'openrouter/free',
          turn_count: 1,
          created_at: '2026-12-02T10:00:00.000Z'
        }
      ] as ConversationMetadata[];
    },
    async searchInteractions({ query }) {
      return {
        interactions: [
          {
            id: 10,
            conversation_id: `match-${query}`,
            turn_index: 1,
            template_id: 2,
            template_name: 'Chat',
            title: `Matched ${query}`,
            model: 'openrouter/free',
            prompt_text: query,
            status: 'completed',
            created_at: '2026-12-02T11:00:00.000Z'
          } as InteractionRecord
        ]
      };
    },
    async deleteInteractionConversation() {
      return { success: true };
    },
    async showConfirmDialog() {
      return { confirmed: true };
    },
    async getHotkey() {
      return 'CommandOrControl+Space';
    },
    async getAppVersion() {
      return '1.0.5';
    },
    async getAppTheme() {
      return savedTheme;
    },
    async setAppTheme(theme) {
      savedTheme = theme;
      return { success: true };
    },
    applyTheme(theme) {
      appliedThemes.push(theme);
    },
    async getOpenRouterAuthStatus() {
      return { connected: true };
    },
    async getSyncStatus() {
      return { enabled: false };
    },
    notify(message, type = 'info') {
      notifications.push({ message, type });
    },
    ...overrides
  };

  return { api, notifications, appliedThemes };
}

describe('WorkspaceStore', () => {
  it('orders pinned action first, then Chat, then remaining actions, and blocks deleting Chat', async () => {
    const fake = createFakeWorkspaceApi();
    const store = createWorkspaceStore(fake.api);
    await store.getState().initialize();

    assert.equal(store.getState().selectedToolId, 2);
    assert.deepEqual(
      store.getState().getOrderedTools().map((t) => t.name),
      ['Chat', 'Summarize', 'Translate']
    );

    await store.getState().toggleDefaultTemplate(3);
    assert.equal(store.getState().defaultTemplateId, 3);
    assert.deepEqual(
      store.getState().getOrderedTools().map((t) => t.name),
      ['Translate', 'Chat', 'Summarize']
    );

    const deletedChat = await store.getState().deleteTool(2);
    assert.equal(deletedChat, false);
    assert.equal(fake.notifications[fake.notifications.length - 1]?.type, 'warning');

    const deletedSummarize = await store.getState().deleteTool(1);
    assert.equal(deletedSummarize, true);
    assert.deepEqual(
      store.getState().templates.map((t) => t.id),
      [2, 3]
    );
  });

  it('discards stale search responses when inline search is closed before the query resolves', async () => {
    const deferred: { resolve: ((value: unknown) => void) | null } = { resolve: null };
    const fake = createFakeWorkspaceApi({
      searchInteractions() {
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      }
    });

    const store = createWorkspaceStore(fake.api);
    await store.getState().initialize();

    store.getState().openInlineSearch();
    const pendingSearch = store.getState().refreshHistoryList('slow');
    await store.getState().closeInlineSearch();

    deferred.resolve?.({
      interactions: [
        {
          id: 99,
          conversation_id: 'stale-search-result',
          turn_index: 1,
          template_id: 2,
          template_name: 'Chat',
          model: 'openrouter/free',
          prompt_text: 'stale',
          status: 'completed',
          created_at: '2026-12-02T12:00:00.000Z'
        }
      ]
    });
    await pendingSearch;

    assert.equal(store.getState().inlineSearchOpen, false);
    assert.equal(store.getState().activeHistoryQuery, '');
    assert.deepEqual(
      store.getState().historyConversations.map((c) => c.id),
      ['conv-2', 'conv-1']
    );
  });

  it('rolls back theme state when persisting the theme change fails', async () => {
    const fake = createFakeWorkspaceApi({
      async setAppTheme() {
        return { success: false, error: 'Disk full' };
      }
    });

    const store = createWorkspaceStore(fake.api);
    await store.getState().initialize();
    assert.equal(store.getState().theme, 'light');

    store.getState().setThemePreview('dark');
    await store.getState().toggleTheme();

    assert.equal(store.getState().theme, 'light');
    assert.equal(store.getState().themePreview, 'light');
    assert.equal(fake.appliedThemes[fake.appliedThemes.length - 1], 'light');
    assert.equal(fake.notifications[fake.notifications.length - 1]?.type, 'error');
  });

  it('maps syncEnabled, connected, syncing, and lastError from the real IPC sync status shape', async () => {
    const fake = createFakeWorkspaceApi({
      async getSyncStatus() {
        return { syncEnabled: true, connected: true, syncing: false, lastError: null };
      }
    });

    const store = createWorkspaceStore(fake.api);
    await store.getState().initialize();
    assert.equal(store.getState().syncStatus.enabled, true);
    assert.equal(store.getState().syncStatus.label, 'Synced');

    await store.getState().refreshSyncStatus({ syncEnabled: true, connected: true, syncing: true, lastError: null });
    assert.equal(store.getState().syncStatus.label, 'Syncing...');

    await store.getState().refreshSyncStatus({ syncEnabled: true, connected: true, syncing: false, lastError: 'Token expired' });
    assert.equal(store.getState().syncStatus.error, true);
    assert.equal(store.getState().syncStatus.label, 'Sync Error');
  });

  it('preserves sidebarCollapsed when exitReviewUiLayout is called while already in main mode', () => {
    const fake = createFakeWorkspaceApi();
    const store = createWorkspaceStore(fake.api);

    store.getState().setSidebarCollapsed(true);
    store.getState().exitReviewUiLayout();
    assert.equal(store.getState().sidebarCollapsed, true);

    store.getState().enterReviewUiLayout('review-compact');
    assert.equal(store.getState().uiMode, 'review-compact');
    assert.equal(store.getState().sidebarCollapsed, true);

    store.getState().exitReviewUiLayout();
    assert.equal(store.getState().uiMode, 'main');
    assert.equal(store.getState().sidebarCollapsed, true);

    store.getState().setSidebarCollapsed(false);
    store.getState().exitReviewUiLayout();
    assert.equal(store.getState().sidebarCollapsed, false);
  });

  it('reads fresh template parameters from localStorage even after prior reads in the same process', () => {
    const storageMap = new Map<string, string>();
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        }
      }
    });

    try {
      setTemplateParams(42, { Tone: 'Formal' });
      assert.deepEqual(getTemplateParams(42), { Tone: 'Formal' });

      storageMap.set('templateParams_42', JSON.stringify({ Tone: 'Casual' }));
      assert.deepEqual(getTemplateParams(42), { Tone: 'Casual' });
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('defaults contextCollapsed to false on fresh launch and avoids restoring cleared themePreview on failed save', async () => {
    const deferred: { resolve: ((value: unknown) => void) | null } = { resolve: null };
    const fake = createFakeWorkspaceApi({
      setAppTheme() {
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      }
    });

    const store = createWorkspaceStore(fake.api);
    assert.equal(store.getState().contextCollapsed, false);

    store.getState().setThemePreview('dark');
    const pendingToggle = store.getState().toggleTheme();
    store.getState().setThemePreview(null);
    deferred.resolve?.({ success: false, error: 'Save failed' });
    await pendingToggle;

    assert.equal(store.getState().theme, 'light');
    assert.equal(store.getState().themePreview, null);
  });

  it('preserves trailing and whitespace-only spaces in activeHistoryQuery while trimming API search queries', async () => {
    const searchCalls: string[] = [];
    let metadataCalls = 0;

    const fake = createFakeWorkspaceApi({
      async getConversationsMetadata() {
        metadataCalls += 1;
        return [
          {
            conversation_id: 'conv-1',
            template_id: 2,
            template_name: 'Chat',
            title: 'First chat',
            model: 'openrouter/free',
            turn_count: 1,
            created_at: '2026-12-01T10:00:00.000Z'
          }
        ] as ConversationMetadata[];
      },
      async searchInteractions({ query }) {
        searchCalls.push(query);
        return {
          interactions: [
            {
              id: 10,
              conversation_id: `match-${query}`,
              turn_index: 1,
              template_id: 2,
              template_name: 'Chat',
              title: `Matched ${query}`,
              model: 'openrouter/free',
              prompt_text: query,
              status: 'completed',
              created_at: '2026-12-02T11:00:00.000Z'
            } as InteractionRecord
          ]
        };
      }
    });

    const store = createWorkspaceStore(fake.api);
    await store.getState().initialize();
    metadataCalls = 0;

    await store.getState().refreshHistoryList('hello ');
    assert.equal(store.getState().activeHistoryQuery, 'hello ');
    assert.deepEqual(searchCalls, ['hello']);

    store.getState().setHistoryHasMore(true);
    await store.getState().loadMoreHistory();
    assert.equal(store.getState().activeHistoryQuery, 'hello ');
    assert.deepEqual(searchCalls, ['hello', 'hello']);

    await store.getState().refreshHistoryList('hello world');
    assert.equal(store.getState().activeHistoryQuery, 'hello world');
    assert.deepEqual(searchCalls, ['hello', 'hello', 'hello world']);

    await store.getState().refreshHistoryList('   ');
    assert.equal(store.getState().activeHistoryQuery, '   ');
    assert.equal(metadataCalls, 1);
    assert.deepEqual(searchCalls, ['hello', 'hello', 'hello world']);
  });

  it('extracts timestamps from latest_time, updated_at, and created_at and formats one-off previews', () => {
    const templates = [
      { id: 1, name: 'Fix Grammar', prompt: 'Fix', allowPreSendInput: false, allowScreenshotInput: false, enableWebSearch: false, enableWebFetch: false },
      { id: 2, name: 'Chat', sync_id: 'chat-basic', prompt: '{{input}}', allowPreSendInput: false, allowScreenshotInput: false, enableWebSearch: false, enableWebFetch: false }
    ];
    const oneOff: ConversationMetadata = {
      conversation_id: 'one-off-1',
      template_id: 1,
      template_name: 'Old Name',
      title: null,
      model: 'openai/gpt-4o',
      latest_time: '2026-12-28T10:00:00.000Z',
      preview_text: '## Hello\n   world from   action'
    };

    assert.equal(getConversationTimestamp(oneOff), '2026-12-28T10:00:00.000Z');
    assert.equal(isConversationUntitledOneOff(oneOff, templates), true);
    assert.equal(resolveConversationActionLabel(oneOff, templates), 'Fix Grammar');
    assert.equal(formatOneOffPreviewText(oneOff), 'Hello world from action');

    const chatItem: ConversationMetadata = {
      conversation_id: 'chat-1',
      template_id: 2,
      template_name: 'Chat',
      title: null,
      model: 'openai/gpt-4o',
      created_at: '2026-12-28T09:00:00.000Z'
    };
    assert.equal(getConversationTimestamp(chatItem), '2026-12-28T09:00:00.000Z');
    assert.equal(isConversationUntitledOneOff(chatItem, templates), false);
  });

  it('starts folders collapsed, promotes titled one-offs into regular chats, and auto-expands on reveal', async () => {
    let folders: OneOffActionFolderSummary[] = [
      {
        folderKey: 'action:1',
        templateId: 1,
        name: 'Summarize',
        isDeletedGroup: false,
        count: 6,
        latestTime: '2026-12-28T12:00:00.000Z'
      }
    ];
    const folderItems: ConversationMetadata[] = Array.from({ length: 6 }, (_, index) => ({
      conversation_id: `oneoff-${index + 1}`,
      template_id: 1,
      template_name: 'Summarize',
      title: null,
      model: 'openai/gpt-4o',
      updated_at: `2026-12-28T1${index}:00:00.000Z`,
      preview_text: `Task ${index + 1}`
    }));

    const fake = createFakeWorkspaceApi({
      async getRegularConversationsCount() {
        return 1;
      },
      async getRegularConversationsMetadata() {
        return [
          {
            conversation_id: 'regular-1',
            template_id: 2,
            template_name: 'Chat',
            title: 'Normal Chat',
            model: 'openai/gpt-4o',
            updated_at: '2026-12-28T11:00:00.000Z'
          }
        ];
      },
      async getOneOffActionFolders() {
        return folders;
      },
      async getOneOffFolderConversations(folderKey) {
        return folderKey === 'action:1' ? folderItems : [];
      }
    });

    const store = createWorkspaceStore(fake.api);
    await store.getState().initialize();

    assert.deepEqual(store.getState().expandedFolderKeys, []);
    assert.equal(store.getState().folderDisplayLimit, 5);
    assert.equal(store.getState().oneOffFolders.length, 1);
    assert.deepEqual(store.getState().historyConversations.map((c) => c.id), ['regular-1']);

    await store.getState().revealOneOffConversation('oneoff-1', 'action:1');
    assert.deepEqual(store.getState().expandedFolderKeys, ['action:1']);
    assert.equal(store.getState().folderItemDisplayLimits['action:1'], 6);

    folders = [
      { ...folders[0], count: 5 }
    ];
    store.getState().upsertInteraction({
      id: 201,
      conversation_id: 'oneoff-1',
      turn_index: 2,
      template_id: 1,
      template_name: 'Summarize',
      title: 'Promoted Follow-up',
      model: 'openai/gpt-4o',
      prompt_text: 'Tell me more',
      status: 'completed',
      updated_at: '2026-12-28T16:00:00.000Z'
    });

    assert.ok(store.getState().historyConversations.some((c) => c.id === 'oneoff-1'));
    assert.ok(!(store.getState().folderItemsByKey['action:1'] || []).some((c) => c.id === 'oneoff-1'));
  });
});
