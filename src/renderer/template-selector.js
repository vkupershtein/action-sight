import { extractParameters } from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';
import { applyModelSelection, getModelOptionsWithCurrent } from './modules/models.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

let allTemplates = [];
let filteredItems = [];
let selectedIndex = 0;
let capturedText = '';
let searchQuery = '';
let defaultTemplateId = null;

const templateSearchInput = document.getElementById('templateSearchInput');
const selectorList = document.getElementById('selectorList');
const selectorStatus = document.getElementById('selectorStatus');
const closeBtn = document.getElementById('closeBtn');
const selectorProviderWrap = document.getElementById('selectorProviderWrap');
const selectorProviderPill = document.getElementById('selectorProviderPill');
const selectorProviderPillText = document.getElementById('selectorProviderPillText');
const selectorProviderDropdown = document.getElementById('selectorProviderDropdown');
let selectedProviderModelId = '';

/**
 * Initialize the template selector window.
 * @returns {Promise<void>}
 */
async function init() {
  setupDebugLogging({ label: 'Quick Access' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  const urlParams = new URLSearchParams(window.location.search);
  const encodedText = urlParams.get('text') || '';
  capturedText = encodedText ? decodeURIComponent(encodedText) : '';

  await loadTemplates();
  await loadDefaultTemplateId();
  await initProviderSelection();
  applyFilter();
  renderList();
  setupEventListeners();

  if (templateSearchInput) {
    templateSearchInput.focus();
  }
}

/**
 * Resolve normalized selected model id from local settings.
 * @returns {Promise<string>}
 */
async function getNormalizedSelectedModelId() {
  try {
    const settings = await window.electronAPI.getLlmSettings();
    return String(settings?.selectedModel || '').trim();
  } catch (error) {
    console.warn('Failed to load selected model:', error?.message || error);
    return '';
  }
}

/**
 * Resolve label for one provider model id.
 * @param {string} modelId - Model ID.
 * @returns {string}
 */
function resolveProviderLabel(modelId) {
  const normalized = String(modelId || '').trim();
  const options = getModelOptionsWithCurrent(normalized);
  const matched = options.find((option) => option.id === normalized);
  return matched?.label || normalized || 'Select';
}

/**
 * Synchronize provider pill text and title.
 * @returns {void}
 */
function updateProviderPillLabel() {
  if (!selectorProviderPillText) return;
  const label = resolveProviderLabel(selectedProviderModelId);
  selectorProviderPillText.textContent = label;
  if (selectorProviderPill) {
    selectorProviderPill.title = label;
  }
}

/**
 * Render provider model dropdown options.
 * @returns {void}
 */
function renderProviderDropdownOptions() {
  if (!selectorProviderDropdown) return;
  selectorProviderDropdown.innerHTML = '';
  const options = getModelOptionsWithCurrent(selectedProviderModelId);

  options.forEach((option) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'selector-provider-item';
    item.dataset.modelId = option.id;
    if (option.id === selectedProviderModelId) {
      item.classList.add('selected');
    }

    const labelSpan = document.createElement('span');
    labelSpan.className = 'selector-provider-item-label';
    labelSpan.textContent = option.label;
    item.appendChild(labelSpan);

    if (option.badge) {
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'selector-provider-item-badge';
      badgeSpan.textContent = option.badge;
      item.appendChild(badgeSpan);
    }

    selectorProviderDropdown.appendChild(item);
  });
}

/**
 * Open or close provider dropdown menu.
 * @param {boolean} isOpen - Whether dropdown should open.
 * @returns {void}
 */
function setProviderDropdownOpen(isOpen) {
  if (!selectorProviderDropdown || !selectorProviderPill) return;
  selectorProviderDropdown.classList.toggle('visible', isOpen);
  selectorProviderPill.setAttribute('aria-expanded', String(isOpen));
}

/**
 * Synchronize provider selector UI state.
 * @returns {void}
 */
function syncSelectorProviderUi() {
  updateProviderPillLabel();
  renderProviderDropdownOptions();
}

/**
 * Initialize provider selection state and sync listener.
 * @returns {Promise<void>}
 */
async function initProviderSelection() {
  selectedProviderModelId = await getNormalizedSelectedModelId();
  syncSelectorProviderUi();

  if (window.electronAPI?.onSelectedModelChanged) {
    window.electronAPI.onSelectedModelChanged((modelId) => {
      const normalizedModelId = String(modelId || '').trim();
      if (!normalizedModelId || normalizedModelId === selectedProviderModelId) {
        return;
      }
      selectedProviderModelId = normalizedModelId;
      syncSelectorProviderUi();
    });
  }
}

/**
 * Load pinned default template id from settings.
 * @returns {Promise<void>}
 */
async function loadDefaultTemplateId() {
  try {
    const raw = await window.electronAPI.getDefaultTemplateId();
    defaultTemplateId = raw ? Number(raw) : null;
  } catch (error) {
    console.warn('Failed to load default template id:', error?.message || error);
    defaultTemplateId = null;
  }
}

/**
 * Load templates from storage.
 * @returns {Promise<void>}
 */
async function loadTemplates() {
  try {
    allTemplates = await window.electronAPI.getTemplates();
  } catch (error) {
    console.error('Error loading templates:', error);
    allTemplates = [];
  }
}

/**
 * Filter templates and optionally prepend ad-hoc prompt item.
 * @returns {void}
 */
function applyFilter() {
  const query = searchQuery.trim().toLowerCase();

  let templatesList = [...allTemplates];

  templatesList.sort((a, b) => {
    const aPinned = a.id === defaultTemplateId ? 1 : 0;
    const bPinned = b.id === defaultTemplateId ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return (a.name || '').localeCompare(b.name || '');
  });

  if (!query) {
    filteredItems = templatesList.map((tmpl) => ({ isInline: false, template: tmpl }));
  } else {
    const exactMatch = templatesList.some(
      (t) => (t.name || '').trim().toLowerCase() === query
    );

    const matches = templatesList
      .filter((t) => {
        const haystack = `${t.name || ''} ${t.prompt || ''}`.toLowerCase();
        return haystack.includes(query);
      })
      .map((tmpl) => ({ isInline: false, template: tmpl }));

    if (!exactMatch) {
      filteredItems = [
        {
          isInline: true,
          promptText: searchQuery.trim()
        },
        ...matches
      ];
    } else {
      filteredItems = matches;
    }
  }

  if (selectedIndex >= filteredItems.length) {
    selectedIndex = Math.max(0, filteredItems.length - 1);
  }
}

/**
 * Render action items into selector list.
 * @returns {void}
 */
function renderList() {
  if (!selectorList) return;
  selectorList.innerHTML = '';

  if (filteredItems.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'selector-empty';
    emptyEl.textContent = 'No matching actions found.';
    selectorList.appendChild(emptyEl);
    return;
  }

  filteredItems.forEach((item, index) => {
    const isSelected = index === selectedIndex;
    const row = document.createElement('div');
    row.className = `selector-item${isSelected ? ' is-selected' : ''}`;
    row.dataset.index = String(index);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSelected));

    if (item.isInline) {
      const leftWrap = document.createElement('div');
      leftWrap.className = 'selector-item-left';

      const promptIcon = document.createElement('span');
      promptIcon.className = 'selector-item-icon';
      promptIcon.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4 8H12M12 8L8 4M12 8L8 12" stroke="#FF822E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      `;
      leftWrap.appendChild(promptIcon);

      const nameEl = document.createElement('span');
      nameEl.className = 'selector-item-name';
      nameEl.textContent = `Run prompt: "${item.promptText}"`;
      leftWrap.appendChild(nameEl);

      row.appendChild(leftWrap);
    } else {
      const tmpl = item.template;
      const isPinned = tmpl.id === defaultTemplateId;

      const leftWrap = document.createElement('div');
      leftWrap.className = 'selector-item-left';

      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = `selector-star-btn${isPinned ? ' is-pinned' : ''}`;
      starBtn.title = isPinned ? 'Pinned default action' : 'Pin as default action';
      starBtn.innerHTML = isPinned
        ? `<svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7.5 1.5L9.354 5.256L13.5 5.862L10.5 8.787L11.208 12.912L7.5 10.962L3.792 12.912L4.5 8.787L1.5 5.862L5.646 5.256L7.5 1.5Z" fill="#FF822E" stroke="#FF822E" stroke-linejoin="round"/></svg>`
        : `<svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7.5 1.5L9.354 5.256L13.5 5.862L10.5 8.787L11.208 12.912L7.5 10.962L3.792 12.912L4.5 8.787L1.5 5.862L5.646 5.256L7.5 1.5Z" stroke="#9FABC6" stroke-width="1.2" stroke-linejoin="round"/></svg>`;

      starBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await toggleDefault(tmpl);
      });
      leftWrap.appendChild(starBtn);

      const nameEl = document.createElement('span');
      nameEl.className = 'selector-item-name';
      nameEl.textContent = tmpl.name;
      leftWrap.appendChild(nameEl);

      if (tmpl.templateHotkey) {
        const shortcutEl = document.createElement('span');
        shortcutEl.className = 'selector-item-shortcut';
        shortcutEl.textContent = `| ${tmpl.templateHotkey}`;
        leftWrap.appendChild(shortcutEl);
      }

      row.appendChild(leftWrap);

      const params = extractParameters(tmpl.prompt || '');
      if (isSelected && params.length > 0) {
        const rightWrap = document.createElement('div');
        rightWrap.className = 'selector-item-params';

        const savedParams = getTemplateParams(tmpl.id) || {};

        params.forEach((param) => {
          const paramWrap = document.createElement('div');
          paramWrap.className = 'selector-inline-param';

          const label = document.createElement('span');
          label.className = 'selector-param-label';
          label.textContent = param.name;
          paramWrap.appendChild(label);

          const selectWrap = document.createElement('div');
          selectWrap.className = 'custom-select-pill-wrap param-select-wrap';

          const select = document.createElement('select');
          select.className = 'custom-select-pill selector-param-select';
          select.title = param.name;

          const currentVal = savedParams[param.name] || param.options[0] || '';

          param.options.forEach((opt) => {
            const optEl = document.createElement('option');
            optEl.value = opt;
            optEl.textContent = opt;
            if (opt === currentVal) optEl.selected = true;
            select.appendChild(optEl);
          });

          select.addEventListener('change', (e) => {
            e.stopPropagation();
            const nextParams = { ...savedParams, [param.name]: select.value };
            setTemplateParams(tmpl.id, nextParams);
          });

          select.addEventListener('click', (e) => {
            e.stopPropagation();
          });

          selectWrap.appendChild(select);

          const chevronSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          chevronSvg.setAttribute('class', 'select-chevron-icon');
          chevronSvg.setAttribute('width', '10');
          chevronSvg.setAttribute('height', '10');
          chevronSvg.setAttribute('viewBox', '0 0 12 12');
          chevronSvg.setAttribute('fill', 'none');
          chevronSvg.innerHTML = '<path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
          selectWrap.appendChild(chevronSvg);

          paramWrap.appendChild(selectWrap);
          rightWrap.appendChild(paramWrap);
        });

        row.appendChild(rightWrap);
      }
    }

    row.addEventListener('click', () => {
      selectedIndex = index;
      renderList();
      confirmSelection();
    });

    selectorList.appendChild(row);
  });
}

/**
 * Scroll selected action item into visible viewport.
 * @returns {void}
 */
function scrollSelectedIntoView() {
  const selectedEl = selectorList?.querySelector('.selector-item.is-selected');
  selectedEl?.scrollIntoView({ block: 'nearest' });
}

/**
 * Toggle template pinned default status.
 * @param {object} template - Template.
 * @returns {Promise<void>}
 */
async function toggleDefault(template) {
  if (!template?.id) return;

  try {
    const nextId = defaultTemplateId === template.id ? '' : String(template.id);
    const result = await window.electronAPI.setDefaultTemplateId(nextId);

    if (!result?.success) {
      console.warn('Failed to set default action:', result?.error);
      return;
    }

    defaultTemplateId = result.id ? Number(result.id) : null;
    localStorage.setItem('defaultTemplateId', result.id || '');
    applyFilter();
    renderList();
  } catch (error) {
    console.error('Error toggling default action:', error);
  }
}

/**
 * Confirm and run currently selected action or inline prompt.
 * @returns {void}
 */
function confirmSelection() {
  const currentItem = filteredItems[selectedIndex];
  if (!currentItem) return;

  if (currentItem.isInline) {
    const inlineInstruction = currentItem.promptText;
    if (!inlineInstruction) {
      setSelectorStatus('Inline action requires instruction text.', 'error');
      return;
    }

    window.electronAPI.templateSelected(null, capturedText, {
      executionMode: 'inline',
      inlineInstruction
    });
    return;
  }

  const selectedTemplate = currentItem.template;
  if (!selectedTemplate) return;

  localStorage.setItem('lastSelectedTemplateId', selectedTemplate.id.toString());
  window.electronAPI.templateSelected(selectedTemplate, capturedText, {
    executionMode: 'template'
  });
}

/**
 * Cancel selection and notify main process to close window.
 * @returns {void}
 */
function cancelSelection() {
  window.electronAPI.templateSelectionCancelled();
}

/**
 * Set selector status message.
 * @param {string} message - Message text.
 * @param {'info'|'error'} type - Message type.
 * @returns {void}
 */
function setSelectorStatus(message, type = 'info') {
  if (!selectorStatus) return;
  selectorStatus.textContent = message;
  selectorStatus.className = `selector-status ${type}`;
}

/**
 * Handle search input events.
 * @param {Event} event - Input event.
 * @returns {void}
 */
function handleSearchInput(event) {
  searchQuery = event.target.value || '';
  setSelectorStatus('');
  applyFilter();
  renderList();
}

/**
 * Handle keyboard shortcuts for selector navigation.
 * @param {KeyboardEvent} event - Keyboard event.
 * @returns {void}
 */
function handleKeydown(event) {
  const providerDropdownOpen = Boolean(selectorProviderDropdown?.classList.contains('visible'));

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (filteredItems.length > 0) {
      selectedIndex = (selectedIndex + 1) % filteredItems.length;
      renderList();
      scrollSelectedIntoView();
    }
    return;
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (filteredItems.length > 0) {
      selectedIndex = (selectedIndex - 1 + filteredItems.length) % filteredItems.length;
      renderList();
      scrollSelectedIntoView();
    }
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    confirmSelection();
    return;
  }

  if (event.key === 'Escape') {
    if (providerDropdownOpen) {
      event.preventDefault();
      setProviderDropdownOpen(false);
      return;
    }
    event.preventDefault();
    cancelSelection();
  }
}

/**
 * Bind selector event listeners.
 * @returns {void}
 */
function setupEventListeners() {
  closeBtn?.addEventListener('click', cancelSelection);

  if (templateSearchInput) {
    templateSearchInput.addEventListener('input', handleSearchInput);
  }

  if (selectorProviderPill) {
    selectorProviderPill.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const nextOpen = !selectorProviderDropdown?.classList.contains('visible');
      setProviderDropdownOpen(nextOpen);
    });
  }

  if (selectorProviderDropdown) {
    selectorProviderDropdown.addEventListener('click', async (event) => {
      const target = event.target;
      const item = target instanceof Element ? target.closest('.selector-provider-item') : null;
      if (!item) return;

      event.preventDefault();
      event.stopPropagation();

      const modelId = String(item.dataset.modelId || '').trim();
      if (!modelId || modelId === selectedProviderModelId) {
        setProviderDropdownOpen(false);
        return;
      }

      await applyModelSelection(modelId, {
        persist: true,
        emitEvent: true,
        closeDropdown: false
      });

      selectedProviderModelId = modelId;
      syncSelectorProviderUi();
      setProviderDropdownOpen(false);
    });
  }

  document.addEventListener('click', (event) => {
    if (!selectorProviderWrap?.contains(event.target)) {
      setProviderDropdownOpen(false);
    }
  });

  document.addEventListener('keydown', handleKeydown);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  void init();
}
