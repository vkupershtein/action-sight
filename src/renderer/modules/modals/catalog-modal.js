import { getDomElements } from '../dom.js';
import { loadTemplates } from '../templates.js';
import { showNotification } from '../notifications.js';

let catalog = { templates: [], categories: [] };

function normalizeCatalog(payload) {
  if (!payload || typeof payload !== 'object') {
    return { templates: [], categories: [] };
  }
  const templates = Array.isArray(payload.templates) ? payload.templates : [];
  const categories = Array.isArray(payload.categories) ? payload.categories : [];
  return { ...payload, templates, categories };
}

function getCurrentFilters() {
  const dom = getDomElements();
  const search = dom.catalogSearchInput?.value?.trim().toLowerCase() || '';
  const category = dom.catalogCategorySelect?.value || 'all';
  return { search, category };
}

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

function renderCatalogList() {
  const dom = getDomElements();
  if (!dom.catalogList) return;

  const items = filterCatalogItems();
  dom.catalogList.innerHTML = '';

  if (items.length === 0) {
    dom.catalogList.innerHTML = '<div class="catalog-empty">No templates match your filters.</div>';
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

    groupItems.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'catalog-item';

      card.innerHTML = `
        <div class="catalog-item-header">
          <div class="catalog-item-name">${escapeHtml(item.name)}</div>
        </div>
        <div class="catalog-item-description">${escapeHtml(item.description || '')}</div>
        <div class="catalog-item-prompt">${escapeHtml(item.prompt || '')}</div>
        <div class="catalog-item-actions">
          <button class="btn btn-primary btn-small" data-template-id="${escapeHtml(item.id)}">Add to My Templates</button>
        </div>
      `;

      const addButton = card.querySelector('button');
      addButton.addEventListener('click', async () => {
        await addCatalogTemplate(item);
      });

      dom.catalogList.appendChild(card);
    });
  });
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML;
}

async function addCatalogTemplate(item) {
  try {
    const templateData = normalizeCatalogTemplateForAdd(item);
    if (!templateData) {
      showNotification('Template entry is invalid and cannot be added.', 'error');
      return;
    }

    await window.electronAPI.addTemplate(templateData);
    await loadTemplates();
    showNotification(`Added template: ${item.name}`, 'info');
  } catch (error) {
    console.error('[Catalog] Failed to add template:', error);
    showNotification('Failed to add template from catalog', 'error');
  }
}

/**
 * Normalize one catalog template entry for safe add-template IPC calls.
 * @param {object} item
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
    enableWebSearch: !!(item.enableWebSearch ?? item.enable_web_search)
  };
}

function setCatalogData(nextCatalog) {
  catalog = normalizeCatalog(nextCatalog);
  buildCategoryOptions();
  renderCatalogList();
}

export async function initCatalogModal() {
  const dom = getDomElements();

  try {
    const data = await window.electronAPI.getPromptTemplateCatalog();
    setCatalogData(data);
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
    openCatalogModal();
  });

  dom.closeCatalogModalBtn?.addEventListener('click', closeCatalogModal);

  dom.catalogModal?.addEventListener('click', (event) => {
    if (event.target === dom.catalogModal) {
      closeCatalogModal();
    }
  });

  dom.catalogSearchInput?.addEventListener('input', renderCatalogList);
  dom.catalogCategorySelect?.addEventListener('change', renderCatalogList);
}

export function openCatalogModal() {
  const dom = getDomElements();
  if (!dom.catalogModal) return;
  dom.catalogModal.classList.add('active');
  renderCatalogList();
}

export function closeCatalogModal() {
  const dom = getDomElements();
  if (!dom.catalogModal) return;
  dom.catalogModal.classList.remove('active');
}
