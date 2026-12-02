import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { WorkspaceStore } from '../stores/workspace-store';
import {
  buildSpotlightBoxes,
  buildSpotlightClipPath,
  computeTooltipPosition,
  getTourStepIconNumber,
  getVisibleTargetRect,
  type TourPosition,
  type TourRect,
  type TourStep
} from '../stores/tour-geometry';

export interface GuidedTourProps {
  active: boolean;
  workspaceStore: WorkspaceStore;
  onComplete: () => void;
}

interface InitialLayoutSnapshot {
  sidebarCollapsed: boolean;
  contextCollapsed: boolean;
  focusEl: HTMLElement | null;
}

/**
 * Resolve all visible DOM elements matching a comma-separated tour target selector.
 * @param {string} selector - CSS selector string.
 * @returns {HTMLElement[]}
 */
function resolveVisibleTargetElements(selector: string): HTMLElement[] {
  if (!selector) {
    return [];
  }
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((element) => {
    const rect = element.getBoundingClientRect();
    return element.getClientRects().length > 0 && rect.width > 0 && rect.height > 0;
  });
}

/**
 * Render the 8-step interactive Guided UI Tour with SVG/CSS evenodd spotlight cutouts and viewport-clamped cards.
 * @param {GuidedTourProps} props - Active state, workspace store, and completion handler.
 * @returns {JSX.Element | null}
 */
export function GuidedTour({ active, workspaceStore, onComplete }: GuidedTourProps): JSX.Element | null {
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [boxes, setBoxes] = useState<TourRect[]>([]);
  const [clipPath, setClipPath] = useState('');
  const [tooltipPos, setTooltipPos] = useState<TourPosition>({ top: 16, left: 16 });

  const tooltipRef = useRef<HTMLDivElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const initialLayoutRef = useRef<InitialLayoutSnapshot | null>(null);
  const completedRef = useRef(false);

  const finishTour = useCallback(() => {
    if (completedRef.current) {
      return;
    }
    completedRef.current = true;
    const snapshot = initialLayoutRef.current;
    initialLayoutRef.current = null;
    if (snapshot) {
      workspaceStore.getState().setSidebarCollapsed(snapshot.sidebarCollapsed, false);
      workspaceStore.getState().setContextCollapsed(snapshot.contextCollapsed, false);
      snapshot.focusEl?.focus?.();
    }
    onComplete();
  }, [workspaceStore, onComplete]);

  useEffect(() => {
    if (!active) {
      setSteps([]);
      setStepIndex(0);
      setBoxes([]);
      setClipPath('');
      return;
    }

    completedRef.current = false;
    const ws = workspaceStore.getState();
    initialLayoutRef.current = {
      sidebarCollapsed: ws.sidebarCollapsed,
      contextCollapsed: ws.contextCollapsed,
      focusEl: document.activeElement instanceof HTMLElement ? document.activeElement : null
    };

    let cancelled = false;
    void fetch('./config/tour-steps.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((loaded: unknown) => {
        if (cancelled) return;
        const parsed = Array.isArray(loaded) ? (loaded as TourStep[]) : [];
        if (parsed.length === 0) {
          finishTour();
          return;
        }
        setSteps(parsed);
        setStepIndex(0);
      })
      .catch(() => {
        if (!cancelled) {
          finishTour();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, workspaceStore, finishTour]);

  const currentStep = steps[stepIndex] || null;

  useEffect(() => {
    if (!active || !currentStep) {
      return;
    }

    if (currentStep.preHook === 'reveal-sidebar' || currentStep.preHook?.startsWith('switch-tab-')) {
      workspaceStore.getState().setSidebarCollapsed(false, false);
      if (currentStep.preHook === 'switch-tab-history') {
        workspaceStore.getState().setSidebarTab('history');
      }
    } else if (currentStep.preHook === 'expand-context') {
      workspaceStore.getState().setContextCollapsed(false, false);
    }

    requestAnimationFrame(() => {
      for (const target of resolveVisibleTargetElements(currentStep.targetSelector)) {
        target.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
      nextBtnRef.current?.focus();
    });
  }, [active, currentStep, workspaceStore]);

  useEffect(() => {
    if (!active || !currentStep) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishTour();
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    let rafId = 0;
    const updateGeometry = (): void => {
      const viewport = { innerWidth: window.innerWidth, innerHeight: window.innerHeight };
      const visibleRects = resolveVisibleTargetElements(currentStep.targetSelector)
        .map((el) => getVisibleTargetRect(el, viewport, (node) => window.getComputedStyle(node as Element)))
        .filter((rect): rect is TourRect => rect !== null);
      const nextBoxes = buildSpotlightBoxes(visibleRects, currentStep.padding ?? 6, viewport);
      const nextClip = buildSpotlightClipPath(nextBoxes, viewport);
      const anchor: TourRect = nextBoxes[0] || {
        top: viewport.innerHeight / 2,
        bottom: viewport.innerHeight / 2,
        left: viewport.innerWidth / 2,
        right: viewport.innerWidth / 2,
        width: 0,
        height: 0
      };
      const measuredRect = tooltipRef.current?.getBoundingClientRect();
      const nextPos = computeTooltipPosition(
        anchor,
        viewport,
        measuredRect ? { width: measuredRect.width, height: measuredRect.height } : null,
        currentStep.placement || 'auto'
      );

      setBoxes(nextBoxes);
      setClipPath(nextClip);
      setTooltipPos(nextPos);
      rafId = requestAnimationFrame(updateGeometry);
    };

    rafId = requestAnimationFrame(updateGeometry);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [active, currentStep, finishTour]);

  if (!active || !currentStep) {
    return null;
  }

  const iconNum = getTourStepIconNumber(currentStep.icon);
  const iconFile = `ic_t-guide_step-${iconNum}.svg`;
  const paragraphs = (currentStep.description || '').split('\n\n');
  const isLastStep = stepIndex === steps.length - 1;

  return (
    <>
      <div
        className="tour-spotlight-overlay"
        style={{ clipPath }}
        onClick={finishTour}
      />

      {boxes.map((box, idx) => (
        <div
          key={idx}
          className="tour-spotlight-box"
          style={{
            top: `${box.top}px`,
            left: `${box.left}px`,
            width: `${box.width}px`,
            height: `${box.height}px`
          }}
        />
      ))}

      <div
        ref={tooltipRef}
        className="tour-tooltip-card"
        role="dialog"
        aria-labelledby="tourStepTitle"
        style={{ top: `${tooltipPos.top}px`, left: `${tooltipPos.left}px` }}
      >
        <div className="tour-card-header">
          <div className="tour-card-title-group">
            <span className="tour-card-icon" aria-hidden="true">
              <img className="tour-icon-day" src={`../../assets/icons/day/${iconFile}`} alt="" />
              <img className="tour-icon-night" src={`../../assets/icons/night/${iconFile}`} alt="" />
            </span>
            <h4 className="tour-card-title" id="tourStepTitle">{currentStep.title}</h4>
          </div>
          <button
            type="button"
            className="tour-card-close"
            id="tourCloseBtn"
            aria-label="Close tour"
            onClick={finishTour}
          >
            &times;
          </button>
        </div>

        <div className="tour-card-body-wrap">
          <div className="tour-card-orange-bar" aria-hidden="true" />
          <div className="tour-card-content">
            {paragraphs.map((paragraph, pIdx) => (
              <p key={pIdx}>
                {paragraph.split('\n').map((line, lIdx) => (
                  <span key={lIdx}>
                    {lIdx > 0 ? <br /> : null}
                    {line}
                  </span>
                ))}
              </p>
            ))}
          </div>
        </div>

        <div className="tour-card-footer">
          <span className="tour-step-counter">{`${stepIndex + 1} of ${steps.length}`}</span>
          <div className="tour-nav-btns">
            {stepIndex > 0 ? (
              <button
                type="button"
                id="tourPrevBtn"
                className="tour-btn tour-btn-prev"
                onClick={() => setStepIndex((idx) => Math.max(0, idx - 1))}
              >
                &#8249; Back
              </button>
            ) : null}
            <button
              ref={nextBtnRef}
              type="button"
              id="tourNextBtn"
              className="tour-btn tour-btn-next"
              onClick={() => {
                if (isLastStep) {
                  finishTour();
                } else {
                  setStepIndex((idx) => idx + 1);
                }
              }}
            >
              {isLastStep ? 'Done' : 'Next \u203A'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
