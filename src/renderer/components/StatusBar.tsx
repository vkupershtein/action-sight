import type { JSX } from 'preact';
import {
  aggregateConversationUsage,
  formatConversationUsageInline,
  formatConversationUsageTooltip
} from '../../shared/token-usage';
import { openProjectSupport } from '../modules/project-support.js';
import type { ChatSessionStore } from '../stores/chat-session-store';
import { useVanillaStore } from '../stores/use-store';
import type { WorkspaceStore } from '../stores/workspace-store';

export interface StatusBarProps {
  workspaceStore: WorkspaceStore;
  chatSessionStore: ChatSessionStore;
  onOpenSettingsSection: (section: string) => void;
}

/**
 * Render the bottom workspace statusbar with action/chat counters, cumulative usage, and status pills.
 * @param {StatusBarProps} props - Store and navigation callbacks.
 * @returns {JSX.Element}
 */
export function StatusBar({ workspaceStore, chatSessionStore, onOpenSettingsSection }: StatusBarProps): JSX.Element {
  const toolsCount = useVanillaStore(workspaceStore, (s) => s.templates.length);
  const chatsCount = useVanillaStore(workspaceStore, (s) => s.historyConversationsTotalCount);
  const connectStatus = useVanillaStore(workspaceStore, (s) => s.connectStatus);
  const syncStatus = useVanillaStore(workspaceStore, (s) => s.syncStatus);
  const appVersion = useVanillaStore(workspaceStore, (s) => s.appVersion);
  const appUpdateStatus = useVanillaStore(workspaceStore, (s) => s.appUpdateStatus);
  const showConversationUsage = useVanillaStore(workspaceStore, (s) => s.usageDisplaySettings.showConversationUsage);
  const detailMessages = useVanillaStore(chatSessionStore, (s) => s.detailMessages);

  const usageSummary = showConversationUsage
    ? aggregateConversationUsage(detailMessages.filter((msg) => msg.role === 'assistant').map((msg) => msg.usage))
    : null;

  const syncState = syncStatus.error
    ? 'error'
    : (syncStatus.syncing ? 'syncing' : (syncStatus.enabled ? 'connected' : 'off'));
  const syncDotClass = `status-dot ${syncState}${syncStatus.syncing ? ' pulsing' : ''}`;
  const connectState = connectStatus.connected ? 'connected' : 'error';
  const showUpdatePill = appUpdateStatus.phase === 'available'
    || appUpdateStatus.phase === 'downloading'
    || appUpdateStatus.phase === 'downloaded';
  const updatePillState = appUpdateStatus.phase === 'downloaded' ? 'connected' : 'syncing';
  const updatePillLabel = appUpdateStatus.phase === 'downloaded'
    ? 'Restart to update'
    : appUpdateStatus.phase === 'downloading'
      ? `Downloading v${appUpdateStatus.latestVersion || ''}...`
      : `Update v${appUpdateStatus.latestVersion || ''}`;

  return (
    <div className="statusbar">
      <div className="statusbar-left">
        <span className="statusbar-item" id="statusbarTools">
          <svg className="statusbar-item-icon" width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M1.81309 0.55563H8.18739C8.51324 0.555637 8.82584 0.688534 9.0564 0.925233C9.28699 1.16196 9.41662 1.48315 9.41662 1.81813V3.16966L9.44454 6.8302V8.18174C9.44454 8.51672 9.31491 8.83791 9.08432 9.07464C8.85376 9.31133 8.54117 9.44423 8.21531 9.44424H1.78517C1.45931 9.44423 1.14672 9.31133 0.916156 9.07464C0.68557 8.83791 0.555934 8.51672 0.555934 8.18174V6.8302L0.583857 3.16966V1.81813C0.583857 1.48315 0.713493 1.16196 0.944078 0.925233C1.17464 0.688534 1.48724 0.555637 1.81309 0.55563Z" fill="#FFA060" />
            <path d="M0 8.18178V6.83013C7.40028e-05 6.52338 0.248924 6.27482 0.555695 6.27482C0.862466 6.27482 1.11132 6.52338 1.11139 6.83013V8.18178C1.11139 8.37407 1.18598 8.55562 1.31406 8.6871C1.44162 8.81799 1.61123 8.88859 1.78489 8.88861H3.10166C3.40842 8.88868 3.65697 9.13753 3.65697 9.44431C3.65697 9.75108 3.40842 9.99993 3.10166 10H1.78489C1.307 9.99998 0.851629 9.80483 0.518106 9.46252C0.185013 9.12056 0 8.65947 0 8.18178ZM8.88861 8.18178V6.83013C8.88868 6.52338 9.13753 6.27482 9.44431 6.27482C9.75108 6.27482 9.99993 6.52338 10 6.83013V8.18178C10 8.65947 9.81499 9.12056 9.4819 9.46252C9.14837 9.80483 8.693 9.99998 8.21511 10H6.89834C6.59158 9.99993 6.34303 9.75108 6.34303 9.44431C6.34303 9.13753 6.59158 8.88868 6.89834 8.88861H8.21511C8.38877 8.88859 8.55838 8.81799 8.68594 8.6871C8.81402 8.55562 8.88861 8.37407 8.88861 8.18178ZM0.0279009 3.16987V1.81822C0.0279009 1.34053 0.212914 0.879441 0.546007 0.537483C0.879526 0.195168 1.3349 2.41692e-05 1.81279 0H3.12957C3.43633 5.85707e-05 3.68487 0.248915 3.68487 0.555695C3.68487 0.862476 3.43633 1.11133 3.12957 1.11139H1.81279C1.63913 1.11141 1.46951 1.18201 1.34196 1.3129C1.21388 1.44438 1.13929 1.62593 1.13929 1.81822V3.16987C1.13922 3.47662 0.890367 3.72518 0.583596 3.72518C0.276835 3.72516 0.0279752 3.47661 0.0279009 3.16987ZM8.86071 3.16987V1.81822C8.86071 1.62593 8.78612 1.44438 8.65804 1.3129C8.53049 1.18201 8.36087 1.11141 8.18721 1.11139H6.87044C6.56367 1.11133 6.31513 0.862476 6.31513 0.555695C6.31513 0.248915 6.56367 5.84685e-05 6.87044 0H8.18721C8.6651 2.42721e-05 9.12047 0.195169 9.45399 0.537483C9.78709 0.879441 9.9721 1.34053 9.9721 1.81822V3.16987C9.97203 3.47661 9.72316 3.72516 9.4164 3.72518C9.10963 3.72518 8.86078 3.47662 8.86071 3.16987Z" fill="var(--statusbar-icon-stroke)" />
          </svg>
          <span id="statusbarToolsCount">{toolsCount}</span> actions
        </span>
        <span className="statusbar-item" id="statusbarChats">
          <svg className="statusbar-item-icon" width="12" height="11" viewBox="0 0 12 11" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M1.47776 1.43674C1.79105 1.13679 2.2159 0.968235 2.65895 0.968229H9.34134L9.42409 0.970241C9.83699 0.989855 10.2288 1.15553 10.5225 1.43674L10.5796 1.49427C10.8571 1.78767 11.0119 2.17002 11.0119 2.56769V6.83297L11.0098 6.91223C10.9894 7.30756 10.8162 7.6827 10.5225 7.96391L10.4626 8.01863C10.1765 8.26661 9.80948 8.41211 9.42409 8.43041L9.34134 8.43243H8.2275V10.0319L5.44333 8.43243H2.65895L2.57619 8.43041C2.16328 8.41082 1.77148 8.24513 1.47776 7.96391C1.18404 7.6827 1.01093 7.30757 0.990457 6.91223L0.988403 6.83297V2.56769C0.988406 2.17 1.1432 1.78768 1.42067 1.49427L1.47776 1.43674Z" fill="var(--bg-surface)" />
            <path d="M0 6.83294V2.56766C3.26271e-06 1.87945 0.285861 1.22403 0.786912 0.744307C1.28719 0.265334 1.96095 5.69039e-06 2.65891 0L2.65895 0.968229C2.2159 0.968235 1.79105 1.13679 1.47776 1.43674L1.42067 1.49427C1.1432 1.78768 0.988406 2.17 0.988403 2.56769V6.83297L0.990457 6.91223C1.01093 7.30757 1.18404 7.6827 1.47776 7.96391C1.77148 8.24513 2.16328 8.41082 2.57619 8.43041L2.65895 8.43243H5.44333L8.2275 10.0319V8.43243H9.34134L9.42409 8.43041C9.80948 8.41211 10.1765 8.26661 10.4626 8.01863L10.5225 7.96391C10.8162 7.6827 10.9894 7.30756 11.0098 6.91223L11.0119 6.83297V2.56769C11.0119 2.17002 10.8571 1.78767 10.5796 1.49427L10.5225 1.43674C10.2288 1.15553 9.83699 0.989855 9.42409 0.970241L9.34134 0.968229L9.3413 0C10.0392 2.29646e-05 10.713 0.265335 11.2133 0.744307C11.7143 1.22403 12 1.87945 12 2.56766V6.83294C12 7.52115 11.7143 8.17657 11.2133 8.65629C10.713 9.13527 10.0392 9.40058 9.3413 9.4006H9.21583V10.0319C9.21583 10.3789 9.02609 10.6994 8.71867 10.8719C8.41129 11.0444 8.03322 11.0426 7.72763 10.8671L5.17469 9.4006H2.65891C1.96096 9.4006 1.28719 9.13527 0.786912 8.65629C0.285863 8.17657 6.52528e-06 7.52115 0 6.83294ZM9.3413 0L9.34134 0.968229H2.65895L2.65891 0H9.3413Z" fill="var(--statusbar-icon-stroke)" />
            <circle cx="3.5" cy="4.65" r="0.75" fill="var(--statusbar-icon-stroke)" />
            <circle cx="6.0" cy="4.65" r="0.75" fill="var(--statusbar-icon-stroke)" />
            <circle cx="8.5" cy="4.65" r="0.75" fill="var(--statusbar-icon-stroke)" />
          </svg>
          <span id="statusbarChatsCount">{chatsCount}</span> chats
        </span>
        {usageSummary ? (
          <span
            className="statusbar-item statusbar-usage"
            id="statusbarUsage"
            title={formatConversationUsageTooltip(usageSummary)}
          >
            {formatConversationUsageInline(usageSummary)}
          </span>
        ) : null}
      </div>
      <div className="statusbar-right">
        <button
          className="status-pill"
          id="supportProjectPill"
          type="button"
          title="Sponsor the Development"
          aria-label="Support the Project"
          onClick={() => void openProjectSupport()}
        >
          <span aria-hidden="true">&#9825;</span>
          <span>Support the Project</span>
        </button>
        <button
          className={`status-pill status-pill-${syncState}`}
          id="syncStatusPill"
          type="button"
          title={syncStatus.title}
          aria-label="Open Cloud Sync settings"
          onClick={() => onOpenSettingsSection('cloud-sync')}
        >
          <span className={syncDotClass} id="syncStatusDot" />
          <span id="syncStatusText">{syncStatus.label}</span>
        </button>
        <button
          className={`status-pill status-pill-${connectState}`}
          id="connectStatusPill"
          type="button"
          title="Open AI connection settings"
          aria-label="Open AI connection settings"
          onClick={() => onOpenSettingsSection(connectStatus.targetSection || 'api-keys')}
        >
          <span className={`status-dot ${connectState}`} id="statusDot" />
          <span id="statusText">{connectStatus.label}</span>
        </button>
        {showUpdatePill ? (
          <button
            className={`status-pill status-pill-${updatePillState}`}
            id="appUpdatePill"
            type="button"
            title="Open Updates settings"
            aria-label="Open Updates settings"
            onClick={() => onOpenSettingsSection('updates')}
          >
            <span className={`status-dot ${updatePillState}${appUpdateStatus.phase === 'downloading' ? ' pulsing' : ''}`} />
            <span>{updatePillLabel}</span>
          </button>
        ) : null}
        <span className="statusbar-item" id="statusbarVersion">{`v${appVersion}`}</span>
      </div>
    </div>
  );
}
