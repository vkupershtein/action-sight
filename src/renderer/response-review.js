// Response Review Window Logic

const templateNameElement = document.getElementById('templateName');
const responseTextArea = document.getElementById('responseText');
const replaceBtn = document.getElementById('replaceBtn');
const continueBtn = document.getElementById('continueBtn');
const cancelBtn = document.getElementById('cancelBtn');
const closeBtn = document.getElementById('closeBtn');
const streamingIndicator = document.getElementById('streamingIndicator');

let currentResponseText = '';
let isStreaming = false;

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
  
  // Check if we're in streaming mode (empty initial response)
  if (!currentResponseText || currentResponseText.trim() === '') {
    startStreamingMode();
  }
  
  // Focus the textarea
  responseTextArea.focus();
  
  // Setup event listeners
  setupEventListeners();
  
  console.log('[Response Review] Initialized with template:', templateName);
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
  
  // Disable buttons during streaming
  replaceBtn.disabled = true;
  continueBtn.disabled = true;
  cancelBtn.disabled = true;
  closeBtn.disabled = true;
  
  console.log('[Response Review] Started streaming mode');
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
  
  console.log('[Response Review] Stopped streaming mode');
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

/**
 * Update response text with streaming content
 * @param {string} newText - New text content
 */
function updateResponseText(newText) {
  if (!newText || newText === currentResponseText) {
    return;
  }
  
  currentResponseText = newText;
  responseTextArea.value = currentResponseText;
  
  // Auto-scroll to bottom if user hasn't scrolled up
  const isAtBottom = responseTextArea.scrollHeight - responseTextArea.scrollTop <= responseTextArea.clientHeight + 10;
  if (isAtBottom) {
    responseTextArea.scrollTop = responseTextArea.scrollHeight;
  }
  
  console.log('[Response Review] Updated response text, length:', newText.length);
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
  closeBtn.addEventListener('click', handleCancel);
  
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
