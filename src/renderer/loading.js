// Loading Indicator Window Logic

const templateNameElement = document.getElementById('templateName');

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
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
