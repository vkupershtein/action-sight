import { MODEL_OPTIONS } from '../config/model-options.js';
import { getSelectedModel, setSelectedModel } from './state.js';

const MODEL_SELECTION_UPDATED_EVENT = 'model-selection-updated';
let modelSelectorRefs = null;

/**
 * Populate the custom model dropdown with options.
 * @param {HTMLElement} dropdownEl
 * @param {Array<{id: string, label: string}>} options
 * @param {string} currentModel
 */
export function populateDropdown(dropdownEl, options, currentModel) {
  if (!dropdownEl) return;
  dropdownEl.innerHTML = '';

  options.forEach((option) => {
    const item = document.createElement('div');
    item.className = `model-dropdown-item${option.id === currentModel ? ' active' : ''}`;
    item.innerHTML = `
      <span class="check">${option.id === currentModel ? '&#10003;' : ''}</span>
      <span class="label">${option.label}</span>
    `;
    item.dataset.modelId = option.id;
    dropdownEl.appendChild(item);
  });
}

/**
 * Return model options including current custom model when needed.
 * @param {string} currentModel
 * @returns {Array<{id: string, label: string}>}
 */
export function getModelOptionsWithCurrent(currentModel) {
  const normalizedCurrent = String(currentModel || '').trim();
  const knownIds = new Set(MODEL_OPTIONS.map((option) => option.id));
  if (!normalizedCurrent || knownIds.has(normalizedCurrent)) {
    return [...MODEL_OPTIONS];
  }
  return [{ id: normalizedCurrent, label: `Custom: ${normalizedCurrent}` }, ...MODEL_OPTIONS];
}

/**
 * Resolve display label for one model identifier.
 * @param {string} modelId
 * @returns {string}
 */
export function resolveModelLabel(modelId) {
  const normalizedModelId = String(modelId || '').trim();
  const options = getModelOptionsWithCurrent(normalizedModelId);
  const model = options.find((item) => item.id === normalizedModelId);
  if (model) return model.label;
  return normalizedModelId || 'Select Model';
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
  populateDropdown(
    modelSelectorRefs.modelDropdown,
    getModelOptionsWithCurrent(normalizedModelId),
    normalizedModelId
  );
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

  setSelectedModel(normalizedModelId);
  renderModelSelectionUi(normalizedModelId);

  if (modelSelectorRefs?.modelDropdown && closeDropdown) {
    modelSelectorRefs.modelDropdown.classList.remove('visible');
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
}
