import { extractParameters } from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { loadAndApplyTheme, subscribeToThemeChanges } from './modules/theme.js';

let allTemplates = [];
let filteredTemplates = [];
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

/**
 * Initialize the template selector window.
 */
async function init() {
  setupDebugLogging({ label: 'Template Selector' });
  await loadAndApplyTheme();
  subscribeToThemeChanges();

  const urlParams = new URLSearchParams(window.location.search);
  const encodedText = urlParams.get('text') || '';
  capturedText = encodedText ? decodeURIComponent(encodedText) : '';

  await loadTemplates();
  await loadDefaultTemplateId();
  setInitialTemplateSelection();
  applyTemplateFilter({ selectedTemplateId: getSelectedTemplateIdFromAllTemplates() });
  setupEventListeners();
  renderCarousel();

  if (templateSearchInput) {
    templateSearchInput.focus();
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
    currentIndex = 0;
    return;
  }

  const lastSelectedIndex = allTemplates.findIndex((template) => template.id.toString() === lastSelectedId);
  currentIndex = lastSelectedIndex >= 0 ? lastSelectedIndex : 0;
}

/**
 * Return selected template id from the unfiltered template set.
 * @returns {number|null}
 */
function getSelectedTemplateIdFromAllTemplates() {
  if (!allTemplates.length) {
    return null;
  }

  const template = allTemplates[currentIndex];
  return template?.id ?? null;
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
 * Apply search filtering and maintain selection when possible.
 * @param {Object} options - Filter options
 * @param {number|null} options.selectedTemplateId - Template id to preserve if still present
 */
function applyTemplateFilter({ selectedTemplateId = null } = {}) {
  filteredTemplates = filterTemplatesByName(searchQuery);

  if (filteredTemplates.length === 0) {
    currentIndex = 0;
    return;
  }

  if (selectedTemplateId != null) {
    const preservedIndex = filteredTemplates.findIndex((template) => template.id === selectedTemplateId);
    if (preservedIndex >= 0) {
      currentIndex = preservedIndex;
      return;
    }
  }

  if (currentIndex < 0 || currentIndex >= filteredTemplates.length) {
    currentIndex = 0;
  }
}

/**
 * Read currently selected template from filtered set.
 * @returns {Object|null}
 */
function getCurrentSelectedTemplate() {
  if (!filteredTemplates.length) {
    return null;
  }

  return filteredTemplates[currentIndex] || null;
}

/**
 * Read currently selected template id from filtered set.
 * @returns {number|null}
 */
function getCurrentSelectedTemplateId() {
  const selectedTemplate = getCurrentSelectedTemplate();
  return selectedTemplate?.id ?? null;
}

/**
 * Render the carousel view for filtered templates.
 */
function renderCarousel() {
  if (!allTemplates.length) {
    carouselTrack.innerHTML = '<div class="no-templates">No templates available.<br>Please create templates first.</div>';
    confirmBtn.disabled = true;
    updateNavigationButtons();
    return;
  }

  if (!filteredTemplates.length) {
    carouselTrack.innerHTML = '<div class="no-templates">No matching templates.</div>';
    confirmBtn.disabled = true;
    updateNavigationButtons();
    return;
  }

  confirmBtn.disabled = false;
  carouselTrack.innerHTML = '';

  const indicesToShow = buildVisibleIndices();
  indicesToShow.forEach((index, position) => {
    const template = filteredTemplates[index];
    const isActive = filteredTemplates.length > 1 ? position === 1 : true;
    const card = createTemplateCard(template, index, isActive);
    carouselTrack.appendChild(card);
  });

  updateNavigationButtons();
}

/**
 * Build visible carousel indices around selected index.
 * @returns {number[]}
 */
function buildVisibleIndices() {
  const templateCount = filteredTemplates.length;

  if (templateCount === 1) {
    return [0];
  }

  if (templateCount === 2) {
    return [(currentIndex + 1) % templateCount, currentIndex];
  }

  const prevIndex = (currentIndex - 1 + templateCount) % templateCount;
  const nextIndex = (currentIndex + 1) % templateCount;
  return [prevIndex, currentIndex, nextIndex];
}

/**
 * Create a template card node.
 * @param {Object} template - Template data
 * @param {number} index - Position in filtered templates array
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
      <button class="default-btn" type="button" data-template-id="${template.id}" title="${isDefault ? 'Unpin default template' : 'Pin as default template'}">${isDefault ? 'Default (Pinned)' : 'Set default'}</button>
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
  const hasNavigableCards = filteredTemplates.length > 1;
  prevBtn.disabled = !hasNavigableCards;
  nextBtn.disabled = !hasNavigableCards;
}

/**
 * Select previous template in filtered set.
 */
function navigatePrev() {
  if (filteredTemplates.length <= 1) {
    return;
  }

  currentIndex = (currentIndex - 1 + filteredTemplates.length) % filteredTemplates.length;
  renderCarousel();
}

/**
 * Select next template in filtered set.
 */
function navigateNext() {
  if (filteredTemplates.length <= 1) {
    return;
  }

  currentIndex = (currentIndex + 1) % filteredTemplates.length;
  renderCarousel();
}

/**
 * Send selected template to main process and close selector.
 */
function confirmSelection() {
  const selectedTemplate = getCurrentSelectedTemplate();

  if (!selectedTemplate) {
    return;
  }

  localStorage.setItem('lastSelectedTemplateId', selectedTemplate.id.toString());
  window.electronAPI.templateSelected(selectedTemplate, capturedText);
}

/**
 * Toggle selected template as pinned default template.
 */
async function toggleDefault() {
  const selectedTemplate = getCurrentSelectedTemplate();

  if (!selectedTemplate) {
    return;
  }

  try {
    const nextId = defaultTemplateId === selectedTemplate.id ? '' : String(selectedTemplate.id);
    const result = await window.electronAPI.setDefaultTemplateId(nextId);

    if (!result?.success) {
      console.warn('Failed to set default template:', result?.error);
      return;
    }

    defaultTemplateId = result.id ? Number(result.id) : null;
    localStorage.setItem('defaultTemplateId', result.id || '');
  } catch (error) {
    console.error('Error toggling default template:', error);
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
  const selectedTemplateId = getCurrentSelectedTemplateId();
  searchQuery = event.target.value || '';
  applyTemplateFilter({ selectedTemplateId });
  renderCarousel();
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
