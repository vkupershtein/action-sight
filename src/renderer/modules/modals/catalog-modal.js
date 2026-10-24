import { getDomElements } from '../dom.js';
import { showNotification } from '../notifications.js';

let catalog = { templates: [], categories: [] };
let installedTemplateKeys = new Set();

/**
 * Normalize catalog payload ensuring arrays are present.
 * @param {object} payload - Catalog payload.
 * @returns {{templates: Array, categories: Array}}
 */
function normalizeCatalog(payload) {
  if (!payload || typeof payload !== 'object') {
    return { templates: [], categories: [] };
  }
  const templates = Array.isArray(payload.templates) ? payload.templates : [];
  const categories = Array.isArray(payload.categories) ? payload.categories : [];
  return { ...payload, templates, categories };
}

/**
 * Get current search and category filter values.
 * @returns {{search: string, category: string}}
 */
function getCurrentFilters() {
  const dom = getDomElements();
  const search = dom.catalogSearchInput?.value?.trim().toLowerCase() || '';
  const category = dom.catalogCategorySelect?.value || 'all';
  return { search, category };
}

/**
 * Populate category dropdown with available categories.
 * @returns {void}
 */
function buildCategoryOptions() {
  const dom = getDomElements();
  if (!dom.catalogCategorySelect) return;

  const categories = catalog.categories?.length
    ? catalog.categories
    : Array.from(new Set(catalog.templates.map((item) => item.category).filter(Boolean)));

  dom.catalogCategorySelect.innerHTML = '';
  const allOption = document.createElement('option');
  allOption.value = 'all';
  allOption.textContent = 'All categories';
  dom.catalogCategorySelect.appendChild(allOption);

  categories.forEach((category) => {
    const option = document.createElement('option');
    option.value = category;
    option.textContent = category;
    dom.catalogCategorySelect.appendChild(option);
  });
}

/**
 * Filter catalog items by search string and category.
 * @returns {Array<object>}
 */
function filterCatalogItems() {
  const { search, category } = getCurrentFilters();

  return catalog.templates.filter((item) => {
    const matchesCategory = category === 'all' || item.category === category;
    if (!matchesCategory) return false;

    if (!search) return true;
    const haystack = `${item.name} ${item.description || ''} ${item.prompt || ''}`.toLowerCase();
    return haystack.includes(search);
  });
}

/**
 * Render catalog action cards grouped by category.
 * @returns {void}
 */
function renderCatalogList() {
  const dom = getDomElements();
  if (!dom.catalogList) return;

  const items = filterCatalogItems();
  dom.catalogList.innerHTML = '';

  if (items.length === 0) {
    dom.catalogList.innerHTML = '<div class="catalog-empty">No actions match your filters.</div>';
    return;
  }

  const grouped = items.reduce((acc, item) => {
    const group = item.category || 'Other';
    if (!acc[group]) acc[group] = [];
    acc[group].push(item);
    return acc;
  }, {});

  Object.entries(grouped).forEach(([groupName, groupItems]) => {
    const header = document.createElement('div');
    header.className = 'catalog-category-title';
    header.textContent = groupName;
    dom.catalogList.appendChild(header);

    const groupContainer = document.createElement('div');
    groupContainer.className = 'catalog-group-container';

    groupItems.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'catalog-item';
      const previewText = buildCatalogPreview(item);
      const isInstalled = isCatalogItemInstalled(item);

      const actionHtml = isInstalled
        ? '<span class="catalog-installed-label">Installed</span>'
        : `<button type="button" class="catalog-install-btn" data-template-id="${escapeHtml(item.id)}">Install</button>`;

      card.innerHTML = `
        <div class="catalog-item-info">
          <div class="catalog-item-name">${escapeHtml(item.name)}</div>
          <div class="catalog-item-preview">${escapeHtml(previewText)}</div>
        </div>
        <div class="catalog-item-actions">
          ${actionHtml}
        </div>
      `;

      const addButton = card.querySelector('button.catalog-install-btn');
      if (addButton && !isInstalled) {
        addButton.addEventListener('click', async () => {
          await addCatalogTemplate(item);
        });
      }

      groupContainer.appendChild(card);
    });

    dom.catalogList.appendChild(groupContainer);
  });
}

/**
 * Escape text for safe HTML interpolation.
 * @param {string} text - Raw string.
 * @returns {string}
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML;
}

/**
 * Add a template from catalog to local database.
 * @param {object} item - Template item.
 * @returns {Promise<void>}
 */
async function addCatalogTemplate(item) {
  try {
    const templateData = normalizeCatalogTemplateForAdd(item);
    if (!templateData) {
      showNotification('Action entry is invalid and cannot be added.', 'error');
      return;
    }

    await window.electronAPI.addTemplate(templateData);
    await refreshInstalledTemplates();
    window.dispatchEvent(new CustomEvent('templates-changed'));
    renderCatalogList();
    showNotification(`Added action: ${item.name}`, 'info');
  } catch (error) {
    console.error('[Catalog] Failed to add action:', error);
    showNotification(error?.message || 'Failed to add action from library', 'error');
  }
}

/**
 * Normalize one template identity key for installed-state matching.
 * @param {object} template - Template.
 * @returns {string}
 */
function buildTemplateIdentityKey(template) {
  const name = String(template?.name || '').trim().toLowerCase();
  return name;
}

/**
 * Determine whether one catalog item is already installed in tools.
 * @param {object} item - Catalog item.
 * @returns {boolean}
 */
function isCatalogItemInstalled(item) {
  const catalogKey = buildTemplateIdentityKey(item);
  if (!catalogKey) return false;
  return installedTemplateKeys.has(catalogKey);
}

/**
 * Refresh installed templates cache from live IPC source.
 * @returns {Promise<void>}
 */
async function refreshInstalledTemplates() {
  try {
    const installed = await window.electronAPI.getTemplates();
    const keys = new Set();
    (Array.isArray(installed) ? installed : []).forEach((template) => {
      const key = buildTemplateIdentityKey(template);
      if (key) keys.add(key);
    });
    installedTemplateKeys = keys;
  } catch (error) {
    console.warn('[Catalog] Failed to refresh installed template cache:', error);
  }
}

/**
 * Build compact preview text for one catalog item.
 * @param {object} item - Catalog item.
 * @returns {string}
 */
function buildCatalogPreview(item) {
  const description = String(item?.description || '').trim();
  if (description) return description;

  const prompt = String(item?.prompt || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!prompt) return '';
  return prompt.length > 120 ? `${prompt.slice(0, 120)}...` : prompt;
}

/**
 * Normalize one catalog template entry for safe add-template IPC calls.
 * @param {object} item - Catalog item.
 * @returns {object|null}
 */
function normalizeCatalogTemplateForAdd(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return null;
  }

  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
  if (!name || !prompt) {
    return null;
  }

  return {
    name,
    prompt,
    allowPreSendInput: !!(
      item.allowPreSendInput ??
      item.allow_pre_send_input ??
      item.allowImageInput ??
      item.allow_image_input ??
      item.allowPdfInput ??
      item.allow_pdf_input
    ),
    allowScreenshotInput: !!(item.allowScreenshotInput ?? item.allow_screenshot_input),
    enableWebSearch: !!(item.enableWebSearch ?? item.enable_web_search ?? item.enableWebFetch ?? item.enable_web_fetch),
    enableWebFetch: !!(item.enableWebSearch ?? item.enable_web_search ?? item.enableWebFetch ?? item.enable_web_fetch),
    reasoningEffort: item.reasoningEffort ?? item.reasoning_effort ?? null
  };
}

/**
 * Set and normalize new catalog dataset.
 * @param {object} nextCatalog - Next catalog data.
 * @returns {void}
 */
function setCatalogData(nextCatalog) {
  catalog = normalizeCatalog(nextCatalog);
  buildCategoryOptions();
  renderCatalogList();
}

/**
 * Initialize catalog modal event handlers and data loading.
 * @returns {Promise<void>}
 */
export async function initCatalogModal() {
  const dom = getDomElements();

  try {
    const data = await window.electronAPI.getPromptTemplateCatalog();
    setCatalogData(data);
    await refreshInstalledTemplates();
    renderCatalogList();
  } catch (error) {
    console.warn('[Catalog] Failed to load catalog:', error);
  }

  if (window.electronAPI.onPromptTemplateCatalogUpdated) {
    window.electronAPI.onPromptTemplateCatalogUpdated((payload) => {
      if (payload?.catalog) {
        setCatalogData(payload.catalog);
      }
    });
  }

  dom.catalogTemplateBtn?.addEventListener('click', () => {
    void openCatalogModal();
  });

  dom.closeCatalogModalBtn?.addEventListener('click', closeCatalogModal);

  dom.catalogModal?.addEventListener('click', (event) => {
    if (event.target === dom.catalogModal) {
      closeCatalogModal();
    }
  });

  dom.catalogSearchInput?.addEventListener('input', renderCatalogList);
  dom.catalogCategorySelect?.addEventListener('change', renderCatalogList);
  window.addEventListener('templates-changed', () => {
    void refreshInstalledTemplates().then(() => {
      renderCatalogList();
    });
  });
}

/**
 * Open catalog modal.
 * @returns {Promise<void>}
 */
export async function openCatalogModal() {
  const dom = getDomElements();
  if (!dom.catalogModal) return;
  await refreshInstalledTemplates();
  dom.catalogModal.classList.add('active');
  renderCatalogList();
}

/**
 * Close catalog modal.
 * @returns {void}
 */
export function closeCatalogModal() {
  const dom = getDomElements();
  if (!dom.catalogModal) return;
  dom.catalogModal.classList.remove('active');
}
