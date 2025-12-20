// Loading Indicator Window Logic

const templateNameElement = document.getElementById('templateName');
const closeBtn = document.getElementById('closeBtn');

/**
 * Initialize the loading indicator
 */
function init() {
  // Get template name from URL parameters
  const urlParams = new URLSearchParams(window.location.search);
  const encodedTemplateName = urlParams.get('template') || 'Unknown Template';
  
  // Decode the template name (it's URL encoded)
  const templateName = encodedTemplateName !== 'Unknown Template' 
    ? decodeURIComponent(encodedTemplateName) 
    : encodedTemplateName;
  
  templateNameElement.textContent = templateName;
  
  console.log('[Loading] Processing template:', templateName);
  
  // Setup close button event handler
  setupCloseButton();
}

/**
 * Setup close button event handler
 */
function setupCloseButton() {
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      console.log('[Loading] Close button clicked, stopping workflow');
      
      // Send IPC message to stop the workflow
      // The workflow manager will handle closing this window
      if (window.electronAPI && window.electronAPI.loadingIndicatorCancelled) {
        window.electronAPI.loadingIndicatorCancelled();
      }
    });
  }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
