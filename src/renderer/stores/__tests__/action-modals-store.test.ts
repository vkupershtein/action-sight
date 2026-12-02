import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalogPreview,
  createActionModalsStore,
  filterCatalogItems,
  getCatalogCategories,
  groupCatalogItems,
  type ActionModalsApi,
  type CatalogTemplateItem
} from '../action-modals-store';
import type { ActionTemplate, ActionTemplateInput } from '../../../types/electron-api';

/**
 * Create an in-memory fake for the ActionModalsApi seam.
 * @param {object} [initial] - Optional initial catalog and templates.
 * @returns {object}
 */
function createFakeActionModalsApi(initial?: {
  templates?: ActionTemplate[];
  catalog?: { templates: CatalogTemplateItem[]; categories?: string[] };
  failAdd?: string | null;
}) {
  const templates: ActionTemplate[] = [...(initial?.templates ?? [])];
  let nextId = templates.reduce((max, item) => Math.max(max, item.id), 0) + 1;
  let catalog = initial?.catalog ?? { templates: [], categories: [] };
  let hotkeyDisabledCount = 0;
  let hotkeyEnabledCount = 0;
  const notifications: Array<{ message: string; type?: string }> = [];
  const changedCalls: Array<number | null | undefined> = [];
  let catalogUpdatedCb: ((payload?: { catalog?: Record<string, unknown> }) => void) | null = null;

  const api: ActionModalsApi = {
    async getTemplates() {
      return [...templates];
    },
    async addTemplate(input: ActionTemplateInput) {
      if (initial?.failAdd) {
        throw new Error(initial.failAdd);
      }
      const created: ActionTemplate = {
        ...input,
        id: nextId++
      };
      templates.push(created);
      return created;
    },
    async updateTemplate(id: number, input: Partial<ActionTemplateInput>) {
      const idx = templates.findIndex((item) => item.id === id);
      if (idx >= 0) {
        templates[idx] = { ...templates[idx], ...input };
      }
      return { success: true };
    },
    async getPromptTemplateCatalog() {
      return catalog as unknown as Record<string, unknown>;
    },
    onPromptTemplateCatalogUpdated(cb) {
      catalogUpdatedCb = cb;
    },
    async disableHotkey() {
      hotkeyDisabledCount += 1;
    },
    async enableHotkey() {
      hotkeyEnabledCount += 1;
    },
    notify(message, type) {
      notifications.push({ message, type });
    },
    onTemplatesChanged(editedId) {
      changedCalls.push(editedId);
    }
  };

  return {
    api,
    templates,
    notifications,
    changedCalls,
    getHotkeyCounts() {
      return { disabled: hotkeyDisabledCount, enabled: hotkeyEnabledCount };
    },
    emitCatalogUpdate(nextCatalog: { templates: CatalogTemplateItem[]; categories?: string[] }) {
      catalog = nextCatalog;
      catalogUpdatedCb?.({ catalog: nextCatalog as unknown as Record<string, unknown> });
    }
  };
}

describe('ActionModalsStore', () => {
  it('loads catalog, filters/groups items, and tracks installed state on install', async () => {
    const fake = createFakeActionModalsApi({
      templates: [{ id: 1, name: 'Chat', prompt: '{{input}}' }],
      catalog: {
        categories: ['Writing', 'Research'],
        templates: [
          {
            id: 'cat-1',
            name: 'Improve Writing',
            description: 'Polish grammar and tone',
            prompt: 'Improve: {{input}}',
            category: 'Writing',
            enableWebSearch: false
          },
          {
            id: 'cat-2',
            name: 'Deep Research',
            prompt: 'Research thoroughly: {{input}}',
            category: 'Research',
            enableWebSearch: true,
            reasoningEffort: 'medium'
          }
        ]
      }
    });

    const store = createActionModalsStore(fake.api);
    await store.getState().initializeCatalog();
    await store.getState().openCatalog();

    assert.equal(store.getState().catalogOpen, true);
    assert.deepEqual(getCatalogCategories(store.getState().catalog), ['Writing', 'Research']);
    assert.equal(buildCatalogPreview(store.getState().catalog.templates[0]), 'Polish grammar and tone');

    const researchOnly = filterCatalogItems(store.getState().catalog, 'research', 'Research');
    assert.equal(researchOnly.length, 1);
    assert.equal(groupCatalogItems(researchOnly)[0][0], 'Research');

    const installed = await store.getState().installCatalogTemplate(researchOnly[0]);
    assert.equal(installed, true);
    assert.ok(store.getState().installedTemplateKeys.includes('deep research'));
    assert.equal(fake.changedCalls.length, 1);
    assert.equal(fake.notifications[0].message, 'Added action: Deep Research');
  });

  it('handles add/edit template lifecycle, built-in Chat protection, and hotkey recording', async () => {
    const fake = createFakeActionModalsApi({
      templates: [
        {
          id: 7,
          name: 'Chat',
          prompt: '{{input}}',
          allow_pre_send_input: 1,
          enable_web_search: 1,
          reasoning_effort: 'medium'
        }
      ]
    });

    const store = createActionModalsStore(fake.api);
    await store.getState().openEditTemplate(fake.templates[0]);

    assert.equal(store.getState().templateModalOpen, true);
    assert.equal(store.getState().isChatTemplate, true);
    assert.equal(store.getState().draft.reasoningEffort, 'medium');
    assert.equal(store.getState().draft.enableWebAccess, true);

    await store.getState().toggleHotkeyRecording();
    assert.equal(store.getState().isRecordingHotkey, true);
    assert.equal(fake.getHotkeyCounts().disabled, 1);

    await store.getState().handleRecordedHotkey({ incomplete: true, hotkey: 'Control' });
    assert.equal(store.getState().recordingPreviewHotkey, 'Control');
    assert.equal(store.getState().isRecordingHotkey, true);

    await store.getState().handleRecordedHotkey({ hotkey: 'Control+Shift+C' });
    assert.equal(store.getState().isRecordingHotkey, false);
    assert.equal(store.getState().draft.templateHotkey, 'Control+Shift+C');
    assert.equal(fake.getHotkeyCounts().enabled, 1);

    store.getState().updateDraft({ prompt: 'Updated: {{input}}' });
    const saved = await store.getState().submitTemplateForm();
    assert.equal(saved, true);
    assert.equal(store.getState().templateModalOpen, false);
    assert.equal(fake.templates[0].prompt, 'Updated: {{input}}');
    assert.deepEqual(fake.changedCalls, [7]);
  });

  it('re-enables global hotkey when closing modal mid-recording and surfaces save errors', async () => {
    const fake = createFakeActionModalsApi({ failAdd: 'Duplicate action name' });
    const store = createActionModalsStore(fake.api);

    await store.getState().openAddTemplate();
    await store.getState().toggleHotkeyRecording();
    await store.getState().closeTemplateModal();
    assert.equal(fake.getHotkeyCounts().disabled, 1);
    assert.equal(fake.getHotkeyCounts().enabled, 1);

    await store.getState().openAddTemplate();
    store.getState().updateDraft({ name: 'Dup', prompt: 'Hello {{input}}' });
    const ok = await store.getState().submitTemplateForm();
    assert.equal(ok, false);
    assert.equal(store.getState().templateModalOpen, true);
    assert.equal(store.getState().hotkeyStatus?.type, 'error');
    assert.equal(store.getState().hotkeyStatus?.message, 'Duplicate action name');
  });
});
