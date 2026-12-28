import type { JSX } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { CatalogModal } from './CatalogModal';
import { ChatStream } from './ChatStream';
import { ComposerArea } from './ComposerArea';
import { GuidedTour } from './GuidedTour';
import { OnboardingModal } from './OnboardingModal';
import { SettingsModal } from './SettingsModal';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';
import { TemplateModal } from './TemplateModal';
import { Titlebar } from './Titlebar';
import { WorkspaceHeader } from './WorkspaceHeader';
import type { ActionModalsStore } from '../stores/action-modals-store';
import type { ChatSessionStore } from '../stores/chat-session-store';
import type { ModelCatalogStore } from '../stores/model-catalog-store';
import type { SettingsStore } from '../stores/settings-store';
import { useVanillaStore } from '../stores/use-store';
import type { WorkspaceStore } from '../stores/workspace-store';
import type { NormalizedTemplate } from '../stores/workspace-utils';

export interface MainWindowAppProps {
  workspaceStore: WorkspaceStore;
  chatSessionStore: ChatSessionStore;
  modelCatalogStore: ModelCatalogStore;
  actionModalsStore: ActionModalsStore;
  settingsStore: SettingsStore;
  tourActive: boolean;
  onTourComplete: () => void;
  paramsOpenSignal?: number;
}

/**
 * Render the complete Preact Main Window workspace, all 4 modals, and the Guided UI Tour.
 * @param {MainWindowAppProps} props - Store instances and tour state.
 * @returns {JSX.Element}
 */
export function MainWindowApp({
  workspaceStore,
  chatSessionStore,
  modelCatalogStore,
  actionModalsStore,
  settingsStore,
  tourActive,
  onTourComplete,
  paramsOpenSignal = 0
}: MainWindowAppProps): JSX.Element {
  const templates = useVanillaStore(workspaceStore, (s) => s.templates);
  const selectedToolId = useVanillaStore(workspaceStore, (s) => s.selectedToolId);
  const uiMode = useVanillaStore(workspaceStore, (s) => s.uiMode);
  const reviewInlineTemplate = useVanillaStore(chatSessionStore, (s) => s.reviewInlineTemplate);

  const [isParamsOpen, setIsParamsOpen] = useState(false);

  useEffect(() => {
    document.body.dataset.uiMode = uiMode;
  }, [uiMode]);

  useEffect(() => {
    const isWin32 = window.electronAPI?.platform === 'win32';
    document.body.classList.toggle('platform-win32', isWin32);
  }, []);

  useEffect(() => {
    if (paramsOpenSignal > 0) {
      setIsParamsOpen(true);
    }
  }, [paramsOpenSignal]);

  const selectedTool = selectedToolId !== null
    ? templates.find((t) => Number(t.id) === Number(selectedToolId)) || null
    : null;
  const activeTool = reviewInlineTemplate || selectedTool;

  const handleSelectTool = useCallback((tool: NormalizedTemplate) => {
    setIsParamsOpen(false);
    workspaceStore.getState().setSelectedToolId(tool.id);
    workspaceStore.getState().setSelectedHistoryConversationId(null);
    workspaceStore.getState().exitReviewUiLayout();
    chatSessionStore.getState().openToolAsNewChat(tool);
    if (!workspaceStore.getState().hasManualContextOverride) {
      workspaceStore.getState().setContextCollapsed(false, false);
    }
  }, [workspaceStore, chatSessionStore]);

  const handleStartNewChat = useCallback(() => {
    if (!selectedTool) return;
    handleSelectTool(selectedTool);
  }, [selectedTool, handleSelectTool]);

  const handleOpenHistoryConversation = useCallback((conversationId: string) => {
    setIsParamsOpen(false);
    workspaceStore.getState().setSelectedHistoryConversationId(conversationId);
    workspaceStore.getState().exitReviewUiLayout();
    void chatSessionStore
      .getState()
      .openHistoryConversation(conversationId, workspaceStore.getState().templates)
      .then((result) => {
        if (result.success && result.resolvedToolId !== null) {
          workspaceStore.getState().setSelectedToolId(result.resolvedToolId);
        }
        if (result.success && result.oneOffFolderKey) {
          void workspaceStore.getState().revealOneOffConversation(conversationId, result.oneOffFolderKey);
        }
      });
  }, [workspaceStore, chatSessionStore]);

  const handleOpenSettingsSection = useCallback((section: string) => {
    void settingsStore.getState().openSettings({ section });
  }, [settingsStore]);

  const handleCloseParamsPopover = useCallback(() => {
    setIsParamsOpen(false);
  }, []);

  return (
    <>
      <div id="mainRoot" className="main-root">
        <Titlebar workspaceStore={workspaceStore} />
        <div className="shell">
          <div className="main-split">
            <Sidebar
              workspaceStore={workspaceStore}
              modelCatalogStore={modelCatalogStore}
              onSelectTool={handleSelectTool}
              onOpenHistoryConversation={handleOpenHistoryConversation}
              onOpenAddAction={() => void actionModalsStore.getState().openAddTemplate()}
              onOpenEditAction={(tool) => void actionModalsStore.getState().openEditTemplate(tool)}
              onOpenLibrary={() => void actionModalsStore.getState().openCatalog()}
              onOpenSettings={() => void settingsStore.getState().openSettings()}
            />

            <main className="panel">
              <WorkspaceHeader
                workspaceStore={workspaceStore}
                chatSessionStore={chatSessionStore}
                modelCatalogStore={modelCatalogStore}
                activeTool={activeTool}
                isParamsOpen={isParamsOpen}
                onToggleParamsPopover={() => setIsParamsOpen((open) => !open)}
                onStartNewChat={handleStartNewChat}
              />

              <ChatStream
                workspaceStore={workspaceStore}
                chatSessionStore={chatSessionStore}
                modelCatalogStore={modelCatalogStore}
                activeTool={activeTool}
              />

              <ComposerArea
                chatSessionStore={chatSessionStore}
                modelCatalogStore={modelCatalogStore}
                activeTool={activeTool}
                isParamsOpen={isParamsOpen}
                onCloseParamsPopover={handleCloseParamsPopover}
              />

              <StatusBar
                workspaceStore={workspaceStore}
                chatSessionStore={chatSessionStore}
                onOpenSettingsSection={handleOpenSettingsSection}
              />
            </main>
          </div>
        </div>
      </div>

      <div id="modalRoot" className="modal-root">
        <CatalogModal store={actionModalsStore} />
        <TemplateModal store={actionModalsStore} />
        <SettingsModal store={settingsStore} />
        <OnboardingModal store={settingsStore} />
      </div>

      <GuidedTour
        active={tourActive}
        workspaceStore={workspaceStore}
        onComplete={onTourComplete}
      />
    </>
  );
}
