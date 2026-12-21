import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ActionTemplate, ActionTemplateInput } from '../../types/electron-api';
import { normalizeReasoningEffort } from './workspace-utils';

export interface CatalogTemplateItem {
  id: string;
  name: string;
  description?: string;
  prompt: string;
  category?: string;
  allowPreSendInput?: boolean;
  allow_pre_send_input?: boolean | number;
  allowImageInput?: boolean;
  allow_image_input?: boolean | number;
  allowPdfInput?: boolean;
  allow_pdf_input?: boolean | number;
  allowScreenshotInput?: boolean;
  allow_screenshot_input?: boolean | number;
  enableWebSearch?: boolean;
  enable_web_search?: boolean | number;
  enableWebFetch?: boolean;
  enable_web_fetch?: boolean | number;
  reasoningEffort?: string | null;
  reasoning_effort?: string | null;
}

export interface NormalizedCatalog {
  templates: CatalogTemplateItem[];
  categories: string[];
}

export interface HotkeyStatusNotice {
  message: string;
  type: 'info' | 'success' | 'error';
}

export interface ParsedAcceleratorResult {
  incomplete?: boolean;
  hotkey?: string | null;
  error?: string | null;
}

export interface ActionModalsApi {
  getTemplates?: () => Promise<ActionTemplate[]>;
  addTemplate?: (template: ActionTemplateInput) => Promise<unknown>;
  updateTemplate?: (id: number, template: Partial<ActionTemplateInput>) => Promise<unknown>;
  getPromptTemplateCatalog?: () => Promise<Record<string, unknown> | null | undefined>;
  onPromptTemplateCatalogUpdated?: (callback: (payload?: { catalog?: Record<string, unknown> }) => void) => void;
  disableHotkey?: () => Promise<unknown>;
  enableHotkey?: () => Promise<unknown>;
  notify?: (message: string, type?: 'info' | 'success' | 'error') => void;
  onTemplatesChanged?: (editedTemplateId?: number | null) => Promise<void> | void;
}

export interface TemplateFormDraft {
  name: string;
  prompt: string;
  templateHotkey: string | null;
  reasoningEffort: string;
  allowPreSendInput: boolean;
  allowScreenshotInput: boolean;
  enableWebAccess: boolean;
}

export interface ActionModalsState {
  catalog: NormalizedCatalog;
  installedTemplateKeys: string[];
  catalogOpen: boolean;
  catalogSearch: string;
  catalogCategory: string;
  templateModalOpen: boolean;
  editingTemplateId: number | null;
  isChatTemplate: boolean;
  draft: TemplateFormDraft;
  isRecordingHotkey: boolean;
  recordingPreviewHotkey: string | null;
  hotkeyStatus: HotkeyStatusNotice | null;
  isSubmittingTemplate: boolean;
  initializeCatalog: () => Promise<void>;
  refreshInstalledTemplates: () => Promise<void>;
  openCatalog: () => Promise<void>;
  closeCatalog: () => void;
  setCatalogSearch: (search: string) => void;
  setCatalogCategory: (category: string) => void;
  installCatalogTemplate: (item: CatalogTemplateItem) => Promise<boolean>;
  openAddTemplate: () => Promise<void>;
  openEditTemplate: (template: ActionTemplate) => Promise<void>;
  closeTemplateModal: () => Promise<void>;
  updateDraft: (patch: Partial<TemplateFormDraft>) => void;
  toggleHotkeyRecording: () => Promise<void>;
  handleRecordedHotkey: (parsed: ParsedAcceleratorResult) => Promise<void>;
  clearTemplateHotkey: () => void;
  submitTemplateForm: () => Promise<boolean>;
}

export type ActionModalsStore = StoreApi<ActionModalsState>;

const EMPTY_DRAFT: TemplateFormDraft = {
  name: '',
  prompt: '',
  templateHotkey: null,
  reasoningEffort: 'none',
  allowPreSendInput: false,
  allowScreenshotInput: false,
  enableWebAccess: false
};

/**
 * Determine whether a template represents the protected built-in Chat action.
 * @param {Partial<ActionTemplate> | null | undefined} template - Template candidate.
 * @returns {boolean}
 */
export function isBuiltInChatTemplate(template: Partial<ActionTemplate> | null | undefined): boolean {
  return String(template?.name || '').trim().toLowerCase() === 'chat';
}

/**
 * Normalize raw catalog payload ensuring templates and categories arrays exist.
 * @param {unknown} payload - Raw catalog payload.
 * @returns {NormalizedCatalog}
 */
export function normalizeCatalog(payload: unknown): NormalizedCatalog {
  if (!payload || typeof payload !== 'object') {
    return { templates: [], categories: [] };
  }
  const record = payload as Record<string, unknown>;
  const templates = Array.isArray(record.templates) ? (record.templates as CatalogTemplateItem[]) : [];
  const categories = Array.isArray(record.categories)
    ? record.categories.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  return { templates, categories };
}

/**
 * Resolve category list for the Action Library dropdown.
 * @param {NormalizedCatalog} catalog - Normalized catalog.
 * @returns {string[]}
 */
export function getCatalogCategories(catalog: NormalizedCatalog): string[] {
  if (catalog.categories.length > 0) {
    return catalog.categories;
  }
  return Array.from(
    new Set(
      catalog.templates
        .map((item) => item.category)
        .filter((category): category is string => typeof category === 'string' && category.trim().length > 0)
    )
  );
}

/**
 * Filter catalog templates by search query and category.
 * @param {NormalizedCatalog} catalog - Normalized catalog.
 * @param {string} search - Search query text.
 * @param {string} category - Selected category or 'all'.
 * @returns {CatalogTemplateItem[]}
 */
export function filterCatalogItems(
  catalog: NormalizedCatalog,
  search: string,
  category: string
): CatalogTemplateItem[] {
  const normalizedSearch = String(search || '').trim().toLowerCase();
  const normalizedCategory = category || 'all';

  return catalog.templates.filter((item) => {
    const matchesCategory = normalizedCategory === 'all' || item.category === normalizedCategory;
    if (!matchesCategory) return false;
    if (!normalizedSearch) return true;
    const haystack = `${item.name} ${item.description || ''} ${item.prompt || ''}`.toLowerCase();
    return haystack.includes(normalizedSearch);
  });
}

/**
 * Group catalog templates by category preserving insertion order.
 * @param {CatalogTemplateItem[]} items - Filtered catalog items.
 * @returns {Array<[string, CatalogTemplateItem[]]>}
 */
export function groupCatalogItems(items: CatalogTemplateItem[]): Array<[string, CatalogTemplateItem[]]> {
  const grouped = new Map<string, CatalogTemplateItem[]>();
  for (const item of items) {
    const group = item.category || 'Other';
    const existing = grouped.get(group);
    if (existing) {
      existing.push(item);
    } else {
      grouped.set(group, [item]);
    }
  }
  return Array.from(grouped.entries());
}

/**
 * Build a normalized lowercase identity key for installed-state matching.
 * @param {{ name?: string | null } | null | undefined} template - Template or catalog item.
 * @returns {string}
 */
export function buildTemplateIdentityKey(template: { name?: string | null } | null | undefined): string {
  return String(template?.name || '').trim().toLowerCase();
}

/**
 * Build compact preview text for one catalog card.
 * @param {CatalogTemplateItem} item - Catalog item.
 * @returns {string}
 */
export function buildCatalogPreview(item: CatalogTemplateItem): string {
  const description = String(item?.description || '').trim();
  if (description) return description;

  const prompt = String(item?.prompt || '').replace(/\s+/g, ' ').trim();
  if (!prompt) return '';
  return prompt.length > 120 ? `${prompt.slice(0, 120)}...` : prompt;
}

/**
 * Normalize one catalog item into a safe addTemplate IPC payload.
 * @param {CatalogTemplateItem | null | undefined} item - Catalog item.
 * @returns {ActionTemplateInput | null}
 */
export function normalizeCatalogTemplateForAdd(item: CatalogTemplateItem | null | undefined): ActionTemplateInput | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return null;
  }

  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
  if (!name || !prompt) {
    return null;
  }

  const webEnabled = Boolean(
    item.enableWebSearch ?? item.enable_web_search ?? item.enableWebFetch ?? item.enable_web_fetch
  );

  return {
    name,
    prompt,
    allowPreSendInput: Boolean(
      item.allowPreSendInput
      ?? item.allow_pre_send_input
      ?? item.allowImageInput
      ?? item.allow_image_input
      ?? item.allowPdfInput
      ?? item.allow_pdf_input
    ),
    allowScreenshotInput: Boolean(item.allowScreenshotInput ?? item.allow_screenshot_input),
    enableWebSearch: webEnabled,
    enableWebFetch: webEnabled,
    reasoningEffort: item.reasoningEffort ?? item.reasoning_effort ?? null
  } as unknown as ActionTemplateInput;
}

/**
 * Normalize a raw template hotkey string to a trimmed string or null.
 * @param {string | null | undefined} value - Raw hotkey string.
 * @returns {string | null}
 */
export function normalizeTemplateHotkey(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Build initial form draft from an existing ActionTemplate for editing.
 * @param {ActionTemplate} template - Template being edited.
 * @returns {TemplateFormDraft}
 */
function buildDraftFromTemplate(template: ActionTemplate): TemplateFormDraft {
  const rawRecord = template as unknown as Record<string, unknown>;
  const allowPreSendInput = Boolean(
    rawRecord.allowPreSendInput
    ?? template.allow_pre_send_input
    ?? rawRecord.allowImageInput
    ?? template.allow_image_input
    ?? rawRecord.allowPdfInput
    ?? template.allow_pdf_input
  );
  const allowScreenshotInput = Boolean(
    rawRecord.allowScreenshotInput ?? template.allow_screenshot_input
  );
  const enableWebAccess = Boolean(
    rawRecord.enableWebSearch
    ?? template.enable_web_search
    ?? rawRecord.enableWebFetch
    ?? template.enable_web_fetch
  );
  const reasoningEffort = normalizeReasoningEffort(rawRecord.reasoningEffort ?? template.reasoning_effort);
  const templateHotkey = normalizeTemplateHotkey(
    (rawRecord.templateHotkey as string | null | undefined) ?? template.template_hotkey
  );

  return {
    name: String(template.name || ''),
    prompt: String(template.prompt || ''),
    templateHotkey,
    reasoningEffort,
    allowPreSendInput,
    allowScreenshotInput,
    enableWebAccess
  };
}

/**
 * Create a framework-agnostic Zustand store owning Action Library and Add/Edit Action modal state.
 * @param {ActionModalsApi} api - Injected IPC and notification seam.
 * @returns {ActionModalsStore}
 */
export function createActionModalsStore(api: ActionModalsApi): ActionModalsStore {
  let catalogSubscribed = false;

  return createStore<ActionModalsState>((set, get) => ({
    catalog: { templates: [], categories: [] },
    installedTemplateKeys: [],
    catalogOpen: false,
    catalogSearch: '',
    catalogCategory: 'all',
    templateModalOpen: false,
    editingTemplateId: null,
    isChatTemplate: false,
    draft: { ...EMPTY_DRAFT },
    isRecordingHotkey: false,
    recordingPreviewHotkey: null,
    hotkeyStatus: null,
    isSubmittingTemplate: false,

    async initializeCatalog() {
      try {
        if (api.getPromptTemplateCatalog) {
          const raw = await api.getPromptTemplateCatalog();
          set({ catalog: normalizeCatalog(raw) });
        }
        await get().refreshInstalledTemplates();
      } catch {
        // Preserve empty catalog on initial fetch failure.
      }

      if (!catalogSubscribed && api.onPromptTemplateCatalogUpdated) {
        catalogSubscribed = true;
        api.onPromptTemplateCatalogUpdated((payload) => {
          if (payload?.catalog) {
            set({ catalog: normalizeCatalog(payload.catalog) });
          }
        });
      }
    },

    async refreshInstalledTemplates() {
      if (!api.getTemplates) return;
      try {
        const installed = await api.getTemplates();
        const keys = new Set<string>();
        if (Array.isArray(installed)) {
          for (const template of installed) {
            const key = buildTemplateIdentityKey(template);
            if (key) keys.add(key);
          }
        }
        set({ installedTemplateKeys: Array.from(keys) });
      } catch {
        // Keep existing installed cache on transient read failure.
      }
    },

    async openCatalog() {
      await get().refreshInstalledTemplates();
      set({ catalogOpen: true });
    },

    closeCatalog() {
      set({ catalogOpen: false });
    },

    setCatalogSearch(search: string) {
      set({ catalogSearch: search });
    },

    setCatalogCategory(category: string) {
      set({ catalogCategory: category || 'all' });
    },

    async installCatalogTemplate(item: CatalogTemplateItem) {
      const templateData = normalizeCatalogTemplateForAdd(item);
      if (!templateData) {
        api.notify?.('Action entry is invalid and cannot be added.', 'error');
        return false;
      }

      try {
        if (!api.addTemplate) return false;
        await api.addTemplate(templateData);
        await get().refreshInstalledTemplates();
        await api.onTemplatesChanged?.(null);
        api.notify?.(`Added action: ${item.name}`, 'info');
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to add action from library';
        api.notify?.(message || 'Failed to add action from library', 'error');
        return false;
      }
    },

    async openAddTemplate() {
      if (get().isRecordingHotkey) {
        await api.enableHotkey?.();
      }
      set({
        templateModalOpen: true,
        editingTemplateId: null,
        isChatTemplate: false,
        draft: { ...EMPTY_DRAFT },
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        hotkeyStatus: null,
        isSubmittingTemplate: false
      });
    },

    async openEditTemplate(template: ActionTemplate) {
      if (get().isRecordingHotkey) {
        await api.enableHotkey?.();
      }
      set({
        templateModalOpen: true,
        editingTemplateId: template.id,
        isChatTemplate: isBuiltInChatTemplate(template),
        draft: buildDraftFromTemplate(template),
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        hotkeyStatus: null,
        isSubmittingTemplate: false
      });
    },

    async closeTemplateModal() {
      const wasRecording = get().isRecordingHotkey;
      set({
        templateModalOpen: false,
        editingTemplateId: null,
        isChatTemplate: false,
        draft: { ...EMPTY_DRAFT },
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        hotkeyStatus: null,
        isSubmittingTemplate: false
      });
      if (wasRecording) {
        await api.enableHotkey?.();
      }
    },

    updateDraft(patch: Partial<TemplateFormDraft>) {
      set((state) => ({
        draft: { ...state.draft, ...patch }
      }));
    },

    async toggleHotkeyRecording() {
      if (get().isRecordingHotkey) {
        set({
          isRecordingHotkey: false,
          recordingPreviewHotkey: null
        });
        await api.enableHotkey?.();
        return;
      }

      await api.disableHotkey?.();
      set({
        isRecordingHotkey: true,
        recordingPreviewHotkey: null,
        hotkeyStatus: {
          message: 'Press your desired key combination...',
          type: 'info'
        }
      });
    },

    async handleRecordedHotkey(parsed: ParsedAcceleratorResult) {
      if (!get().isRecordingHotkey) return;

      if (parsed.incomplete) {
        set({
          recordingPreviewHotkey: normalizeTemplateHotkey(parsed.hotkey)
        });
        return;
      }

      if (parsed.error) {
        set({
          isRecordingHotkey: false,
          recordingPreviewHotkey: null,
          hotkeyStatus: { message: parsed.error, type: 'error' }
        });
        await api.enableHotkey?.();
        return;
      }

      const normalized = normalizeTemplateHotkey(parsed.hotkey);
      set((state) => ({
        isRecordingHotkey: false,
        recordingPreviewHotkey: null,
        draft: { ...state.draft, templateHotkey: normalized },
        hotkeyStatus: { message: 'Action hotkey recorded.', type: 'success' }
      }));
      await api.enableHotkey?.();
    },

    clearTemplateHotkey() {
      set((state) => ({
        draft: { ...state.draft, templateHotkey: null },
        hotkeyStatus: null
      }));
    },

    async submitTemplateForm() {
      const { draft, editingTemplateId, isSubmittingTemplate } = get();
      if (isSubmittingTemplate) return false;
      if (!draft.name.trim() || !draft.prompt.trim()) return false;

      const templatePayload = {
        name: draft.name,
        prompt: draft.prompt,
        templateHotkey: draft.templateHotkey,
        allowPreSendInput: draft.allowPreSendInput,
        allowScreenshotInput: draft.allowScreenshotInput,
        enableWebSearch: draft.enableWebAccess,
        enableWebFetch: draft.enableWebAccess,
        reasoningEffort: draft.reasoningEffort || null
      } as unknown as ActionTemplateInput;

      set({ isSubmittingTemplate: true });
      try {
        if (editingTemplateId !== null) {
          await api.updateTemplate?.(editingTemplateId, templatePayload);
        } else {
          await api.addTemplate?.(templatePayload);
        }
        await get().refreshInstalledTemplates();
        await api.onTemplatesChanged?.(editingTemplateId);
        await get().closeTemplateModal();
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Error saving action';
        set({
          isSubmittingTemplate: false,
          hotkeyStatus: { message: message || 'Error saving action', type: 'error' }
        });
        return false;
      }
    }
  }));
}
