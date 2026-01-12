
import { extractParameters } from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';

// Template Selector Window Logic

let templates = [];
let currentIndex = 0;
let capturedText = '';

// DOM elements
const carouselTrack = document.getElementById('carouselTrack');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const confirmBtn = document.getElementById('confirmBtn');
const cancelBtn = document.getElementById('cancelBtn');
const closeBtn = document.getElementById('closeBtn');
let defaultTemplateId = null;

// Remove the comments I added in previous step which are now top 20 lines basically
// I will just replace the whole top section or match specific block

/**
 * Initialize the template selector
 */
async function init() {
  // Get captured text from window parameters (passed from main process)
  const urlParams = new URLSearchParams(window.location.search);
  const encodedText = urlParams.get('text') || '';
  
  // Explicitly decode the text (URLSearchParams.get() should decode automatically, but we do it explicitly for safety)
  capturedText = encodedText ? decodeURIComponent(encodedText) : '';
  
  console.log('[Template Selector] Captured text length:', capturedText.length);
  
  // Load templates
  await loadTemplates();

  // Load default pinned template id
  await loadDefaultTemplateId();
  
  // Set initial template selection based on last selection
  setInitialTemplateSelection();
  
  // Setup event listeners
  setupEventListeners();
  
  // Render initial view
  renderCarousel();
}

async function loadDefaultTemplateId() {
  try {
    const raw = await window.electronAPI.getDefaultTemplateId();
    defaultTemplateId = raw ? Number(raw) : null;
  } catch (err) {
    console.warn('[Template Selector] Failed to load default template id:', err?.message || err);
    defaultTemplateId = null;
  }
}

function isDefaultTemplate(template) {
  return !!(template && defaultTemplateId && template.id === defaultTemplateId);
}

/**
 * Set initial template selection based on last selected template
 */
function setInitialTemplateSelection() {
  if (templates.length === 0) return;
  
  // Try to find the last selected template
  const lastSelectedId = localStorage.getItem('lastSelectedTemplateId');
  
  if (lastSelectedId) {
    const lastSelectedIndex = templates.findIndex(t => t.id.toString() === lastSelectedId);
    
    if (lastSelectedIndex !== -1) {
      currentIndex = lastSelectedIndex;
      console.log('[Template Selector] Restoring last selected template:', templates[currentIndex].name);
    } else {
      console.log('[Template Selector] Last selected template not found, using first template');
      currentIndex = 0;
    }
  } else {
    console.log('[Template Selector] No last selected template found, using first template');
    currentIndex = 0;
  }
}

/**
 * Load templates from database
 */
async function loadTemplates() {
  try {
    templates = await window.electronAPI.getTemplates();
    console.log('[Template Selector] Loaded templates:', templates.length);
    
    if (templates.length === 0) {
      carouselTrack.innerHTML = '<div class="no-templates">No templates available.<br>Please create templates first.</div>';
      confirmBtn.disabled = true;
    }
  } catch (error) {
    console.error('[Template Selector] Error loading templates:', error);
    carouselTrack.innerHTML = '<div class="no-templates">Error loading templates.</div>';
    confirmBtn.disabled = true;
  }
}

/**
 * Render the carousel with current templates
 */
function renderCarousel() {
  if (templates.length === 0) return;
  
  carouselTrack.innerHTML = '';
  
  // Show 3 templates: previous, current, next
  const indicesToShow = [];
  
  if (templates.length === 1) {
    indicesToShow.push(0);
  } else if (templates.length === 2) {
    indicesToShow.push((currentIndex + 1) % templates.length, currentIndex);
  } else {
    // Show 3 templates
    const prevIndex = (currentIndex - 1 + templates.length) % templates.length;
    const nextIndex = (currentIndex + 1) % templates.length;
    indicesToShow.push(prevIndex, currentIndex, nextIndex);
  }
  
  indicesToShow.forEach((index, position) => {
    const template = templates[index];
    const isActive = templates.length > 1 ? position === 1 : true;
    const card = createTemplateCard(template, index, isActive);
    carouselTrack.appendChild(card);
  });
  
  // Update navigation buttons
  updateNavigationButtons();

}

/**
 * Create template card element
 */
function createTemplateCard(template, index, isCenter) {
  const card = document.createElement('div');
  card.className = 'template-card';
  
  if (isCenter) {
    card.classList.add('selected');
  } else {
    card.classList.add('side');
  }
  
  const isDefault = isDefaultTemplate(template);

  card.innerHTML = `
    <div class="template-card-header">
      <div class="template-card-name" title="${escapeHtml(template.name)}">${escapeHtml(template.name)}</div>
      <span class="template-card-chatbot">${template.chatbot}</span>
    </div>
    <div class="template-card-preview">${escapeHtml(template.prompt)}
      <div class="card-parameters"></div>
    </div>
    <div class="template-card-footer">
      <button class="default-btn" type="button" data-template-id="${template.id}" title="${isDefault ? 'Unpin default template' : 'Pin as default template'}">${isDefault ? 'Default ✓' : 'Set default'}</button>
    </div>
  `;

  // Render parameters
  const params = extractParameters(template.prompt);
  if (params.length > 0) {
    const paramContainer = card.querySelector('.card-parameters');
    const currentParams = getTemplateParams(template.id);
    
    params.forEach(param => {
       const select = document.createElement('select');
       select.className = 'card-parameter-select';
       select.title = param.name;

       param.options.forEach(opt => {
         const optEl = document.createElement('option');
         optEl.value = opt;
         optEl.textContent = `${param.name}: ${opt}`;
         select.appendChild(optEl);
       });

       const savedValue = currentParams[param.name];
       if (savedValue && param.options.includes(savedValue)) {
         select.value = savedValue;
       } else {
         select.value = param.options[0];
         currentParams[param.name] = param.options[0];
         setTemplateParams(template.id, currentParams);
       }

       // Stop propagation so clicking select doesn't select card (though card is already selected if focused)
       // Actually if side card parameter is clicked, we probably want to select that card?
       // Let's just update state.
       select.addEventListener('click', (e) => e.stopPropagation());
       select.addEventListener('change', (e) => {
         e.stopPropagation();
         const newValue = e.target.value;
         const updatedParams = getTemplateParams(template.id);
         updatedParams[param.name] = newValue;
         setTemplateParams(template.id, updatedParams);
       });
       
       paramContainer.appendChild(select);
    });
  }
  
  // Click to select
  card.addEventListener('click', () => {
    currentIndex = index;
    renderCarousel();
  });

  const btn = card.querySelector('.default-btn');
  if (btn) {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      // If user clicks on side cards, select that card first so toggle applies intuitively
      currentIndex = index;
      await toggleDefault();
      renderCarousel();
    });
  }
  
  return card;
}

/**
 * Update navigation button states
 */
function updateNavigationButtons() {
  if (templates.length <= 1) {
    prevBtn.disabled = true;
    nextBtn.disabled = true;
  } else {
    prevBtn.disabled = false;
    nextBtn.disabled = false;
  }
}

/**
 * Navigate to previous template
 */
function navigatePrev() {
  if (templates.length <= 1) return;
  currentIndex = (currentIndex - 1 + templates.length) % templates.length;
  renderCarousel();
}

/**
 * Navigate to next template
 */
function navigateNext() {
  if (templates.length <= 1) return;
  currentIndex = (currentIndex + 1) % templates.length;
  renderCarousel();
}

/**
 * Confirm selection and send to main process
 */
function confirmSelection() {
  if (templates.length === 0) return;
  
  const selectedTemplate = templates[currentIndex];
  console.log('[Template Selector] Selected template:', selectedTemplate.name);
  
  // Persist selection to localStorage for future modal launches
  localStorage.setItem('lastSelectedTemplateId', selectedTemplate.id.toString());
  
  // Send selection to main process
  window.electronAPI.templateSelected(selectedTemplate, capturedText);
  
  // Close window will be handled by main process
}

async function toggleDefault() {
  if (templates.length === 0) return;
  const selectedTemplate = templates[currentIndex];

  try {
    const nextId = (defaultTemplateId && defaultTemplateId === selectedTemplate.id) ? '' : String(selectedTemplate.id);
    const res = await window.electronAPI.setDefaultTemplateId(nextId);
    if (!res?.success) {
      console.warn('[Template Selector] Failed to set default template:', res?.error);
      return;
    }

    defaultTemplateId = res.id ? Number(res.id) : null;
    // Mirror for sidebar ordering
    localStorage.setItem('defaultTemplateId', res.id || '');
  } catch (err) {
    console.error('[Template Selector] Error toggling default template:', err);
  }
}

/**
 * Cancel selection and close window
 */
function cancelSelection() {
  console.log('[Template Selector] Selection cancelled');
  window.electronAPI.templateSelectionCancelled();
}

/**
 * Setup event listeners
 */
function setupEventListeners() {
  // Navigation buttons
  prevBtn.addEventListener('click', navigatePrev);
  nextBtn.addEventListener('click', navigateNext);
  
  // Action buttons
  confirmBtn.addEventListener('click', confirmSelection);
  cancelBtn.addEventListener('click', cancelSelection);
  closeBtn.addEventListener('click', cancelSelection);
  
  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    switch(e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        navigatePrev();
        break;
      case 'ArrowRight':
        e.preventDefault();
        navigateNext();
        break;
      case 'Enter':
        e.preventDefault();
        confirmSelection();
        break;
      case 'Escape':
        e.preventDefault();
        cancelSelection();
        break;
      case 'd':
      case 'D':
        // Quick pin/unpin default
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          toggleDefault().then(() => renderCarousel());
        }
        break;
    }
  });
}

/**
 * Escape HTML to prevent XSS
 */
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
