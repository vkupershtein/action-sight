
import { extractParameters, replaceInputPlaceholder, replaceParameters } from './modules/utils.js';
import { getTemplateParams, setTemplateParams } from './modules/state.js';
import { setupDebugLogging } from './modules/debug-logging.js';
import { MODEL_OPTIONS } from './config/model-options.js';

// Response Review Window Logic

const templateNameElement = document.getElementById('templateName');
const responseTextArea = document.getElementById('responseText');
const replaceBtn = document.getElementById('replaceBtn');
const continueBtn = document.getElementById('continueBtn');
const cancelBtn = document.getElementById('cancelBtn');
const closeBtn = document.getElementById('closeBtn');
const streamingIndicator = document.getElementById('streamingIndicator');
const parameterContainer = document.getElementById('parameterContainer');
const modelContainer = document.getElementById('modelContainer');

let currentResponseText = '';
let isStreaming = false;
let capturedText = '';
let waitingInterval = null;
let waitingDots = 0;

let templates = [];
let currentTemplate = null;
let currentModel = null;

/**
 * Initialize the response review window
 */
async function init() {
  setupDebugLogging({ label: 'ResponseReview' });

  // Get data from URL parameters
  const urlParams = new URLSearchParams(window.location.search);
  const encodedTemplateName = urlParams.get('template') || 'Unknown Template';
  const responseText = urlParams.get('response') || '';
  const encodedCapturedText = urlParams.get('text') || '';
  
  // Decode parameters
  const templateName = encodedTemplateName !== 'Unknown Template' 
    ? decodeURIComponent(encodedTemplateName) 
    : encodedTemplateName;
  
  currentResponseText = decodeURIComponent(responseText);
  capturedText = decodeURIComponent(encodedCapturedText);
  
  // Set the template name
  templateNameElement.textContent = templateName;
  
  // Set the response text
  responseTextArea.value = currentResponseText;
  
  // Check if we're in streaming mode (empty initial response)
  if (!currentResponseText || currentResponseText.trim() === '') {
    startStreamingMode();
  }
  
  // Focus the textarea
  responseTextArea.focus();
  
  // Setup event listeners
  setupEventListeners();
  
  console.log('Initialized with template:', templateName);

  // Load templates and render parameters
  try {
    await renderModelSelector();
    templates = await window.electronAPI.getTemplates();
    currentTemplate = templates.find(t => t.name === templateName);
    if (currentTemplate) {
      renderParameters(currentTemplate);
    } else {
      console.warn('Template object not found for:', templateName);
    }
  } catch (err) {
    console.error('Failed to load templates:', err);
  }
}

function populateModelOptions(selectEl, options, selectedModel) {
  selectEl.innerHTML = '';

  const knownIds = new Set(options.map((opt) => opt.id));
  const finalOptions = [...options];
  if (selectedModel && !knownIds.has(selectedModel)) {
    finalOptions.unshift({ id: selectedModel, label: `Custom: ${selectedModel}` });
  }

  finalOptions.forEach((option) => {
    const optEl = document.createElement('option');
    optEl.value = option.id;
    optEl.textContent = `Model: ${option.label}`;
    selectEl.appendChild(optEl);
  });
}

async function renderModelSelector() {
  if (!modelContainer) return;

  modelContainer.innerHTML = '';

  const select = document.createElement('select');
  select.className = 'parameter-select';
  select.title = 'Model';

  try {
    const settings = await window.electronAPI.getLlmSettings();
    currentModel = settings?.selectedModel || MODEL_OPTIONS[0]?.id || null;
  } catch (err) {
    console.warn('[ResponseReview] Failed to load selected model:', err?.message || err);
    currentModel = MODEL_OPTIONS[0]?.id || null;
  }

  populateModelOptions(select, MODEL_OPTIONS, currentModel);
  if (currentModel) {
    select.value = currentModel;
  }

  select.addEventListener('change', async (event) => {
    const newModel = event.target.value;
    if (!newModel || newModel === currentModel) return;

    currentModel = newModel;

    try {
      await window.electronAPI.setSelectedModel(newModel);
      await rerunPromptWithCurrentTemplate(newModel);
    } catch (err) {
      console.error('[ResponseReview] Failed to change model:', err);
    }
  });

  modelContainer.appendChild(select);
}

function buildPromptText(template, inputText) {
  const withInput = replaceInputPlaceholder(template?.prompt || '', inputText || '');
  const templateParams = getTemplateParams(template?.id);
  return replaceParameters(withInput, templateParams);
}

async function rerunPromptWithCurrentTemplate(modelId) {
  if (!currentTemplate) {
    console.warn('[ResponseReview] Cannot rerun prompt: template not loaded.');
    return;
  }

  const promptText = buildPromptText(currentTemplate, capturedText);
  if (!promptText || promptText.trim().length === 0) {
    console.warn('[ResponseReview] Cannot rerun prompt: prompt is empty.');
    return;
  }

  currentResponseText = '';
  responseTextArea.value = '';
  startStreamingMode();

  const settings = await window.electronAPI.getLlmSettings();
  const effectiveModel = modelId || currentModel || settings?.selectedModel;
  if (!effectiveModel) {
    console.warn('[ResponseReview] Cannot rerun prompt: model is not selected.');
    return;
  }

  await window.electronAPI.requestLlmResponse({
    templateId: currentTemplate.id,
    templateName: currentTemplate.name,
    promptText,
    inputText: capturedText,
    model: effectiveModel,
    temperature: settings?.temperature,
    maxTokens: settings?.maxTokens
  });
}

function renderParameters(template) {
  if (!parameterContainer) return;
  
  parameterContainer.innerHTML = '';
  const params = extractParameters(template.prompt);
  if (params.length === 0) return;

  const currentParams = getTemplateParams(template.id);
  
  params.forEach(param => {
    const select = document.createElement('select');
    select.className = 'parameter-select';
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
    }

    // Handle change - rerun request in-place in this review window
    select.addEventListener('change', async (e) => {
      const newValue = e.target.value;
      
      console.log(`Parameter ${param.name} changed to ${newValue} - Rerunning request`);
      
      // Update state persistence
      const updatedParams = getTemplateParams(template.id);
      updatedParams[param.name] = newValue;
      setTemplateParams(template.id, updatedParams);
      
      try {
        await rerunPromptWithCurrentTemplate(currentModel);
      } catch (err) {
        console.error('[ResponseReview] Failed to rerun after parameter change:', err);
      }
    });

    parameterContainer.appendChild(select);
  });
}

/**
 * Start streaming mode
 */
function startStreamingMode() {
  isStreaming = true;
  
  // Show streaming indicator
  if (streamingIndicator) {
    streamingIndicator.style.display = 'block';
    startStreamingAnimation();
  }
  
  // Keep cancel/close available so long-running requests can always be aborted by user.
  replaceBtn.disabled = true;
  continueBtn.disabled = true;
  cancelBtn.disabled = false;
  closeBtn.disabled = false;
  cancelBtn.textContent = 'Stop Streaming';

  startWaitingPlaceholder();
  
  console.log('Started streaming mode');
}

/**
 * Stop streaming mode
 */
function stopStreamingMode() {
  isStreaming = false;
  
  // Hide streaming indicator
  if (streamingIndicator) {
    streamingIndicator.style.display = 'none';
    stopStreamingAnimation();
  }
  
  // Enable buttons
  replaceBtn.disabled = false;
  continueBtn.disabled = false;
  cancelBtn.disabled = false;
  closeBtn.disabled = false;
  cancelBtn.textContent = 'Cancel';

  stopWaitingPlaceholder();
  
  console.log('Stopped streaming mode');
}

/**
 * Start streaming animation
 */
function startStreamingAnimation() {
  if (!streamingIndicator) return;
  
  let dots = 0;
  const interval = setInterval(() => {
    if (!isStreaming) {
      clearInterval(interval);
      return;
    }
    
    dots = (dots + 1) % 4;
    streamingIndicator.textContent = 'Streaming response' + '.'.repeat(dots);
  }, 500);
}

/**
 * Stop streaming animation
 */
function stopStreamingAnimation() {
  if (streamingIndicator) {
    streamingIndicator.textContent = '';
  }
}

function startWaitingPlaceholder() {
  if (!responseTextArea) return;
  if (waitingInterval) return;
  if (currentResponseText && currentResponseText.trim().length > 0) return;

  const baseText = 'Waiting for model';
  responseTextArea.value = baseText;

  waitingInterval = setInterval(() => {
    if (!isStreaming) {
      stopWaitingPlaceholder();
      return;
    }

    if (currentResponseText && currentResponseText.trim().length > 0) {
      stopWaitingPlaceholder();
      return;
    }

    waitingDots = (waitingDots + 1) % 4;
    responseTextArea.value = baseText + '.'.repeat(waitingDots);
  }, 400);
}

function stopWaitingPlaceholder() {
  if (waitingInterval) {
    clearInterval(waitingInterval);
    waitingInterval = null;
  }

  waitingDots = 0;
  if (responseTextArea && (!currentResponseText || currentResponseText.trim().length === 0)) {
    responseTextArea.value = currentResponseText;
  }
}

/**
 * Update response text with streaming content
 * @param {string} newText - New text content
 */
function updateResponseText(newText) {
  if (typeof newText !== 'string' || newText === currentResponseText) {
    return;
  }
  
  if (!isStreaming) {
    startStreamingMode();
  }

  stopWaitingPlaceholder();
  
  currentResponseText = newText;
  responseTextArea.value = currentResponseText;
  
  // Auto-scroll to bottom if user hasn't scrolled up
  const isAtBottom = responseTextArea.scrollHeight - responseTextArea.scrollTop <= responseTextArea.clientHeight + 10;
  if (isAtBottom) {
    responseTextArea.scrollTop = responseTextArea.scrollHeight;
  }
  
  console.log('Updated response text, length:', newText.length);
}

/**
 * Setup event listeners
 */
function setupEventListeners() {
  // Replace text button
  replaceBtn.addEventListener('click', handleReplaceText);
  
  // Open history button
  continueBtn.addEventListener('click', handleContinueInChatbot);
  
  // Cancel button cancels active streaming but keeps the review window open.
  cancelBtn.addEventListener('click', handleCancelStreaming);
  // Close button always closes review window.
  closeBtn.addEventListener('click', handleCloseReview);
  
  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleCancelStreaming();
    } else if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      handleReplaceText();
    }
  });
  
  // Listen for streaming updates from main process
  if (window.electronAPI && window.electronAPI.onResponseUpdate) {
    window.electronAPI.onResponseUpdate((newText) => {
      updateResponseText(newText);
    });
  }
  
  // Listen for response completion
  if (window.electronAPI && window.electronAPI.onResponseComplete) {
    window.electronAPI.onResponseComplete(() => {
      stopStreamingMode();
    });
  }
}

/**
 * Handle replace text action
 */
function handleReplaceText() {
  const editedText = responseTextArea.value;
  console.log('Replace text action');
  
  // Send to main process
  window.electronAPI.replaceTextAndClose(editedText);
}

/**
 * Handle open history action
 */
function handleContinueInChatbot() {
  console.log('Open history action');
  
  // Send to main process
  window.electronAPI.openMainWindow();
}

/**
 * Handle cancel streaming action (without closing the window)
 */
async function handleCancelStreaming() {
  if (!isStreaming) {
    handleCloseReview();
    return;
  }

  console.log('Cancel streaming action');

  try {
    await window.electronAPI.cancelResponseStreaming();
  } catch (error) {
    console.warn('[ResponseReview] Failed to cancel streaming:', error?.message || error);
  }

  stopStreamingMode();
}

/**
 * Handle close review action
 */
function handleCloseReview() {
  console.log('Close review action');
  window.electronAPI.closeResponseReview();
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
