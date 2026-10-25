/** Return the exported design icon for a step in both themes. */
function getTourStepIcon(iconKey) {
  const icons = { rocket: 1, 'new-action': 2, reasoning: 3, status: 4, details: 5, chat: 6, composer: 7, settings: 8 };
  const number = icons[iconKey] || 1;
  const dayFile = `ic_t-guide_step-${number}.svg`;
  const nightFile = dayFile;
  return `<img class="tour-icon-day" src="../../assets/icons/day/${dayFile}" alt=""><img class="tour-icon-night" src="../../assets/icons/night/${nightFile}" alt="">`;
}

export class UITourRunner {
  /** Initialize the tour with its owning document. */
  constructor(documentRef = document) {
    this.doc = documentRef;
    this.tourSteps = [];
    this.currentStep = 0;
    this.overlayEl = null;
    this.boxEl = null;
    this.boxes = [];
    this.tooltipEl = null;
    this.onCompleteCallback = null;
    this.animationFrame = null;
    this.keyHandler = null;
    this.initialLayout = null;
  }

  /** Load the bundled tour configuration, reporting unavailable configuration. */
  async loadSteps() {
    if (this.tourSteps.length) return this.tourSteps;
    try {
      const response = await fetch('./config/tour-steps.json');
      if (!response.ok) throw new Error('Tour configuration is unavailable');
      this.tourSteps = await response.json();
    } catch (error) {
      console.warn('Could not load the interface tour:', error);
    }
    return this.tourSteps;
  }

  /** Launch the tour and track layout changes for its lifetime. */
  async start(options = {}) {
    if (this.overlayEl) this.stop();
    this.onCompleteCallback = options.onComplete || null;
    await this.loadSteps();
    if (!this.tourSteps.length) {
      this.stop();
      return;
    }
    this.initialLayout = {
      sidebar: this.doc.getElementById('leftRail')?.dataset.collapsed,
      context: this.doc.getElementById('templateContextPanel')?.dataset.collapsed,
      focus: this.doc.activeElement
    };
    this._createTourDOM();
    this.keyHandler = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.stop();
      }
    };
    this.doc.addEventListener('keydown', this.keyHandler);
    this.renderStep(0);
    this._trackPosition();
  }

  /** Render the card once, preparing visible interface targets before measuring. */
  renderStep(index) {
    if (index < 0 || index >= this.tourSteps.length) {
      this.stop();
      return;
    }
    this.currentStep = index;
    const step = this.tourSteps[index];
    if (step.preHook) this.executePreHook(step.preHook);
    for (const target of this._resolveTargetElements(step.targetSelector)) {
      target.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
    const paragraphs = (step.description || '').split('\n\n')
      .map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br>')}</p>`).join('');
    this.tooltipEl.innerHTML = `
      <div class="tour-card-header">
        <div class="tour-card-title-group">
          <span class="tour-card-icon" aria-hidden="true">${getTourStepIcon(step.icon)}</span>
          <h4 class="tour-card-title" id="tourStepTitle">${step.title}</h4>
        </div>
        <button type="button" class="tour-card-close" id="tourCloseBtn" aria-label="Close tour">&#215;</button>
      </div>
      <div class="tour-card-body-wrap">
        <div class="tour-card-orange-bar" aria-hidden="true"></div>
        <div class="tour-card-content">${paragraphs}</div>
      </div>
      <div class="tour-card-footer">
        <span class="tour-step-counter">${index + 1} of ${this.tourSteps.length}</span>
        <div class="tour-nav-btns">
          ${index > 0 ? '<button type="button" id="tourPrevBtn" class="tour-btn tour-btn-prev">&#8249; Back</button>' : ''}
          <button type="button" id="tourNextBtn" class="tour-btn tour-btn-next">${index === this.tourSteps.length - 1 ? 'Done' : 'Next &#8250;'}</button>
        </div>
      </div>`;
    this._bindStepControls();
    this._positionStep();
    this.doc.getElementById('tourNextBtn')?.focus();
  }

  /** Reveal collapsed panels through their existing controller buttons. */
  executePreHook(hookName) {
    if (hookName === 'reveal-sidebar' || hookName.startsWith('switch-tab-')) {
      this._setPanelCollapsed('leftRail', 'sidebarCollapseToggle', 'false');
      if (hookName === 'switch-tab-history') this.doc.getElementById('railHistoryBtn')?.click();
    } else if (hookName === 'expand-context') {
      this._setPanelCollapsed('templateContextPanel', 'templateContextToggleBtn', 'false');
    }
  }

  /** Change a panel state only when a controller toggle is necessary. */
  _setPanelCollapsed(panelId, toggleId, desiredState) {
    const panel = this.doc.getElementById(panelId);
    if (desiredState !== undefined && panel && panel.dataset.collapsed !== desiredState) {
      this.doc.getElementById(toggleId)?.click();
    }
  }

  /** Measure each frame so scrolling, resizing and panel transitions stay aligned. */
  _trackPosition() {
    this.animationFrame = this._getWindow().requestAnimationFrame(() => {
      if (!this.tooltipEl) return;
      this._positionStep();
      this._trackPosition();
    });
  }

  /** Align individual spotlights and the measured card to current viewport geometry. */
  _positionStep() {
    const step = this.tourSteps[this.currentStep];
    const win = this._getWindow();
    const rects = this._resolveTargetElements(step.targetSelector)
      .map((element) => this._getVisibleRect(element)).filter(Boolean);
    const padding = step.padding ?? 6;
    const boxes = rects.map((rect) => {
      const left = Math.max(0, rect.left - padding);
      const top = Math.max(0, rect.top - padding);
      const right = Math.min(win.innerWidth, rect.right + padding);
      const bottom = Math.min(win.innerHeight, rect.bottom + padding);
      return { left, top, right, bottom, width: right - left, height: bottom - top };
    });
    while (this.boxes.length < boxes.length) {
      const box = this.doc.createElement('div');
      box.className = 'tour-spotlight-box';
      this.doc.body.appendChild(box);
      this.boxes.push(box);
    }
    this.boxEl = this.boxes[0] || null;
    this.boxes.forEach((element, index) => {
      const box = boxes[index];
      element.hidden = !box;
      if (box) Object.assign(element.style, { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` });
    });
    const holes = boxes.map((box) => `M${box.left} ${box.top}H${box.right}V${box.bottom}H${box.left}Z`).join(' ');
    this.overlayEl.style.clipPath = `path(evenodd, "M0 0H${win.innerWidth}V${win.innerHeight}H0Z ${holes}")`;
    const anchor = boxes[0] || { top: win.innerHeight / 2, bottom: win.innerHeight / 2, left: win.innerWidth / 2, right: win.innerWidth / 2, width: 0, height: 0 };
    const position = this.computeTooltipPosition(anchor, step.placement || 'auto');
    this.tooltipEl.style.top = `${position.top}px`;
    this.tooltipEl.style.left = `${position.left}px`;
  }

  /** Clip the target to the viewport and any scrolling ancestors. */
  _getVisibleRect(element) {
    const win = this._getWindow();
    const source = element.getBoundingClientRect();
    let left = Math.max(0, source.left);
    let top = Math.max(0, source.top);
    let right = Math.min(win.innerWidth, source.right);
    let bottom = Math.min(win.innerHeight, source.bottom);
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = win.getComputedStyle?.(ancestor);
      if (!style) continue;
      const bounds = ancestor.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }
    return right > left && bottom > top ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
  }

  /** Place the actual card beside a target, flipping before clamping to the viewport. */
  computeTooltipPosition(rect, preference = 'auto') {
    const win = this._getWindow();
    const measured = this.tooltipEl?.getBoundingClientRect();
    const width = measured?.width || Math.min(400, win.innerWidth - 32);
    const height = measured?.height || 220;
    const gap = 14;
    const positions = {
      bottom: { top: rect.bottom + gap, left: rect.left },
      top: { top: rect.top - height - gap, left: rect.left },
      right: { top: rect.top + (rect.height - height) / 2, left: rect.right + gap },
      left: { top: rect.top + (rect.height - height) / 2, left: rect.left - width - gap }
    };
    const fits = {
      bottom: rect.bottom + gap + height <= win.innerHeight - 16,
      top: rect.top - gap - height >= 16,
      right: rect.right + gap + width <= win.innerWidth - 16,
      left: rect.left - gap - width >= 16
    };
    const opposite = { bottom: 'top', top: 'bottom', right: 'left', left: 'right' };
    const order = [preference, opposite[preference], 'bottom', 'top', 'right', 'left'];
    const placement = order.find((side) => fits[side]) || (positions[preference] ? preference : 'bottom');
    const position = positions[placement];
    return {
      top: Math.max(16, Math.min(position.top, win.innerHeight - height - 16)),
      left: Math.max(16, Math.min(position.left, win.innerWidth - width - 16))
    };
  }

  /** Resolve the owning window, including a minimal fallback for geometry tests. */
  _getWindow() {
    return this.doc.defaultView || (typeof window !== 'undefined' ? window : { innerWidth: 1280, innerHeight: 800 });
  }

  /** Remove tour resources and restore panels to their starting state. */
  stop() {
    if (this.animationFrame !== null) this._getWindow().cancelAnimationFrame?.(this.animationFrame);
    this.animationFrame = null;
    if (this.keyHandler) this.doc.removeEventListener('keydown', this.keyHandler);
    this.keyHandler = null;
    this.overlayEl?.remove();
    this.tooltipEl?.remove();
    this.boxes.forEach((box) => box.remove());
    this.overlayEl = null;
    this.tooltipEl = null;
    this.boxEl = null;
    this.boxes = [];
    if (this.initialLayout) {
      this._setPanelCollapsed('leftRail', 'sidebarCollapseToggle', this.initialLayout.sidebar);
      this._setPanelCollapsed('templateContextPanel', 'templateContextToggleBtn', this.initialLayout.context);
      this.initialLayout.focus?.focus();
      this.initialLayout = null;
    }
    const callback = this.onCompleteCallback;
    this.onCompleteCallback = null;
    if (typeof callback === 'function') callback();
  }

  /** Create viewport-fixed tour layers outside the modal container. */
  _createTourDOM() {
    this.overlayEl = this.doc.createElement('div');
    this.overlayEl.className = 'tour-spotlight-overlay';
    this.tooltipEl = this.doc.createElement('div');
    this.tooltipEl.className = 'tour-tooltip-card';
    this.tooltipEl.setAttribute('role', 'dialog');
    this.tooltipEl.setAttribute('aria-labelledby', 'tourStepTitle');
    this.doc.body.appendChild(this.overlayEl);
    this.doc.body.appendChild(this.tooltipEl);
    this.overlayEl.onclick = () => this.stop();
  }

  /** Resolve all visible selectors instead of treating a selector list as fallbacks. */
  _resolveTargetElements(selector) {
    if (!selector) return [];
    return [...this.doc.querySelectorAll(selector)].filter((element) => {
      const rect = element.getBoundingClientRect();
      return element.getClientRects().length > 0 && rect.width > 0 && rect.height > 0;
    });
  }

  /** Bind navigation buttons for the rendered card. */
  _bindStepControls() {
    const previous = this.doc.getElementById('tourPrevBtn');
    const next = this.doc.getElementById('tourNextBtn');
    const close = this.doc.getElementById('tourCloseBtn');
    if (previous) previous.onclick = () => this.renderStep(this.currentStep - 1);
    if (next) next.onclick = () => this.renderStep(this.currentStep + 1);
    if (close) close.onclick = () => this.stop();
  }
}
