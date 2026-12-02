import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { extractParameters, formatHotkeyForDisplay } from '../modules/utils.js';
import { getOrderedToolsForSidebar, getTemplateParams, setTemplateParams } from '../stores/workspace-utils';
import { useVanillaStore } from '../stores/use-store';
import type { ModelCatalogState, ModelCatalogStore } from '../stores/model-catalog-store';
import type { ActionTemplate } from '../../types/electron-api';
import { ParameterDropdown } from './ParameterDropdown';

interface ExtractedParam {
  name: string;
  options: string[];
}

type SelectorItem =
  | { isInline: true; promptText: string }
  | { isInline: false; template: ActionTemplate };

export interface QuickAccessAppProps {
  modelStore: ModelCatalogStore;
  capturedText: string;
}

const selectModelId = (state: ModelCatalogState) => state.selectedModelId;
const selectGroupedOptions = (state: ModelCatalogState) => state.groupedOptions;
const selectChatGptModels = (state: ModelCatalogState) => state.chatGptModels;

/**
 * Filter ordered templates by query and prepend an inline prompt option when no exact title matches.
 * @param {ActionTemplate[]} templates - All loaded templates.
 * @param {number | null} defaultTemplateId - Currently pinned default template ID.
 * @param {string} searchQuery - Raw user query from the search box.
 * @returns {SelectorItem[]}
 */
function buildFilteredItems(
  templates: ActionTemplate[],
  defaultTemplateId: number | null,
  searchQuery: string
): SelectorItem[] {
  const ordered = getOrderedToolsForSidebar(templates, defaultTemplateId) as ActionTemplate[];
  const query = searchQuery.trim().toLowerCase();

  if (!query) {
    return ordered.map((template) => ({ isInline: false, template }));
  }

  const exactMatch = ordered.some((template) => (template.name || '').trim().toLowerCase() === query);
  const matches: SelectorItem[] = ordered
    .filter((template) => `${template.name || ''} ${template.prompt || ''}`.toLowerCase().includes(query))
    .map((template) => ({ isInline: false, template }));

  if (!exactMatch) {
    return [{ isInline: true, promptText: searchQuery.trim() }, ...matches];
  }

  return matches;
}

/**
 * Build a stable key identifying one open inline parameter dropdown.
 * @param {number} templateId - Owning template ID.
 * @param {string} paramName - Parameter name.
 * @returns {string}
 */
function getParamKey(templateId: number, paramName: string): string {
  return `${templateId}:${paramName}`;
}

/**
 * Render the Quick Access vertical command palette powered by Preact and ModelCatalogStore.
 * @param {QuickAccessAppProps} props - Store and captured text props.
 * @returns {import('preact').JSX.Element}
 */
export function QuickAccessApp({ modelStore, capturedText }: QuickAccessAppProps) {
  const [templates, setTemplates] = useState<ActionTemplate[]>([]);
  const [defaultTemplateId, setDefaultTemplateId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [inputRevision, setInputRevision] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [scrollRequest, setScrollRequest] = useState(0);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [openParamKey, setOpenParamKey] = useState<string | null>(null);
  const [paramRevision, setParamRevision] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [statusType, setStatusType] = useState<'info' | 'error'>('info');

  const selectedModelId = useVanillaStore(modelStore, selectModelId);
  const groupedOptions = useVanillaStore(modelStore, selectGroupedOptions);
  const chatGptModels = useVanillaStore(modelStore, selectChatGptModels);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const providerWrapRef = useRef<HTMLDivElement>(null);
  const providerDropdownRef = useRef<HTMLDivElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pendingMenuFocusRef = useRef<'first' | 'last' | null>(null);

  const filteredItems = useMemo(
    () => buildFilteredItems(templates, defaultTemplateId, searchQuery),
    [templates, defaultTemplateId, searchQuery, inputRevision]
  );

  const effectiveSelectedIndex =
    filteredItems.length === 0 ? 0 : Math.min(selectedIndex, filteredItems.length - 1);

  const providerLabel = useMemo(
    () => modelStore.getState().resolveLabel(selectedModelId, 'Select'),
    [modelStore, selectedModelId, chatGptModels]
  );

  const focusActionNavigation = useCallback(() => {
    searchInputRef.current?.focus({ preventScroll: true });
  }, []);

  const closeAllMenus = useCallback(() => {
    setOpenParamKey(null);
    setProviderMenuOpen(false);
  }, []);

  const cancelSelection = useCallback(() => {
    void window.electronAPI.templateSelectionCancelled();
  }, []);

  const confirmSelectionAt = useCallback(
    (index: number) => {
      const currentItem = filteredItems[index];
      if (!currentItem) {
        return;
      }

      if (currentItem.isInline) {
        const inlineInstruction = currentItem.promptText;
        if (!inlineInstruction) {
          setStatusMessage('Inline action requires instruction text.');
          setStatusType('error');
          return;
        }

        void window.electronAPI.templateSelected(null, capturedText, {
          executionMode: 'inline',
          inlineInstruction
        });
        return;
      }

      const selectedTemplate = currentItem.template;
      localStorage.setItem('lastSelectedTemplateId', selectedTemplate.id.toString());
      void window.electronAPI.templateSelected(selectedTemplate, capturedText, {
        executionMode: 'template'
      });
    },
    [capturedText, filteredItems]
  );

  const toggleDefault = useCallback(
    async (template: ActionTemplate) => {
      if (!template?.id) {
        return;
      }

      try {
        const nextId = defaultTemplateId === template.id ? '' : String(template.id);
        const result = await window.electronAPI.setDefaultTemplateId(nextId);
        if (!result?.success) {
          console.warn('Failed to set default action:', result?.error);
          return;
        }

        const nextDefault = result.id ? Number(result.id) : null;
        setDefaultTemplateId(nextDefault);
        localStorage.setItem('defaultTemplateId', result.id ? String(result.id) : '');
        setOpenParamKey(null);
      } catch (error) {
        console.error('Error toggling default action:', error);
      }
    },
    [defaultTemplateId]
  );

  const handleSelectProviderModel = useCallback(
    async (modelId: string) => {
      const normalized = String(modelId || '').trim();
      if (!normalized || normalized === selectedModelId) {
        setProviderMenuOpen(false);
        focusActionNavigation();
        return;
      }

      await modelStore.getState().selectModel(normalized, { persist: true });
      setProviderMenuOpen(false);
      focusActionNavigation();
    },
    [focusActionNavigation, modelStore, selectedModelId]
  );

  const handleSelectParamOption = useCallback(
    (templateId: number, paramName: string, option: string) => {
      const latestParams = getTemplateParams(templateId) || {};
      setTemplateParams(templateId, { ...latestParams, [paramName]: option });
      setParamRevision((prev) => prev + 1);
      setOpenParamKey(null);
      focusActionNavigation();
    },
    [focusActionNavigation]
  );

  useEffect(() => {
    let cancelled = false;

    const loadInitialData = async () => {
      try {
        const loadedTemplates = await window.electronAPI.getTemplates();
        if (!cancelled) {
          setTemplates(Array.isArray(loadedTemplates) ? loadedTemplates : []);
        }
      } catch (error) {
        console.error('Error loading templates:', error);
        if (!cancelled) {
          setTemplates([]);
        }
      }

      try {
        const rawDefaultId = await window.electronAPI.getDefaultTemplateId();
        if (!cancelled) {
          setDefaultTemplateId(rawDefaultId ? Number(rawDefaultId) : null);
        }
      } catch (error) {
        console.warn('Failed to load default template id:', error instanceof Error ? error.message : error);
        if (!cancelled) {
          setDefaultTemplateId(null);
        }
      }

      await modelStore.getState().initialize();
      if (!cancelled) {
        searchInputRef.current?.focus();
      }
    };

    void loadInitialData();

    return () => {
      cancelled = true;
    };
  }, [modelStore]);

  useLayoutEffect(() => {
    const pendingDirection = pendingMenuFocusRef.current;
    if (!pendingDirection) {
      return;
    }

    const activeMenu =
      listRef.current?.querySelector('.param-dropdown-menu.is-open') ||
      (providerMenuOpen ? providerDropdownRef.current : null);
    if (!activeMenu) {
      return;
    }

    pendingMenuFocusRef.current = null;
    const items = Array.from(activeMenu.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    if (items.length > 0) {
      const targetIndex = pendingDirection === 'first' ? 0 : items.length - 1;
      items[targetIndex]?.focus();
    }
  }, [openParamKey, providerMenuOpen]);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('.selector-inline-param')) {
        setOpenParamKey(null);
      }
      if (!target || !providerWrapRef.current?.contains(target)) {
        setProviderMenuOpen(false);
      }
    };

    const handleResize = () => {
      setOpenParamKey(null);
    };

    document.addEventListener('click', handleDocumentClick);
    window.addEventListener('resize', handleResize);

    return () => {
      document.removeEventListener('click', handleDocumentClick);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  useEffect(() => {
    if (selectedIndex !== effectiveSelectedIndex) {
      setSelectedIndex(effectiveSelectedIndex);
    }
  }, [effectiveSelectedIndex, selectedIndex]);

  useEffect(() => {
    if (scrollRequest === 0) {
      return;
    }
    const selectedEl = listRef.current?.querySelector('.selector-item.is-selected');
    selectedEl?.scrollIntoView({ block: 'nearest' });
  }, [scrollRequest]);

  useEffect(() => {
    const handleDropdownKeydown = (event: KeyboardEvent): boolean => {
      const targetEl = event.target instanceof Element ? event.target : null;
      const paramWrap = targetEl?.closest('.param-dropdown-wrap') || null;
      const openParamMenu = listRef.current?.querySelector('.param-dropdown-menu.is-open') || null;
      const activeMenu = openParamMenu || (providerMenuOpen ? providerDropdownRef.current : null);

      if (event.key === 'Escape' && activeMenu) {
        event.preventDefault();
        closeAllMenus();
        focusActionNavigation();
        return true;
      }

      if (event.key === 'Tab') {
        closeAllMenus();
        return false;
      }

      const inProvider = Boolean(targetEl && providerWrapRef.current?.contains(targetEl));
      if (!paramWrap && !inProvider && !activeMenu) {
        return false;
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!activeMenu) {
          pendingMenuFocusRef.current = event.key === 'ArrowDown' ? 'first' : 'last';
          if (paramWrap) {
            const row = paramWrap.closest('.selector-item');
            const rowIndex = row ? Number((row as HTMLElement).dataset.index) : -1;
            const paramLabel = paramWrap.querySelector('.param-dropdown-pill')?.getAttribute('aria-label') || '';
            const item = rowIndex >= 0 ? filteredItems[rowIndex] : null;
            if (item && !item.isInline && paramLabel) {
              setSelectedIndex(rowIndex);
              setProviderMenuOpen(false);
              setOpenParamKey(getParamKey(item.template.id, paramLabel));
            }
          } else {
            setOpenParamKey(null);
            setProviderMenuOpen(true);
          }
          return true;
        }

        const items = Array.from(activeMenu.querySelectorAll<HTMLButtonElement>('[role="option"]'));
        if (items.length > 0) {
          const current = items.indexOf(document.activeElement as HTMLButtonElement);
          const next =
            current < 0
              ? event.key === 'ArrowDown'
                ? 0
                : items.length - 1
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }
        return true;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        if (targetEl instanceof HTMLButtonElement) {
          event.preventDefault();
          targetEl.click();
        }
        return true;
      }

      return false;
    };

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return;
      }
      if (handleDropdownKeydown(event)) {
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (filteredItems.length > 0) {
          setSelectedIndex((prev) => (Math.min(prev, filteredItems.length - 1) + 1) % filteredItems.length);
          setScrollRequest((prev) => prev + 1);
        }
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (filteredItems.length > 0) {
          setSelectedIndex(
            (prev) => (Math.min(prev, filteredItems.length - 1) - 1 + filteredItems.length) % filteredItems.length
          );
          setScrollRequest((prev) => prev + 1);
        }
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        confirmSelectionAt(effectiveSelectedIndex);
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        cancelSelection();
      }
    };

    document.addEventListener('keydown', handleKeydown);
    return () => {
      document.removeEventListener('keydown', handleKeydown);
    };
  }, [
    cancelSelection,
    closeAllMenus,
    confirmSelectionAt,
    effectiveSelectedIndex,
    filteredItems,
    focusActionNavigation,
    providerMenuOpen
  ]);

  return (
    <div class="selector-container" id="selectorContainer">
      <div class="selector-nav-bar">
        <div class="selector-nav-hint">
          <svg
            class="nav-hint-arrow-icon"
            width="13"
            height="8"
            viewBox="0 0 13 8"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M10.1921 0.650391C10.1921 0.291558 9.9011 0.000502681 9.54269 0C9.18392 0.000243007 8.8923 0.291556 8.8923 0.650391V5.73145L7.72629 4.56543C7.47252 4.3119 7.06113 4.31193 6.80734 4.56543C6.5535 4.81927 6.5535 5.23151 6.80734 5.48535L9.08273 7.76074C9.20431 7.88197 9.36958 7.95105 9.54172 7.95117C9.71358 7.95093 9.87996 7.88234 10.0017 7.76074L12.2761 5.48535C12.5299 5.23151 12.5299 4.81927 12.2761 4.56543C12.0223 4.31202 11.6109 4.31192 11.3571 4.56543L10.1921 5.73047V0.650391ZM3.5759 2.2207L4.73996 3.38477C4.9938 3.6386 5.40606 3.63846 5.65988 3.38477C5.88177 3.16258 5.90955 2.81957 5.74289 2.56738L5.65988 2.46582L3.38547 0.19043C3.294 0.098958 3.17748 0.037666 3.05246 0.0126953L2.92551 0C2.75314 0 2.58724 0.0690079 2.46555 0.19043L0.190155 2.46582C-0.0634173 2.71958 -0.0633528 3.13096 0.190155 3.38477C0.443996 3.6386 0.856237 3.63861 1.11008 3.38477L2.27512 2.21973V7.30078C2.27533 7.65959 2.56665 7.9502 2.92551 7.9502L3.05637 7.9375C3.35231 7.87684 3.57571 7.61477 3.5759 7.30078V2.2207Z"
              fill="currentColor"
            />
          </svg>
          <span class="nav-hint-text">
            Navigate • <strong>Enter</strong> Run • <strong>Esc</strong> Close
          </span>
        </div>
        <button
          class="selector-close-btn"
          id="closeBtn"
          type="button"
          aria-label="Close Quick Access"
          onClick={cancelSelection}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path
              d="M9.65979 0.318405C9.21209 -0.113814 8.49429 -0.1048 8.05769 0.338146L5 3.43947L3.47115 1.88881L1.94231 0.338146C1.50571 -0.1048 0.78791 -0.113813 0.340213 0.318405C-0.105632 0.748947 -0.114366 1.4544 0.320473 1.89556L3.15998 4.77558L3.38024 5L3.15998 5.22442L0.320473 8.10444C-0.114366 8.5456 -0.105632 9.25105 0.340213 9.68159C0.787909 10.1138 1.50571 10.1048 1.94231 9.66185L5 6.56053L8.05769 9.66185C8.49429 10.1048 9.21209 10.1138 9.65979 9.68159C10.1056 9.25105 10.1144 8.5456 9.67953 8.10444L6.84002 5.22442L6.61976 5L6.84002 4.77558L9.67953 1.89556C10.1144 1.4544 10.1056 0.748947 9.65979 0.318405Z"
              fill="currentColor"
            />
          </svg>
        </button>
      </div>

      <div class="selector-search-row">
        <div class="selector-search-box">
          <svg
            class="selector-search-icon"
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M11.9015 13.3309C14.5973 12.7324 16.2974 10.0619 15.6989 7.36611C15.1004 4.67033 12.4299 2.97014 9.73411 3.56864C7.03832 4.16714 5.33814 6.83768 5.93664 9.53347C6.53513 12.2293 9.20568 13.9294 11.9015 13.3309Z"
              fill="currentColor"
              fill-opacity="0.25"
            />
            <path
              d="M16.3437 4.93249C16.0619 4.48991 16.1925 3.90225 16.6351 3.62048C17.0775 3.33896 17.6646 3.46899 17.9464 3.91119C19.15 5.80167 19.5529 8.09356 19.0672 10.2814C18.8522 11.2494 18.4705 12.1617 17.9485 12.9827L17.9464 12.9876C17.926 13.0197 17.9031 13.0504 17.8822 13.0822C17.8313 13.1599 17.7803 13.2375 17.7268 13.3135C17.6887 13.3677 17.6488 13.4205 17.6095 13.4737C17.5649 13.534 17.521 13.5948 17.4748 13.6539C17.4157 13.7296 17.354 13.8029 17.2925 13.8763C17.2707 13.9024 17.2498 13.9292 17.2276 13.955C17.1736 14.0179 17.1176 14.0789 17.0619 14.1401C17.0186 14.1875 16.9764 14.2359 16.932 14.2823C16.8862 14.3304 16.8381 14.3763 16.7912 14.4232C16.7442 14.4701 16.6984 14.5182 16.6503 14.5641C16.6038 14.6084 16.5555 14.6507 16.5081 14.6939C16.4469 14.7496 16.3859 14.8056 16.323 14.8596C16.2972 14.8818 16.2703 14.9027 16.2443 14.9245C16.1709 14.986 16.0975 15.0477 16.0219 15.1068C15.9599 15.1553 15.896 15.201 15.8327 15.2477C15.7835 15.284 15.735 15.3215 15.6849 15.3568C15.6027 15.4147 15.5185 15.4696 15.4343 15.5246C15.408 15.5418 15.3828 15.5609 15.3562 15.5778C15.3545 15.5789 15.3525 15.5794 15.3507 15.5805C14.5299 16.1023 13.6178 16.4836 12.65 16.6985C10.4622 17.1842 8.17033 16.7813 6.27986 15.5778C5.83763 15.2959 5.70758 14.7089 5.98915 14.2664C6.27092 13.8239 6.85857 13.6933 7.30116 13.975C8.76643 14.9078 10.5421 15.2208 12.2378 14.8444C13.092 14.6548 13.8903 14.297 14.5918 13.8024C14.8058 13.6516 15.0087 13.4879 15.2016 13.3142C15.2463 13.2738 15.2918 13.2343 15.3355 13.1927C15.4562 13.0777 15.5709 12.957 15.6822 12.8336C15.856 12.6408 16.0195 12.4378 16.1704 12.2238C16.6652 11.5221 17.0234 10.7236 17.2131 9.86912C17.5895 8.17345 17.2764 6.39775 16.3437 4.93249ZM5.0003 2.32297C5.03696 2.28816 5.07561 2.25558 5.11286 2.22146C5.17412 2.16534 5.23493 2.10872 5.29792 2.05435C5.3571 2.00327 5.41762 1.95389 5.47815 1.9045C5.5235 1.8675 5.56801 1.82943 5.61419 1.79333C5.67329 1.74712 5.73413 1.70328 5.79442 1.65867C5.8476 1.61933 5.90042 1.57944 5.95462 1.54128C6.00072 1.50882 6.04806 1.47821 6.0948 1.44668C6.15656 1.40503 6.21755 1.3618 6.28055 1.32169C6.28576 1.31838 6.29188 1.3166 6.29713 1.31341C7.1153 0.795032 8.02313 0.414926 8.98676 0.200955C11.1746 -0.284767 13.4665 0.118135 15.3569 1.32169C15.7992 1.6035 15.9291 2.19057 15.6476 2.63302C15.3659 3.0756 14.7782 3.20619 14.3356 2.92442C12.8704 1.9917 11.0947 1.67867 9.399 2.05504C8.54477 2.24469 7.74585 2.60177 7.04428 3.09636C6.9993 3.12807 6.95577 3.16166 6.9117 3.19442C6.8708 3.22483 6.82967 3.2549 6.78948 3.28626C6.72177 3.33908 6.65531 3.39324 6.58991 3.44854C6.57718 3.4593 6.5639 3.46943 6.55124 3.4803C6.49825 3.5258 6.4466 3.57271 6.39518 3.61979C6.36347 3.64883 6.33104 3.67712 6.29989 3.7068C6.19176 3.80981 6.08834 3.91735 5.98777 4.0272C5.94069 4.07862 5.89377 4.13027 5.84828 4.18326C5.83741 4.19592 5.82728 4.2092 5.81651 4.22193C5.76123 4.28734 5.70705 4.35379 5.65424 4.4215C5.62289 4.46169 5.5928 4.50282 5.5624 4.54372C5.52964 4.5878 5.49604 4.63132 5.46434 4.67631C4.97002 5.37769 4.61329 6.1764 4.42371 7.03034C4.04732 8.72601 4.36036 10.5017 5.29309 11.967C5.57486 12.4096 5.44427 12.9972 5.00169 13.279C4.55923 13.5605 3.97218 13.4305 3.69036 12.9883C2.4868 11.0978 2.0839 8.8059 2.56962 6.61809C2.78353 5.65477 3.16327 4.74711 3.68138 3.92915C3.68474 3.92363 3.68688 3.91736 3.69036 3.91188C3.73031 3.84914 3.77318 3.78834 3.81466 3.72682C3.84618 3.68007 3.87681 3.63275 3.90926 3.58664C3.94741 3.53244 3.98732 3.47963 4.02665 3.42644C4.07125 3.36614 4.11511 3.30531 4.16131 3.24621C4.1976 3.19977 4.23597 3.15508 4.27317 3.10948C4.32236 3.0492 4.37147 2.98888 4.42233 2.92995C4.47669 2.86695 4.53333 2.80614 4.58944 2.74488C4.62355 2.70763 4.65614 2.66898 4.69094 2.63233C4.74119 2.5794 4.79339 2.5285 4.84493 2.47696C4.89647 2.42541 4.94739 2.37322 5.0003 2.32297Z"
              fill="currentColor"
            />
            <path
              d="M3.77825 14.2973C4.14925 13.9263 4.751 13.9263 5.122 14.2973C5.493 14.6683 5.493 15.2701 5.122 15.6411L1.622 19.1411C1.251 19.5121 0.649247 19.5121 0.278249 19.1411C-0.0927495 18.7701 -0.0927495 18.1683 0.278249 17.7973L3.77825 14.2973Z"
              fill="currentColor"
            />
          </svg>
          <input
            ref={searchInputRef}
            type="text"
            id="templateSearchInput"
            class="template-search-input"
            placeholder="Search actions or enter a prompt..."
            autocomplete="off"
            spellcheck={false}
            value={searchQuery}
            onInput={(event) => {
              const target = event.currentTarget;
              const nextQuery = target.value || '';
              const nextItems = buildFilteredItems(templates, defaultTemplateId, nextQuery);
              setSearchQuery(nextQuery);
              setSelectedIndex((prev) => (nextItems.length === 0 ? 0 : Math.min(prev, nextItems.length - 1)));
              setInputRevision((prev) => prev + 1);
              setStatusMessage('');
              setStatusType('info');
              setOpenParamKey(null);
            }}
          />
          <div class="selector-provider-wrap" id="selectorProviderWrap" ref={providerWrapRef}>
            <button
              class="selector-provider-pill"
              id="selectorProviderPill"
              type="button"
              title={providerLabel}
              aria-expanded={providerMenuOpen}
              aria-controls="selectorProviderDropdown"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setProviderMenuOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    setOpenParamKey(null);
                  }
                  return next;
                });
              }}
            >
              <span id="selectorProviderPillText" class="selector-provider-pill-text">
                {providerLabel}
              </span>
              <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                <path
                  d="M3 4.5L6 7.5L9 4.5"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  fill="none"
                />
              </svg>
            </button>
            <div
              ref={providerDropdownRef}
              class={providerMenuOpen ? 'selector-provider-dropdown visible' : 'selector-provider-dropdown'}
              id="selectorProviderDropdown"
              role="listbox"
              aria-label="Provider selector"
            >
              {groupedOptions.map((group) => (
                <>
                  {group.group ? (
                    <div class="selector-provider-group-header" key={`group:${group.group}`}>
                      {group.group}
                    </div>
                  ) : null}
                  {group.items.map((option) => {
                    const isSelected = option.id === selectedModelId;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        class={isSelected ? 'selector-provider-item selected' : 'selector-provider-item'}
                        data-model-id={option.id}
                        role="option"
                        aria-selected={isSelected}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          void handleSelectProviderModel(option.id);
                        }}
                      >
                        <span class="selector-provider-item-label">{option.label}</span>
                        {option.badge ? (
                          <span class="selector-provider-item-badge">{option.badge}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div
        class="selector-list-container"
        id="selectorListContainer"
        ref={listContainerRef}
        onScroll={() => setOpenParamKey(null)}
      >
        <div class="selector-list" id="selectorList" role="listbox" aria-label="Available Actions" ref={listRef}>
          {filteredItems.length === 0 ? (
            <div class="selector-empty">No matching actions found.</div>
          ) : (
            filteredItems.map((item, index) => {
              const isSelected = index === effectiveSelectedIndex;

              if (item.isInline) {
                return (
                  <div
                    key={`inline:${item.promptText}`}
                    class={isSelected ? 'selector-item is-selected' : 'selector-item'}
                    data-index={index}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setSelectedIndex(index);
                      setOpenParamKey(null);
                      confirmSelectionAt(index);
                    }}
                  >
                    <div class="selector-item-left">
                      <span class="selector-item-icon">
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path
                            d="M4 8H12M12 8L8 4M12 8L8 12"
                            stroke="#FF822E"
                            stroke-width="1.8"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </span>
                      <span class="selector-item-name">{`Run prompt: "${item.promptText}"`}</span>
                    </div>
                  </div>
                );
              }

              const tmpl = item.template;
              const isPinned = tmpl.id === defaultTemplateId;
              const shortcutLabel = formatHotkeyForDisplay(tmpl.templateHotkey ?? tmpl.template_hotkey ?? '');
              const params = extractParameters(tmpl.prompt || '') as ExtractedParam[];
              const savedParams =
                paramRevision >= 0 ? (getTemplateParams(tmpl.id) as Record<string, string>) || {} : {};

              return (
                <div
                  key={`template:${tmpl.id}`}
                  class={isSelected ? 'selector-item is-selected' : 'selector-item'}
                  data-index={index}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    setSelectedIndex(index);
                    setOpenParamKey(null);
                    confirmSelectionAt(index);
                  }}
                >
                  <div class="selector-item-left">
                    <button
                      type="button"
                      class={isPinned ? 'selector-star-btn is-pinned' : 'selector-star-btn'}
                      title={isPinned ? 'Pinned default action' : 'Pin as default action'}
                      onClick={(event) => {
                        event.stopPropagation();
                        void toggleDefault(tmpl);
                      }}
                    >
                      {isPinned ? (
                        <svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path
                            d="M7.5 1.5L9.354 5.256L13.5 5.862L10.5 8.787L11.208 12.912L7.5 10.962L3.792 12.912L4.5 8.787L1.5 5.862L5.646 5.256L7.5 1.5Z"
                            fill="#FF822E"
                            stroke="#FF822E"
                            stroke-linejoin="round"
                          />
                        </svg>
                      ) : (
                        <svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg">
                          <path
                            d="M7.5 1.5L9.354 5.256L13.5 5.862L10.5 8.787L11.208 12.912L7.5 10.962L3.792 12.912L4.5 8.787L1.5 5.862L5.646 5.256L7.5 1.5Z"
                            stroke="#9FABC6"
                            stroke-width="1.2"
                            stroke-linejoin="round"
                          />
                        </svg>
                      )}
                    </button>
                    <span class="selector-item-name">{tmpl.name}</span>
                    {shortcutLabel ? (
                      <span class="selector-item-shortcut">{`| ${shortcutLabel}`}</span>
                    ) : null}
                  </div>

                  {params.length > 0 ? (
                    <div
                      class="selector-item-params"
                      onClick={(event) => {
                        event.stopPropagation();
                      }}
                    >
                      {params.map((param) => {
                        const paramKey = getParamKey(tmpl.id, param.name);
                        const savedValue = savedParams[param.name];
                        const value = param.options.includes(savedValue) ? savedValue : param.options[0] || '';
                        const isOpen = openParamKey === paramKey;

                        return (
                          <div class="selector-inline-param" key={param.name}>
                            <span class="selector-param-label">{param.name}</span>
                            <ParameterDropdown
                              name={param.name}
                              options={param.options}
                              value={value}
                              isOpen={isOpen}
                              onToggle={() => {
                                if (isOpen) {
                                  setOpenParamKey(null);
                                } else {
                                  setProviderMenuOpen(false);
                                  setSelectedIndex(index);
                                  setOpenParamKey(paramKey);
                                }
                              }}
                              onSelect={(option) => handleSelectParamOption(tmpl.id, param.name, option)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div class={`selector-status ${statusType}`} id="selectorStatus" aria-live="polite">
        {statusMessage}
      </div>
    </div>
  );
}
