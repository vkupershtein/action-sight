// Response monitoring for auto-replace functionality

import { getResponseMonitorScript } from './scripts.js';
import { showNotification, hideNotification } from '../notifications.js';
import { getIsMonitoringActive } from '../state.js';
import { getChatbotConfigInfo } from './config.js';

/**
 * Monitor chatbot response for auto-replace with intelligent polling
 * @param {HTMLElement} webview - The webview element
 * @param {Object} template - The selected template
 */
export async function monitorChatbotResponse(webview, template) {
  const chatbot = template.chatbot;
  console.log('='.repeat(60));
  console.log('[Monitor] Starting response monitoring');
  console.log('[Monitor] Chatbot:', chatbot);
  console.log('[Monitor] Template:', template.name);
  const configInfo = getChatbotConfigInfo();
  if (configInfo) {
    console.log('[Monitor] Config source:', configInfo.source || 'unknown');
  }
  console.log('='.repeat(60));
  
  // Configuration
  const pollInterval = 500; // Check every 0.5 second
  const maxDuration = 60000; // Maximum 60 seconds
  const requiredUnchangedPolls = 2; // Need 2 consecutive unchanged polls
  
  // State
  let previousLength = 0;
  let unchangedCount = 0;
  let pollCount = 0;
  const startTime = Date.now();
  
  // Show notification
  showNotification('Waiting for chatbot response...', 'info');
  const script = getResponseMonitorScript(chatbot); 
  
  const pollResponse = async () => {
    const isMonitoringActive = getIsMonitoringActive();
    if (!isMonitoringActive) {
      console.log('[Monitoring] is not active. Stop');
      showNotification('Monitoring stopped by user', 'info');
      return;
    }
    pollCount++;
    const elapsed = Date.now() - startTime;
    
    console.log(`[Monitor] Poll #${pollCount} (${(elapsed / 1000).toFixed(1)}s elapsed)`);
    
    // Check timeout
    if (elapsed > maxDuration) {
      console.log('[Monitor] ❌ Timeout reached after', maxDuration / 1000, 'seconds');
      showNotification('Response monitoring timed out. Please check the chatbot manually.', 'error');
      return;
    }
    
    try {
      // Get response monitoring script for this chatbot
      const result = await webview.executeJavaScript(script);
      
      console.log('[Monitor] Poll result:', {
        success: result.success,
        textLength: result.length,
        hasError: !!result.error
      });
      
      if (!result.success) {
        console.log('[Monitor] ⚠️ No response yet:', result.error);
        // Continue polling
        setTimeout(pollResponse, pollInterval);
        return;
      }
      
      const currentLength = result.length;
      console.log('[Monitor] Response length: previous =', previousLength, ', current =', currentLength);
      
      // Check if response is empty
      if (currentLength === 0) {
        console.log('[Monitor] Response is empty, continuing...');
        previousLength = currentLength;
        unchangedCount = 0;
        setTimeout(pollResponse, pollInterval);
        return;
      }
      
      // Check if length changed
      if (currentLength === previousLength) {
        unchangedCount++;
        console.log('[Monitor] ⏸️ Length unchanged, count:', unchangedCount, '/', requiredUnchangedPolls);
        
        // Check if we have enough unchanged polls
        if (unchangedCount >= requiredUnchangedPolls && pollCount >= 8) {
          console.log('[Monitor] ✅ Response completed! Final length:', currentLength);
          console.log('[Monitor] Response preview:', result.text.substring(0, 200) + '...');
          console.log('='.repeat(60));
          
          // Send response to workflow manager via IPC
          try {
            await window.electronAPI.responseReady(result.text);
            console.log('[Monitor] ✅ Response sent to workflow manager');
            hideNotification();
          } catch (error) {
            console.error('[Monitor] ❌ Error sending response to workflow manager:', error);
            showNotification('Error processing response', 'error');
          }
          
          return;
        }
        
        // Continue polling
        setTimeout(pollResponse, pollInterval);
      } else {
        // Length changed, reset counter
        console.log('[Monitor] 📝 Response growing:', previousLength, '→', currentLength, '(+' + (currentLength - previousLength) + ')');
        
        // Send streaming update to response review window
        try {
          if (window.electronAPI && window.electronAPI.responseUpdate) {
            await window.electronAPI.responseUpdate(result.text);
            console.log('[Monitor] 📡 Streaming update sent');
          }
        } catch (streamingError) {
          console.warn('[Monitor] Warning: Could not send streaming update:', streamingError.message);
        }
        
        previousLength = currentLength;
        unchangedCount = 0;
        
        // Continue polling
        setTimeout(pollResponse, pollInterval);
      }
      
    } catch (error) {
      console.error('[Monitor] ❌ Error during polling:', error);
      console.error('[Monitor] Error details:', error.message, error.stack);
      
      // Don't give up on first error, continue polling
      if (elapsed < maxDuration / 2) {
        console.log('[Monitor] Continuing despite error...');
        setTimeout(pollResponse, pollInterval);
      } else {
        showNotification('Error monitoring response: ' + error.message, 'error');
      }
    }
  };
  
  // Start polling after initial delay
  console.log('[Monitor] Starting polling in 250 milliseconds...');
  setTimeout(pollResponse, 250);
}
