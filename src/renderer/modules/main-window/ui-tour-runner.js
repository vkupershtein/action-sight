/**
 * Guided UI Tour Runner module for PromptCatcher.
 * Manages step-by-step interactive interface tour with spotlight highlights and popover cards.
 */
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
    } catch (err) {
      this.tourSteps = [
        {
          id: 'sidebar-actions',
          targetSelector: '#toolsTabPanel',
          title: '⚡ Actions Rail',
          description: 'Browse and run your prompt templates or the special built-in Chat action.',
          placement: 'right',
          padding: 8,
          preHook: 'switch-tab-tools'
        },
        {
          id: 'sidebar-history',
          targetSelector: '#railHistoryBtn',
          title: '💬 History & Search',
          description: 'Access conversation history and full-text search across past chats.',
          placement: 'right',
          padding: 8,
          preHook: 'switch-tab-history'
        },
        {
          id: 'menubar-model',
          targetSelector: '#modelPill',
          title: '🧠 Model Selector',
          description: 'Select your active LLM provider and model for prompt execution.',
          placement: 'bottom',
          padding: 6,
          preHook: 'switch-tab-tools'
        },
        {
          id: 'menubar-status',
          targetSelector: '#syncStatusPill, #connectStatusPill, #hotkeyChip',
          title: '☁️ Status & Global Shortcuts',
          description: 'Monitor API connection status, cloud sync status, and global hotkeys.',
          placement: 'bottom',
          padding: 6
        },
        {
          id: 'template-context',
          targetSelector: '#templateContextPanel',
          title: '📄 Action Context Panel',
          description: 'Inspect active action details, prompts, and parameter configuration.',
          placement: 'bottom',
          padding: 8
        },
        {
          id: 'chat-workspace',
          targetSelector: '#chatContainer',
          title: '💬 Main Chat Workspace',
          description: 'Review streaming AI responses, edit text inline, and send follow-ups.',
          placement: 'bottom',
          padding: 12
        },
        {
          id: 'composer-inputs',
          targetSelector: '.panel-composer',
          title: '🎙️ Composer Controls',
          description: 'Type follow-ups, attach files/screenshots, toggle Web Access, or record voice.',
          placement: 'top',
          padding: 10
        },
        {
          id: 'settings-bottom',
          targetSelector: '#settingsBtn',
          title: '⚙️ Settings & Options',
          description: 'Configure hotkeys, API keys, sync settings, and preferences.',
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
      } catch (e) {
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
    this.tooltipEl.innerHTML = `
      <div class="tour-tooltip-title">${step.title}</div>
      <div class="tour-tooltip-body">${step.description}</div>
      <div class="tour-tooltip-footer">
        <span class="tour-step-counter">Step ${index + 1} of ${this.tourSteps.length}</span>
        <div class="tour-nav-btns">
          ${index > 0 ? '<button type="button" id="tourPrevBtn" class="tour-btn tour-btn-secondary">Back</button>' : ''}
          <button type="button" id="tourNextBtn" class="tour-btn tour-btn-primary">${isLast ? 'Finish Tour' : 'Next'}</button>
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
    const cardWidth = 340;
    const cardHeight = 180;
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

    if (prevBtn) {
      prevBtn.onclick = () => this.renderStep(this.currentStep - 1);
    }
    if (nextBtn) {
      nextBtn.onclick = () => this.renderStep(this.currentStep + 1);
    }
  }
}
