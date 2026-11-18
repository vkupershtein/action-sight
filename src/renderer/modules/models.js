import { MODEL_OPTIONS } from '../config/model-options.js';
import { getSelectedModel, setSelectedModel } from './state.js';

const MODEL_SELECTION_UPDATED_EVENT = 'model-selection-updated';
let modelSelectorRefs = null;
let cachedChatGptModels = [];
let chatGptModelLoadGeneration = 0;

/**
 * Load discovered ChatGPT models if connected.
 * @returns {Promise<Array<{id: string, label: string}>>}
 */
export async function loadDiscoveredChatGptModels() {
  const generation = ++chatGptModelLoadGeneration;
  try {
    const status = await window.electronAPI?.getChatGptStatus?.();
    if (status?.connected && status.hasPlanUse) {
      const models = await window.electronAPI?.getChatGptModels?.();
      const currentStatus = await window.electronAPI?.getChatGptStatus?.();
      if (generation !== chatGptModelLoadGeneration) return cachedChatGptModels;
      if (!currentStatus?.connected || currentStatus.activeAccountId !== status.activeAccountId) {
        cachedChatGptModels = [];
        return [];
      }
      if (Array.isArray(models)) {
        cachedChatGptModels = models.filter((model) => typeof model?.slug === 'string' && model.slug.trim()).map((model) => ({
          id: `chatgpt:${model.slug}`,
          label: model.displayName || model.slug
        }));
        return cachedChatGptModels;
      }
    }
  } catch {
    if (generation === chatGptModelLoadGeneration) cachedChatGptModels = [];
  }
  if (generation !== chatGptModelLoadGeneration) return cachedChatGptModels;
  cachedChatGptModels = [];
  return [];
}

/**
 * Populate the custom model dropdown with options.
 * @param {HTMLElement} dropdownEl
 * @param {Array<{group: string|null, items: Array<{id: string, label: string}>}>} groupedOptions
 * @param {string} currentModel
 */
export function populateDropdown(dropdownEl, groupedOptions, currentModel) {
  if (!dropdownEl) return;
  dropdownEl.innerHTML = '';

  groupedOptions.forEach((groupObj) => {
    if (groupObj.group) {
      const header = document.createElement('div');
      header.className = 'model-dropdown-group-header';
      header.textContent = groupObj.group;
      dropdownEl.appendChild(header);
    }

    groupObj.items.forEach((option) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `model-dropdown-item${option.id === currentModel ? ' active' : ''}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.id === currentModel));
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = option.label;
      item.appendChild(label);
      item.title = option.label;
      item.dataset.modelId = option.id;
      dropdownEl.appendChild(item);
    });
  });
}

/**
 * Return model options including current custom model when needed.
 * @param {string} currentModel
 * @returns {Array<{group: string|null, items: Array<{id: string, label: string}>}>}
 */
export function getModelOptionsWithCurrent(currentModel) {
  const normalizedCurrent = String(currentModel || '').trim();
  const options = [];

  if (cachedChatGptModels.length > 0) {
    options.push({ group: 'ChatGPT Plan', items: [...cachedChatGptModels] });
    options.push({ group: 'OpenRouter', items: [...MODEL_OPTIONS] });
  } else {
    options.push({ group: null, items: [...MODEL_OPTIONS] });
  }

  const allKnownIds = new Set([
    ...cachedChatGptModels.map((m) => m.id),
    ...MODEL_OPTIONS.map((m) => m.id)
  ]);

  if (normalizedCurrent && !allKnownIds.has(normalizedCurrent)) {
    const customLabel = normalizedCurrent.startsWith('chatgpt:')
      ? `ChatGPT: ${normalizedCurrent.slice('chatgpt:'.length)}`
      : `Custom: ${normalizedCurrent}`;
    options[0].items = [{ id: normalizedCurrent, label: customLabel }, ...options[0].items];
  }

  return options;
}

/**
 * Resolve display label for one model identifier.
 * @param {string} modelId
 * @returns {string}
 */
export function resolveModelLabel(modelId) {
  const normalizedModelId = String(modelId || '').trim();
  if (!normalizedModelId) return 'Select Model';

  const inGpt = cachedChatGptModels.find((item) => item.id === normalizedModelId);
  if (inGpt) return inGpt.label;

  const inOr = MODEL_OPTIONS.find((item) => item.id === normalizedModelId);
  if (inOr) return inOr.label;

  if (normalizedModelId.startsWith('chatgpt:')) {
    const slug = normalizedModelId.slice('chatgpt:'.length);
    return `ChatGPT: ${slug}`;
  }

  return normalizedModelId;
}

/**
 * Dispatch selected-model synchronization event.
 * @param {string} modelId
 * @returns {void}
 */
function emitModelSelectionUpdated(modelId) {
  window.dispatchEvent(new CustomEvent(MODEL_SELECTION_UPDATED_EVENT, {
    detail: { modelId: String(modelId || '').trim() }
  }));
}

/**
 * Render model selector UI for one model value.
 * @param {string} modelId
 * @returns {void}
 */
function renderModelSelectionUi(modelId) {
  if (!modelSelectorRefs?.modelPillText || !modelSelectorRefs?.modelDropdown) return;
  const normalizedModelId = String(modelId || '').trim();
  modelSelectorRefs.modelPillText.textContent = resolveModelLabel(normalizedModelId);
  modelSelectorRefs.modelPill.title = resolveModelLabel(normalizedModelId);
  populateDropdown(
    modelSelectorRefs.modelDropdown,
    getModelOptionsWithCurrent(normalizedModelId),
    normalizedModelId
  );
}

/** Open or close the header model list and synchronize its accessible trigger state. */
export function setModelDropdownOpen(open) {
  const trigger = document.getElementById('modelPill');
  const dropdown = document.getElementById('modelDropdown');
  if (!trigger || !dropdown) return;
  dropdown.classList.toggle('visible', open);
  trigger.setAttribute('aria-expanded', String(open));
}

/** Navigate model options with arrow keys and return focus to the trigger on Escape. */
function handleModelMenuKeydown(event) {
  const dropdown = modelSelectorRefs?.modelDropdown;
  if (!dropdown) return;
  const options = [...dropdown.querySelectorAll('.model-dropdown-item')];
  if (['Enter', ' '].includes(event.key) && options.includes(event.target)) {
    event.preventDefault();
    event.target.click();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    setModelDropdownOpen(false);
    modelSelectorRefs.modelPill.focus();
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !options.length) return;
  event.preventDefault();
  setModelDropdownOpen(true);
  const current = options.indexOf(document.activeElement);
  const initial = Math.max(0, options.findIndex((option) => option.classList.contains('active')));
  let next = current < 0 ? initial : (current + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = options.length - 1;
  options[next].focus();
}

/**
 * Apply selected model to renderer state and UI.
 * @param {string} modelId
 * @param {{persist?: boolean, emitEvent?: boolean, closeDropdown?: boolean}} [options]
 * @returns {Promise<void>}
 */
export async function applyModelSelection(modelId, options = {}) {
  const normalizedModelId = String(modelId || '').trim();
  if (!normalizedModelId) return;

  const persist = options.persist !== false;
  const emitEvent = options.emitEvent !== false;
  const closeDropdown = options.closeDropdown !== false;
  const restoreFocus = modelSelectorRefs?.modelDropdown?.contains(document.activeElement);

  setSelectedModel(normalizedModelId);
  renderModelSelectionUi(normalizedModelId);

  if (modelSelectorRefs?.modelDropdown && closeDropdown) {
    setModelDropdownOpen(false);
    if (restoreFocus) modelSelectorRefs.modelPill.focus();
  }

  if (emitEvent) {
    emitModelSelectionUpdated(normalizedModelId);
  }

  if (!persist) return;
  try {
    await window.electronAPI.setSelectedModel(normalizedModelId);
  } catch (err) {
    console.warn('[Models] Failed to persist selected model:', err?.message || err);
  }
}

/**
 * Return model selection synchronization event name.
 * @returns {string}
 */
export function getModelSelectionUpdatedEventName() {
  return MODEL_SELECTION_UPDATED_EVENT;
}

/**
 * Initialize the custom model selector with dropdown.
 * @returns {Promise<void>}
 */
export async function initModelSelector() {
  const modelPill = document.getElementById('modelPill');
  const modelPillText = document.getElementById('modelPillText');
  const modelDropdown = document.getElementById('modelDropdown');

  if (!modelPill || !modelPillText || !modelDropdown) return;
  modelSelectorRefs = { modelPill, modelPillText, modelDropdown };
  modelPill.addEventListener('keydown', handleModelMenuKeydown);
  modelDropdown.addEventListener('keydown', handleModelMenuKeydown);

  await loadDiscoveredChatGptModels();

  let currentModel = getSelectedModel();
  if (!currentModel) {
    try {
      const settings = await window.electronAPI.getLlmSettings();
      currentModel = String(settings?.selectedModel || '').trim();
    } catch (err) {
      console.warn('[Models] Failed to load selected model:', err?.message || err);
    }
  }

  if (currentModel) {
    await applyModelSelection(currentModel, {
      persist: false,
      emitEvent: false,
      closeDropdown: false
    });
  } else {
    modelPillText.textContent = 'Select Model';
    populateDropdown(modelDropdown, getModelOptionsWithCurrent(''), '');
  }

  modelDropdown.addEventListener('click', async (event) => {
    const target = event.target;
    const item = target instanceof Element ? target.closest('.model-dropdown-item') : null;
    if (!item) return;

    const modelId = item.dataset.modelId;
    if (!modelId) return;

    await applyModelSelection(modelId, {
      persist: true,
      emitEvent: true,
      closeDropdown: true
    });
  });

  if (window.electronAPI?.onSelectedModelChanged) {
    window.electronAPI.onSelectedModelChanged((modelId) => {
      const normalizedModelId = String(modelId || '').trim();
      if (!normalizedModelId || normalizedModelId === getSelectedModel()) return;
      void applyModelSelection(normalizedModelId, {
        persist: false,
        emitEvent: true,
        closeDropdown: false
      });
    });
  }

  if (window.electronAPI?.onChatGptStatusChanged) {
    window.electronAPI.onChatGptStatusChanged(async () => {
      await loadDiscoveredChatGptModels();
      renderModelSelectionUi(getSelectedModel());
    });
  }
}
