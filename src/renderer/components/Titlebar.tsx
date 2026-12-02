import type { JSX } from 'preact';
import { useVanillaStore } from '../stores/use-store';
import type { WorkspaceStore } from '../stores/workspace-store';

export interface TitlebarProps {
  workspaceStore: WorkspaceStore;
}

/**
 * Render the platform-scoped custom Windows titlebar and cloud sync activity overlay.
 * @param {TitlebarProps} props - Store props.
 * @returns {JSX.Element}
 */
export function Titlebar({ workspaceStore }: TitlebarProps): JSX.Element {
  const isMaximized = useVanillaStore(workspaceStore, (s) => s.isWindowMaximized);
  const syncOverlayVisible = useVanillaStore(workspaceStore, (s) => s.syncOverlayVisible);
  const maximizeLabel = isMaximized ? 'Restore' : 'Maximize';

  return (
    <>
      <header id="customTitlebar" className="custom-titlebar">
        <div className="titlebar-left">
          <img src="../../assets/top_left.png" alt="ActionSight Icon" className="titlebar-app-icon" />
          <span className="titlebar-title">ActionSight</span>
        </div>
        <div className="titlebar-drag-region" />
        <div className="titlebar-right">
          <button
            id="titlebarMinimizeBtn"
            className="titlebar-btn"
            type="button"
            title="Minimize"
            aria-label="Minimize"
            onClick={() => window.electronAPI?.minimizeWindow?.()}
          >
            <img src="../../assets/dash.png" alt="Minimize" className="titlebar-icon" />
          </button>
          <button
            id="titlebarMaximizeBtn"
            className="titlebar-btn"
            type="button"
            title={maximizeLabel}
            aria-label={maximizeLabel}
            onClick={() => window.electronAPI?.maximizeWindow?.()}
          >
            <img src="../../assets/quad.png" alt={maximizeLabel} className="titlebar-icon" />
          </button>
          <button
            id="titlebarCloseBtn"
            className="titlebar-btn titlebar-btn-close"
            type="button"
            title="Close"
            aria-label="Close"
            onClick={() => window.electronAPI?.closeWindow?.()}
          >
            <img src="../../assets/cross.png" alt="Close" className="titlebar-icon" />
          </button>
        </div>
      </header>

      <div id="syncActivityOverlay" className="sync-activity-overlay" hidden={!syncOverlayVisible}>
        <div className="sync-activity-card">
          <div className="sync-activity-title">Syncing cloud data...</div>
          <div className="sync-activity-text">ActionSight is syncing actions and history with Google Drive.</div>
        </div>
      </div>
    </>
  );
}
