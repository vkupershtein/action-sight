// Response Review Window Logic

const templateNameElement = document.getElementById('templateName');
const responseTextArea = document.getElementById('responseText');
const replaceBtn = document.getElementById('replaceBtn');
const continueBtn = document.getElementById('continueBtn');
const cancelBtn = document.getElementById('cancelBtn');

let currentResponseText = '';

/**
 * Initialize the response review window
 */
function init() {
  // Get data from URL parameters
  const urlParams = new URLSearchParams(window.location.search);
  const encodedTemplateName = urlParams.get('template') || 'Unknown Template';
  const responseText = urlParams.get('response') || '';
  
  // Decode the template name (it's URL encoded)
  const templateName = encodedTemplateName !== 'Unknown Template' 
    ? decodeURIComponent(encodedTemplateName) 
    : encodedTemplateName;
  
  // Decode the response text (it's URL encoded)
  currentResponseText = decodeURIComponent(responseText);
  
  // Set the template name
  templateNameElement.textContent = templateName;
  
  // Set the response text
  responseTextArea.value = currentResponseText;
  
  // Focus the textarea
  responseTextArea.focus();
  
  // Setup event listeners
  setupEventListeners();
  
  console.log('[Response Review] Initialized with template:', templateName);
}

/**
 * Setup event listeners
 */
function setupEventListeners() {
  // Replace text button
  replaceBtn.addEventListener('click', handleReplaceText);
  
  // Continue in chatbot button
  continueBtn.addEventListener('click', handleContinueInChatbot);
  
  // Cancel button
  cancelBtn.addEventListener('click', handleCancel);
  
  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleCancel();
    } else if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      handleReplaceText();
    }
  });
}

/**
 * Handle replace text action
 */
function handleReplaceText() {
  const editedText = responseTextArea.value;
  console.log('[Response Review] Replace text action');
  
  // Send to main process
  window.electronAPI.replaceTextAndClose(editedText);
}

/**
 * Handle continue in chatbot action
 */
function handleContinueInChatbot() {
  console.log('[Response Review] Continue in chatbot action');
  
  // Send to main process
  window.electronAPI.openMainWindow();
}

/**
 * Handle cancel action
 */
function handleCancel() {
  console.log('[Response Review] Cancel action');
  
  // Send to main process
  window.electronAPI.closeResponseReview();
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
