import { render } from 'preact';
import { SnipOverlayApp } from './components/SnipOverlayApp';

/**
 * Mount the Preact screenshot snipping overlay window.
 * @returns {void}
 */
function bootstrapSnipOverlay(): void {
  const container = document.getElementById('app');
  if (!container) {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  const overlayToken = decodeURIComponent(params.get('token') || '');
  render(<SnipOverlayApp overlayToken={overlayToken} />, container);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapSnipOverlay);
} else {
  bootstrapSnipOverlay();
}
