/**
 * Guided UI Tour Runner module for PromptCatcher.
 * Manages step-by-step interactive interface tour with spotlight highlights and popover cards.
 */

/**
 * Return authentic SVG icon HTML for each tour step.
 * @param {string} iconKey
 * @returns {string}
 */
function getTourStepIconSvg(iconKey) {
  switch (iconKey) {
    case 'rocket':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M12 2.5C12 2.5 15.5 4 17 8.5C17.5 10 17 12 17 12L19 14C19.5 14.5 19.5 15.5 19 16L18 17L14.5 13.5L12 16L12.5 18L11 19.5L8.5 17L5.5 18.5L7 15.5L4.5 13L6 11.5L8 12L10.5 9.5L7 6L8 5C8.5 4.5 9.5 4.5 10 5L12 7C12 7 14 6.5 15.5 7C20 8.5 21.5 12 21.5 12" stroke="#2D3247" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="14.5" cy="9.5" r="1.5" fill="#FF822E"/><path d="M4.5 19.5C5.5 17 7 17 7 17C7 17 7 18.5 4.5 19.5Z" fill="#FF822E"/></svg>`;
    case 'new-action':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 8V5C4 4.44772 4.44772 4 5 4H8" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M16 4H19C19.5523 4 20 4.44772 20 5V8" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M20 16V19C20 19.5523 19.5523 20 19 20H16" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M8 20H5C4.44772 20 4 19.5523 4 19V16" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M12 8V16M8 12H16" stroke="#FF822E" stroke-width="2.5" stroke-linecap="round"/></svg>`;
    case 'reasoning':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M12 5C10 5 9 6 9 8C7.5 8 6 9.5 6 11.5C6 13 7 14 8 14.5C8 16.5 9.5 18 11.5 18C12 18 12 19 12 19" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M12 5C14 5 15 6 15 8C16.5 8 18 9.5 18 11.5C18 13 17 14 16 14.5C16 16.5 14.5 18 12.5 18C12 18 12 19 12 19" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M12 7V17M12 10H16M12 14H16M8 11H12" stroke="#FF822E" stroke-width="2" stroke-linecap="round"/></svg>`;
    case 'status':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M6 16C4.34315 16 3 14.6569 3 13C3 11.4589 4.16487 10.1895 5.67069 10.021C6.15579 6.58784 9.10399 4 12.6667 4C16.3486 4 19.3333 6.98477 19.3333 10.6667C19.3333 10.9785 19.3119 11.2853 19.2704 11.5855C20.8524 12.1818 22 13.7226 22 15.5C22 17.9853 19.9853 20 17.5 20H15" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/><path d="M10 19L10 13M10 13L7.5 15.5M10 13L12.5 15.5" stroke="#FF822E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'details':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M3 6L5 8L3 10M3 11L5 13L3 15M3 16L5 18L3 20" stroke="#FF822E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 8H21M8 13H21M8 18H21" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/></svg>`;
    case 'chat':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M3 6C3 4.89543 3.89543 4 5 4H17C18.1046 4 19 4.89543 19 6V14C19 15.1046 18.1046 16 17 16H8L4 20V16H5C3.89543 16 3 15.1046 3 14V6Z" stroke="#FF822E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 8H15M7 11H13" stroke="#FF822E" stroke-width="2" stroke-linecap="round"/><path d="M19 8H20C20.5523 8 21 8.44772 21 9V17L18 15" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/></svg>`;
    case 'composer':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 5C4 3.89543 4.89543 3 6 3H18C19.1046 3 20 3.89543 20 5V15C20 16.1046 19.1046 17 18 17H7L3 21V5C3 4.44772 3.44772 4 4 4" stroke="#2D3247" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 9H16M8 13H13" stroke="#FF822E" stroke-width="2.5" stroke-linecap="round"/></svg>`;
    case 'settings':
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" stroke="#FF822E" stroke-width="2"/><path d="M12 2V4M12 20V22M4 12H2M22 12H20M5.636 5.636L7.05 7.05M16.95 16.95L18.364 18.364M5.636 18.364L7.05 16.95M16.95 7.05L18.364 5.636" stroke="#2D3247" stroke-width="2" stroke-linecap="round"/></svg>`;
    default:
      return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="#FF822E" stroke-width="2"/></svg>`;
  }
}

export class UITourRunner {
  /**
   * Initialize guided UI tour runner instance.
   * @param {Document} documentRef
   */
  constructor(documentRef = document) {
    this.doc = documentRef;
    this.tourSteps = [];
    this.currentStep = 0;
    this.overlayEl = null;
    this.boxEl = null;
    this.tooltipEl = null;
    this.onCompleteCallback = null;
    this.resizeHandler = null;
  }

  /**
   * Load tour steps from JSON configuration file with fallback.
   * @returns {Promise<Array<object>>}
   */
  async loadSteps() {
    if (this.tourSteps.length > 0) {
      return this.tourSteps;
    }

    try {
      const response = await fetch('./config/tour-steps.json');
      if (response.ok) {
        this.tourSteps = await response.json();
      }
    } catch {
      this.tourSteps = [
        {
          id: 'sidebar-actions',
          targetSelector: '#sidebarScrollArea',
          title: 'Actions',
          icon: 'rocket',
          description: 'Choose an action from the sidebar to run it.\n\nUse New Action to create your own, or browse Library for ready-made actions.\n\nChats from your actions appear below, so you can reopen and continue them.',
          placement: 'right',
          padding: 8,
          preHook: 'switch-tab-tools'
        },
        {
          id: 'create-or-add-actions',
          targetSelector: '.sidebar-top-tabs',
          title: 'Create or Add Actions',
          icon: 'new-action',
          description: 'Use New Action to create a custom action.\n\nOpen Library to add ready-made actions with preconfigured prompts.',
          placement: 'right',
          padding: 6
        },
        {
          id: 'menubar-model',
          targetSelector: '#modelPill',
          title: 'Provider & Model',
          icon: 'reasoning',
          description: 'Choose the AI provider and model to use.\n\nSelect from available free, advanced, or custom OpenRouter models.',
          placement: 'bottom',
          padding: 6
        },
        {
          id: 'menubar-status',
          targetSelector: '#hotkeyChip, #licenseStatusPill, #syncStatusPill, #connectStatusPill',
          title: 'Status & Shortcut',
          icon: 'status',
          description: 'Check your OpenRouter connection and Google Drive sync status.\n\nYour global shortcut is shown here for quick access from anywhere.',
          placement: 'bottom',
          padding: 6
        },
        {
          id: 'template-context',
          targetSelector: '#promptPreviewCard',
          title: 'Action Details',
          icon: 'details',
          description: 'View the active action’s prompt, parameters, and enabled tools.\n\nUse this panel to review or adjust its setup.',
          placement: 'bottom',
          padding: 8
        },
        {
          id: 'chat-workspace',
          targetSelector: '#chatContainer',
          title: 'Chat & Review',
          icon: 'chat',
          description: 'View AI responses, continue the conversation, and review generated content here.\n\nEdit or copy the result when you’re ready to use it.',
          placement: 'top',
          padding: 12
        },
        {
          id: 'composer-inputs',
          targetSelector: '#composerCard',
          title: 'Message Composer',
          icon: 'composer',
          description: 'Type a follow-up message, attach files or screenshots, or use voice input.\n\nUse the controls below for Web Access and reasoning.',
          placement: 'top',
          padding: 10
        },
        {
          id: 'settings-bottom',
          targetSelector: '#settingsBtn',
          title: 'Settings & Setup',
          icon: 'settings',
          description: 'Manage shortcuts, API keys, appearance, and cloud sync.\n\nReopen this guide anytime from Settings.',
          placement: 'right',
          padding: 6
        }
      ];
    }

    return this.tourSteps;
  }

  /**
   * Launch guided UI tour.
   * @param {{onComplete?: function}} options
   * @returns {Promise<void>}
   */
  async start(options = {}) {
    this.onCompleteCallback = options.onComplete || null;
    await this.loadSteps();

    if (!this.tourSteps || this.tourSteps.length === 0) {
      this.stop();
      return;
    }

    this._createTourDOM();
    this.resizeHandler = () => this.renderStep(this.currentStep);
    window.addEventListener('resize', this.resizeHandler);

    this.renderStep(0);
  }

  /**
   * Render tour step at given index.
   * @param {number} index
   * @returns {void}
   */
  renderStep(index) {
    if (index < 0 || index >= this.tourSteps.length) {
      this.stop();
      return;
    }

    this.currentStep = index;
    const step = this.tourSteps[index];

    if (step.preHook) {
      this.executePreHook(step.preHook);
    }

    const win = this._getWindow();
    const w = win.innerWidth;
    const h = win.innerHeight;

    const target = this._resolveTargetElement(step.targetSelector);
    if (target && target.scrollIntoView) {
      try {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch {
        // Fallback if scrollIntoView options are unsupported
      }
    }

    const rect = target ? target.getBoundingClientRect() : { top: 100, left: 100, width: 200, height: 100, bottom: 200, right: 300 };
    const padding = step.padding ?? 6;

    const boxTop = Math.max(0, rect.top - padding);
    const boxLeft = Math.max(0, rect.left - padding);
    const boxWidth = Math.min(w - boxLeft, rect.width + padding * 2);
    const boxHeight = Math.min(h - boxTop, rect.height + padding * 2);
    const boxRight = boxLeft + boxWidth;
    const boxBottom = boxTop + boxHeight;

    if (this.overlayEl) {
      this.overlayEl.style.clipPath = `polygon(0px 0px, 0px ${h}px, ${boxLeft}px ${h}px, ${boxLeft}px ${boxTop}px, ${boxRight}px ${boxTop}px, ${boxRight}px ${boxBottom}px, ${boxLeft}px ${boxBottom}px, ${boxLeft}px ${h}px, ${w}px ${h}px, ${w}px 0px)`;
    }

    this.boxEl.style.top = `${boxTop}px`;
    this.boxEl.style.left = `${boxLeft}px`;
    this.boxEl.style.width = `${boxWidth}px`;
    this.boxEl.style.height = `${boxHeight}px`;

    const isLast = index === this.tourSteps.length - 1;
    const iconSvg = getTourStepIconSvg(step.icon || '');
    const paragraphs = (step.description || '')
      .split('\n\n')
      .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
      .join('');

    this.tooltipEl.innerHTML = `
      <div class="tour-card-header">
        <div class="tour-card-title-group">
          <span class="tour-card-icon" aria-hidden="true">${iconSvg}</span>
          <h4 class="tour-card-title">${step.title}</h4>
        </div>
        <button type="button" class="tour-card-close" id="tourCloseBtn" aria-label="Close tour">
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M1 1L9 9M9 1L1 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="tour-card-body-wrap">
        <div class="tour-card-orange-bar" aria-hidden="true"></div>
        <div class="tour-card-content">${paragraphs}</div>
      </div>
      <div class="tour-card-footer">
        <span class="tour-step-counter">${index + 1} of ${this.tourSteps.length}</span>
        <div class="tour-nav-btns">
          ${index > 0 ? '<button type="button" id="tourPrevBtn" class="tour-btn tour-btn-prev">‹ Back</button>' : ''}
          <button type="button" id="tourNextBtn" class="tour-btn tour-btn-next">${isLast ? 'Done' : 'Next ›'}</button>
        </div>
      </div>
    `;

    const pos = this.computeTooltipPosition(rect, step.placement || 'auto');
    this.tooltipEl.style.top = `${pos.top}px`;
    this.tooltipEl.style.left = `${pos.left}px`;

    this._bindStepControls();
  }

  /**
   * Execute pre-step hook action.
   * @param {string} hookName
   * @returns {void}
   */
  executePreHook(hookName) {
    if (hookName === 'switch-tab-history') {
      const historyBtn = this.doc.getElementById('railHistoryBtn');
      if (historyBtn && typeof historyBtn.click === 'function') {
        historyBtn.click();
      }
    } else if (hookName === 'switch-tab-tools') {
      const toolsBtn = this.doc.getElementById('railToolsBtn');
      if (toolsBtn && typeof toolsBtn.click === 'function') {
        toolsBtn.click();
      }
    }
  }

  /**
   * Compute popover tooltip top and left position relative to viewport.
   * @param {DOMRect} rect
   * @param {string} preference
   * @returns {{top: number, left: number}}
   */
  computeTooltipPosition(rect, preference = 'auto') {
    const win = this._getWindow();
    const cardWidth = 360;
    const cardHeight = 220;
    const gap = 14;

    let top = 0;
    let left = 0;
    let placement = preference;

    if (placement === 'auto') {
      if (rect.bottom + cardHeight + gap < win.innerHeight) {
        placement = 'bottom';
      } else if (rect.top - cardHeight - gap > 0) {
        placement = 'top';
      } else if (rect.right + cardWidth + gap < win.innerWidth) {
        placement = 'right';
      } else {
        placement = 'left';
      }
    }

    switch (placement) {
      case 'bottom':
        top = rect.bottom + gap;
        left = rect.left;
        break;
      case 'top':
        top = rect.top - cardHeight - gap;
        left = rect.left;
        break;
      case 'right':
        top = rect.top;
        left = rect.right + gap;
        break;
      case 'left':
        top = rect.top;
        left = rect.left - cardWidth - gap;
        break;
      default:
        top = rect.bottom + gap;
        left = rect.left;
        break;
    }

    if (top + cardHeight > win.innerHeight - 16) {
      top = win.innerHeight - cardHeight - 16;
    }
    if (top < 16) {
      top = 16;
    }
    if (left + cardWidth > win.innerWidth - 16) {
      left = win.innerWidth - cardWidth - 16;
    }
    if (left < 16) {
      left = 16;
    }

    return { top, left };
  }

  /**
   * Internal helper to resolve window instance.
   * @returns {{innerWidth: number, innerHeight: number, addEventListener: function, removeEventListener: function}}
   * @private
   */
  _getWindow() {
    if (this.doc && this.doc.defaultView) {
      return this.doc.defaultView;
    }
    if (typeof window !== 'undefined') {
      return window;
    }
    return { innerWidth: 1280, innerHeight: 800, addEventListener: () => {}, removeEventListener: () => {} };
  }

  /**
   * Terminate tour and cleanup DOM elements.
   * @returns {void}
   */
  stop() {
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
      this.resizeHandler = null;
    }

    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    if (this.boxEl) {
      this.boxEl.remove();
      this.boxEl = null;
    }
    if (this.tooltipEl) {
      this.tooltipEl.remove();
      this.tooltipEl = null;
    }

    const callback = this.onCompleteCallback;
    this.onCompleteCallback = null;

    if (typeof callback === 'function') {
      callback();
    }
  }

  /**
   * Internal helper to create tour DOM elements.
   * @private
   */
  _createTourDOM() {
    if (this.overlayEl) {
      return;
    }

    this.overlayEl = this.doc.createElement('div');
    this.overlayEl.className = 'tour-spotlight-overlay';

    this.boxEl = this.doc.createElement('div');
    this.boxEl.className = 'tour-spotlight-box';

    this.tooltipEl = this.doc.createElement('div');
    this.tooltipEl.className = 'tour-tooltip-card';

    this.doc.body.appendChild(this.overlayEl);
    this.doc.body.appendChild(this.boxEl);
    this.doc.body.appendChild(this.tooltipEl);

    this.overlayEl.onclick = () => this.stop();
  }

  /**
   * Internal helper to resolve target element by selector query.
   * @param {string} selector
   * @returns {Element|null}
   * @private
   */
  _resolveTargetElement(selector) {
    if (!selector) {
      return null;
    }
    const selectors = selector.split(',').map((s) => s.trim());
    for (const sel of selectors) {
      const el = this.doc.querySelector(sel);
      if (el && el.offsetParent !== null) {
        return el;
      }
    }
    return this.doc.querySelector(selectors[0]) || null;
  }

  /**
   * Internal helper to bind button click events for current step.
   * @private
   */
  _bindStepControls() {
    const prevBtn = this.doc.getElementById('tourPrevBtn');
    const nextBtn = this.doc.getElementById('tourNextBtn');
    const closeBtn = this.doc.getElementById('tourCloseBtn');

    if (prevBtn) {
      prevBtn.onclick = () => this.renderStep(this.currentStep - 1);
    }
    if (nextBtn) {
      nextBtn.onclick = () => {
        if (this.currentStep === this.tourSteps.length - 1) {
          this.stop();
        } else {
          this.renderStep(this.currentStep + 1);
        }
      };
    }
    if (closeBtn) {
      closeBtn.onclick = () => this.stop();
    }
  }
}
