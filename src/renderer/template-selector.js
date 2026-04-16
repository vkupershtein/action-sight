import { extractParameters } from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';
import { applyModelSelection, getModelOptionsWithCurrent } from './modules/models.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

const INLINE_ACTION_LABEL = 'Inline Action';
const INLINE_ACTION_OPTION_KEY = 'inline';

let allTemplates = [];
let filteredOptions = [];
let currentIndex = 0;
let capturedText = '';
let searchQuery = '';
let defaultTemplateId = null;

const carouselTrack = document.getElementById('carouselTrack');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const confirmBtn = document.getElementById('confirmBtn');
const cancelBtn = document.getElementById('cancelBtn');
const closeBtn = document.getElementById('closeBtn');
const templateSearchInput = document.getElementById('templateSearchInput');
const selectorStatus = document.getElementById('selectorStatus');
const selectorProviderWrap = document.getElementById('selectorProviderWrap');
const selectorProviderPill = document.getElementById('selectorProviderPill');
const selectorProviderPillText = document.getElementById('selectorProviderPillText');
const selectorProviderDropdown = document.getElementById('selectorProviderDropdown');
let selectedProviderModelId = '';

/**
 * Initialize the template selector window.
 */
async function init() {
  setupDebugLogging({ label: 'Action Selector' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  const urlParams = new URLSearchParams(window.location.search);
  const encodedText = urlParams.get('text') || '';
  capturedText = encodedText ? decodeURIComponent(encodedText) : '';

  await loadTemplates();
  await loadDefaultTemplateId();
  await initProviderSelection();
  setInitialTemplateSelection();
  applyTemplateFilter({ selectedOptionKey: getSelectedOptionKeyFromUnfilteredTemplates() });
  setupEventListeners();
  renderCarousel();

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
    const modelId = String(settings?.selectedModel || '').trim();
    return modelId;
  } catch (error) {
    console.warn('Failed to load selected model:', error?.message || error);
    return '';
  }
}

/**
 * Resolve label for one provider model id.
 * @param {string} modelId
 * @returns {string}
 */
function resolveProviderLabel(modelId) {
  const normalized = String(modelId || '').trim();
  const options = getModelOptionsWithCurrent(normalized);
  const matched = options.find((option) => option.id === normalized);
  if (matched?.label) {
    return matched.label;
  }
  return normalized || 'Select';
}

/**
 * Render compact provider label in the embedded pill.
 * @returns {void}
 */
function updateProviderPillLabel() {
  if (!selectorProviderPillText) {
    return;
  }

  const label = resolveProviderLabel(selectedProviderModelId);
  selectorProviderPillText.textContent = label;
  if (selectorProviderPill) {
    selectorProviderPill.title = label;
  }
}

/**
 * Render provider dropdown options from shared model catalog.
 * @returns {void}
 */
function renderProviderDropdownOptions() {
  if (!selectorProviderDropdown) {
    return;
  }

  selectorProviderDropdown.innerHTML = '';
  const options = getModelOptionsWithCurrent(selectedProviderModelId);

  options.forEach((option) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'selector-provider-item';
    if (option.id === selectedProviderModelId) {
      item.classList.add('active');
    }
    item.dataset.modelId = option.id;
    item.innerHTML = `
      <span class="selector-provider-item-check">${option.id === selectedProviderModelId ? '&#10003;' : ''}</span>
      <span>${escapeHtml(option.label)}</span>
    `;
    selectorProviderDropdown.appendChild(item);
  });
}

/**
 * Toggle embedded provider dropdown visibility.
 * @param {boolean} open
 * @returns {void}
 */
function setProviderDropdownOpen(open) {
  if (!selectorProviderDropdown || !selectorProviderPill) {
    return;
  }

  selectorProviderDropdown.classList.toggle('visible', Boolean(open));
  selectorProviderPill.setAttribute('aria-expanded', open ? 'true' : 'false');
}

/**
 * Render provider selector UI from current selected model id.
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
 * Determine whether a template is currently pinned as default.
 * @param {Object} template - Template candidate
 * @returns {boolean}
 */
function isDefaultTemplate(template) {
  return Boolean(template && defaultTemplateId && template.id === defaultTemplateId);
}

/**
 * Load templates from storage.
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
 * Restore initial selected template from local storage.
 */
function setInitialTemplateSelection() {
  if (allTemplates.length === 0) {
    currentIndex = 0;
    return;
  }

  const lastSelectedId = localStorage.getItem('lastSelectedTemplateId');

  if (!lastSelectedId) {
    currentIndex = 1;
    return;
  }

  const lastSelectedIndex = allTemplates.findIndex((template) => template.id.toString() === lastSelectedId);
  currentIndex = lastSelectedIndex >= 0 ? lastSelectedIndex + 1 : 1;
}

/**
 * Return selected option key from the unfiltered option set.
 * @returns {string}
 */
function getSelectedOptionKeyFromUnfilteredTemplates() {
  if (currentIndex <= 0) {
    return INLINE_ACTION_OPTION_KEY;
  }

  const template = allTemplates[currentIndex - 1];
  if (!template?.id) {
    return INLINE_ACTION_OPTION_KEY;
  }

  return toTemplateOptionKey(template.id);
}

/**
 * Build one template-option key.
 * @param {number} templateId
 * @returns {string}
 */
function toTemplateOptionKey(templateId) {
  return `template:${templateId}`;
}

/**
 * Build one always-visible inline action option model.
 * @returns {{kind: 'inline', key: string, name: string}}
 */
function createInlineActionOption() {
  return {
    kind: 'inline',
    key: INLINE_ACTION_OPTION_KEY,
    name: INLINE_ACTION_LABEL
  };
}

/**
 * Filter templates by name using a case-insensitive partial match.
 * @param {string} query - Search query text
 * @returns {Array<Object>}
 */
function filterTemplatesByName(query) {
  const normalizedQuery = (query || '').trim().toLowerCase();

  if (!normalizedQuery) {
    return [...allTemplates];
  }

  return allTemplates.filter((template) => {
    const name = typeof template?.name === 'string' ? template.name : '';
    return name.toLowerCase().includes(normalizedQuery);
  });
}

/**
 * Build filtered selector options.
 * @returns {Array<object>}
 */
function buildFilteredOptions() {
  const filteredTemplates = filterTemplatesByName(searchQuery).map((template) => ({
    kind: 'template',
    key: toTemplateOptionKey(template.id),
    template
  }));

  return [createInlineActionOption(), ...filteredTemplates];
}

/**
 * Apply search filtering and maintain selection when possible.
 * @param {Object} options - Filter options
 * @param {string} options.selectedOptionKey - Option key to preserve if still present
 */
function applyTemplateFilter({ selectedOptionKey = INLINE_ACTION_OPTION_KEY } = {}) {
  filteredOptions = buildFilteredOptions();

  if (filteredOptions.length === 0) {
    currentIndex = 0;
    return;
  }

  const preservedIndex = filteredOptions.findIndex((option) => option.key === selectedOptionKey);
  if (preservedIndex >= 0) {
    currentIndex = preservedIndex;
    return;
  }

  if (currentIndex < 0 || currentIndex >= filteredOptions.length) {
    currentIndex = 0;
  }
}

/**
 * Read currently selected option from filtered set.
 * @returns {object|null}
 */
function getCurrentSelectedOption() {
  if (!filteredOptions.length) {
    return null;
  }

  return filteredOptions[currentIndex] || null;
}

/**
 * Determine whether one option is the inline action option.
 * @param {object|null} option
 * @returns {boolean}
 */
function isInlineOption(option) {
  return option?.kind === 'inline';
}

/**
 * Read currently selected option key.
 * @returns {string}
 */
function getCurrentSelectedOptionKey() {
  const selectedOption = getCurrentSelectedOption();
  return typeof selectedOption?.key === 'string' ? selectedOption.key : INLINE_ACTION_OPTION_KEY;
}

/**
 * Read current inline instruction text from the shared input field.
 * @returns {string}
 */
function getInlineInstructionText() {
  return String(searchQuery || '').trim();
}

/**
 * Check whether the current selection can be confirmed.
 * @returns {boolean}
 */
function canConfirmSelection() {
  const selectedOption = getCurrentSelectedOption();
  if (!selectedOption) {
    return false;
  }

  if (isInlineOption(selectedOption)) {
    return getInlineInstructionText().length > 0;
  }

  return Boolean(selectedOption.template);
}

/**
 * Render confirm button state and label.
 */
function renderConfirmButtonState() {
  const selectedOption = getCurrentSelectedOption();
  const inlineSelected = isInlineOption(selectedOption);
  confirmBtn.textContent = inlineSelected ? 'Run Inline Action' : 'Select Action';
  confirmBtn.disabled = !canConfirmSelection();
}

/**
 * Render one selector status message.
 * @param {string} message
 * @param {'error'|''} type
 */
function setSelectorStatus(message, type = '') {
  if (!selectorStatus) {
    return;
  }

  selectorStatus.textContent = typeof message === 'string' ? message : '';
  selectorStatus.classList.toggle('error', type === 'error');
}

/**
 * Render the carousel view for filtered options.
 */
function renderCarousel() {
  if (!filteredOptions.length) {
    carouselTrack.innerHTML = '<div class="no-templates">No actions available.</div>';
    renderConfirmButtonState();
    updateNavigationButtons();
    return;
  }

  setSelectorStatus('');
  carouselTrack.innerHTML = '';

  const indicesToShow = buildVisibleIndices();
  indicesToShow.forEach((index, position) => {
    const option = filteredOptions[index];
    const isActive = filteredOptions.length > 1 ? position === 1 : true;
    const card = createOptionCard(option, index, isActive);
    carouselTrack.appendChild(card);
  });

  renderConfirmButtonState();
  updateNavigationButtons();
}

/**
 * Build visible carousel indices around selected index.
 * @returns {number[]}
 */
function buildVisibleIndices() {
  const optionCount = filteredOptions.length;

  if (optionCount === 1) {
    return [0];
  }

  if (optionCount === 2) {
    return [(currentIndex + 1) % optionCount, currentIndex];
  }

  const prevIndex = (currentIndex - 1 + optionCount) % optionCount;
  const nextIndex = (currentIndex + 1) % optionCount;
  return [prevIndex, currentIndex, nextIndex];
}

/**
 * Create one carousel card node.
 * @param {object} option - Selector option model
 * @param {number} index - Position in filtered options array
 * @param {boolean} isCenter - Whether card is active card
 * @returns {HTMLDivElement}
 */
function createOptionCard(option, index, isCenter) {
  if (isInlineOption(option)) {
    return createInlineActionCard(index, isCenter);
  }

  return createTemplateCard(option.template, index, isCenter);
}

/**
 * Create a template card node.
 * @param {Object} template - Template data
 * @param {number} index - Position in filtered options array
 * @param {boolean} isCenter - Whether card is active card
 * @returns {HTMLDivElement}
 */
function createTemplateCard(template, index, isCenter) {
  const card = document.createElement('div');
  card.className = 'template-card';
  card.classList.add(isCenter ? 'selected' : 'side');

  const isDefault = isDefaultTemplate(template);

  card.innerHTML = `
    <div class="template-card-header">
      <div class="template-card-name" title="${escapeHtml(template.name)}">${escapeHtml(template.name)}</div>
      <span class="template-card-chatbot">${extractParameters(template.prompt).length} params</span>
    </div>
    <div class="template-card-preview">${escapeHtml(template.prompt)}</div>
    <div class="card-parameters"></div>
    <div class="template-card-footer">
      <button class="default-btn" type="button" data-template-id="${template.id}" title="${isDefault ? 'Unpin default action' : 'Pin as default action'}">${isDefault ? 'Default (Pinned)' : 'Set default'}</button>
    </div>
  `;

  renderCardParameters(card, template);

  card.addEventListener('click', () => {
    currentIndex = index;
    renderCarousel();
  });

  const button = card.querySelector('.default-btn');
  if (button) {
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      currentIndex = index;
      await toggleDefault();
      renderCarousel();
    });
  }

  return card;
}

/**
 * Create the inline action card node.
 * @param {number} index - Position in filtered options array
 * @param {boolean} isCenter - Whether card is active card
 * @returns {HTMLDivElement}
 */
function createInlineActionCard(index, isCenter) {
  const card = document.createElement('div');
  card.className = 'template-card';
  card.classList.add(isCenter ? 'selected' : 'side');

  const instruction = getInlineInstructionText();
  const previewText = instruction || 'Type your instruction in the search field, then run this action.';

  card.innerHTML = `
    <div class="template-card-header">
      <div class="template-card-name" title="${INLINE_ACTION_LABEL}">${INLINE_ACTION_LABEL}</div>
      <span class="template-card-chatbot inline">modal only</span>
    </div>
    <div class="template-card-preview">${escapeHtml(previewText)}</div>
    <div class="template-card-footer"></div>
  `;

  card.addEventListener('click', () => {
    currentIndex = index;
    setSelectorStatus('');
    renderCarousel();
  });

  return card;
}

/**
 * Render parameter selectors for template parameters.
 * @param {HTMLElement} card - Card container
 * @param {Object} template - Template data
 */
function renderCardParameters(card, template) {
  const params = extractParameters(template.prompt);

  if (!params.length) {
    return;
  }

  const paramContainer = card.querySelector('.card-parameters');
  const currentParams = getTemplateParams(template.id);

  params.forEach((param) => {
    const select = document.createElement('select');
    select.className = 'card-parameter-select';
    select.title = param.name;

    param.options.forEach((optionValue) => {
      const optionElement = document.createElement('option');
      optionElement.value = optionValue;
      optionElement.textContent = `${param.name}: ${optionValue}`;
      select.appendChild(optionElement);
    });

    const savedValue = currentParams[param.name];
    if (savedValue && param.options.includes(savedValue)) {
      select.value = savedValue;
    } else {
      select.value = param.options[0];
      currentParams[param.name] = param.options[0];
      setTemplateParams(template.id, currentParams);
    }

    select.addEventListener('click', (event) => {
      event.stopPropagation();
    });

    select.addEventListener('change', (event) => {
      event.stopPropagation();
      const updatedParams = getTemplateParams(template.id);
      updatedParams[param.name] = event.target.value;
      setTemplateParams(template.id, updatedParams);
    });

    paramContainer.appendChild(select);
  });
}

/**
 * Update previous and next navigation button state.
 */
function updateNavigationButtons() {
  const hasNavigableCards = filteredOptions.length > 1;
  prevBtn.disabled = !hasNavigableCards;
  nextBtn.disabled = !hasNavigableCards;
}

/**
 * Select previous option in filtered set.
 */
function navigatePrev() {
  if (filteredOptions.length <= 1) {
    return;
  }

  currentIndex = (currentIndex - 1 + filteredOptions.length) % filteredOptions.length;
  setSelectorStatus('');
  renderCarousel();
}

/**
 * Select next option in filtered set.
 */
function navigateNext() {
  if (filteredOptions.length <= 1) {
    return;
  }

  currentIndex = (currentIndex + 1) % filteredOptions.length;
  setSelectorStatus('');
  renderCarousel();
}

/**
 * Send selected option to main process and close selector.
 */
function confirmSelection() {
  const selectedOption = getCurrentSelectedOption();

  if (!selectedOption) {
    return;
  }

  if (isInlineOption(selectedOption)) {
    const inlineInstruction = getInlineInstructionText();
    if (!inlineInstruction) {
      setSelectorStatus('Inline action requires instruction text.', 'error');
      renderConfirmButtonState();
      return;
    }

    window.electronAPI.templateSelected(null, capturedText, {
      executionMode: 'inline',
      inlineInstruction
    });
    return;
  }

  const selectedTemplate = selectedOption.template;
  if (!selectedTemplate) {
    return;
  }

  localStorage.setItem('lastSelectedTemplateId', selectedTemplate.id.toString());
  window.electronAPI.templateSelected(selectedTemplate, capturedText, {
    executionMode: 'template'
  });
}

/**
 * Toggle selected template as pinned default template.
 */
async function toggleDefault() {
  const selectedOption = getCurrentSelectedOption();
  if (!selectedOption || isInlineOption(selectedOption)) {
    return;
  }

  const selectedTemplate = selectedOption.template;
  if (!selectedTemplate) {
    return;
  }

  try {
    const nextId = defaultTemplateId === selectedTemplate.id ? '' : String(selectedTemplate.id);
    const result = await window.electronAPI.setDefaultTemplateId(nextId);

    if (!result?.success) {
      console.warn('Failed to set default action:', result?.error);
      return;
    }

    defaultTemplateId = result.id ? Number(result.id) : null;
    localStorage.setItem('defaultTemplateId', result.id || '');
  } catch (error) {
    console.error('Error toggling default action:', error);
  }
}

/**
 * Notify main process that selection was cancelled.
 */
function cancelSelection() {
  window.electronAPI.templateSelectionCancelled();
}

/**
 * Update search query and rerender filtered cards.
 * @param {Event} event - Input event
 */
function handleSearchInput(event) {
  const selectedOptionKey = getCurrentSelectedOptionKey();
  searchQuery = event.target.value || '';
  setSelectorStatus('');
  applyTemplateFilter({ selectedOptionKey });
  renderCarousel();
}

/**
 * Handle provider-pill click to toggle dropdown visibility.
 * @param {Event} event
 * @returns {void}
 */
function handleProviderPillClick(event) {
  event.preventDefault();
  event.stopPropagation();
  if (!selectorProviderDropdown) {
    return;
  }
  const nextOpenState = !selectorProviderDropdown.classList.contains('visible');
  setProviderDropdownOpen(nextOpenState);
}

/**
 * Handle provider dropdown item selection and synchronization.
 * @param {Event} event
 * @returns {Promise<void>}
 */
async function handleProviderDropdownClick(event) {
  const target = event.target;
  const item = target instanceof Element ? target.closest('.selector-provider-item') : null;
  if (!item) {
    return;
  }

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
}

/**
 * Handle document-level click for provider dropdown dismiss behavior.
 * @param {MouseEvent} event
 * @returns {void}
 */
function handleDocumentClick(event) {
  if (!selectorProviderWrap || !selectorProviderDropdown) {
    return;
  }

  const target = event.target;
  if (!(target instanceof Element)) {
    setProviderDropdownOpen(false);
    return;
  }

  if (target.closest('#selectorProviderWrap')) {
    return;
  }

  if (selectorProviderDropdown.classList.contains('visible')) {
    setProviderDropdownOpen(false);
  }
}

/**
 * Determine if current keydown originates from search input.
 * @returns {boolean}
 */
function isSearchInputFocused() {
  return document.activeElement === templateSearchInput;
}

/**
 * Handle keyboard shortcuts for selector actions.
 * @param {KeyboardEvent} event - Keyboard event
 */
function handleKeydown(event) {
  const searchInputFocused = isSearchInputFocused();
  const providerDropdownOpen = Boolean(selectorProviderDropdown?.classList.contains('visible'));

  if (event.key === 'ArrowLeft') {
    if (searchInputFocused) {
      return;
    }
    event.preventDefault();
    navigatePrev();
    return;
  }

  if (event.key === 'ArrowRight') {
    if (searchInputFocused) {
      return;
    }
    event.preventDefault();
    navigateNext();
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
    return;
  }

  if ((event.key === 'd' || event.key === 'D') && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    toggleDefault().then(() => renderCarousel());
  }
}

/**
 * Bind selector event listeners.
 */
function setupEventListeners() {
  prevBtn.addEventListener('click', navigatePrev);
  nextBtn.addEventListener('click', navigateNext);
  confirmBtn.addEventListener('click', confirmSelection);
  cancelBtn.addEventListener('click', cancelSelection);
  closeBtn.addEventListener('click', cancelSelection);

  if (templateSearchInput) {
    templateSearchInput.addEventListener('input', handleSearchInput);
  }

  if (selectorProviderPill) {
    selectorProviderPill.addEventListener('click', handleProviderPillClick);
  }

  if (selectorProviderDropdown) {
    selectorProviderDropdown.addEventListener('click', (event) => {
      void handleProviderDropdownClick(event);
    });
  }

  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleKeydown);
}

/**
 * Escape HTML entities in user-provided text.
 * @param {string} text - Raw text
 * @returns {string}
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
