import type { IpcRenderer } from "electron";
import { writingPreviewBridge } from '../shared/writingPreviewDelivery';

export function createDramaAssetsBridge(ipcRenderer: IpcRenderer) {
  return {
    dramaAssets: {
      focusWindow: (target: "canvas" | "library") => ipcRenderer.send("oxlyc:drama-assets:focus-window", target),
      closeLibraryWindow: () => ipcRenderer.send("oxlyc:drama-assets:close-library-window"),
      onLibraryWindowChanged: (listener: () => void) => {
        const notify = () => listener()
        ipcRenderer.on('oxlyc:drama-assets:window-changed', notify)
        return () => { ipcRenderer.removeListener('oxlyc:drama-assets:window-changed', notify) }
      },
      onAnalysisCardsPublished: (callback: (projectId: string) => void) => {
        const notify = (_event: Electron.IpcRendererEvent, projectId: string) => callback(projectId)
        ipcRenderer.on('oxlyc:drama-assets:analysis-cards-published', notify)
        return () => { ipcRenderer.removeListener('oxlyc:drama-assets:analysis-cards-published', notify) }
      },
      writeWithApi: (projectId: string, requestId: string, apiId: string, prompt: string, attachments?: import('../shared/canvasAttachments').CanvasAssistantAttachment[]) =>
        ipcRenderer.invoke('oxlyc:drama-assets:write-with-api', projectId, requestId, apiId, prompt, attachments),
      cancelWritingApi: (projectId: string, requestId: string) =>
        ipcRenderer.invoke('oxlyc:drama-assets:cancel-writing-api', projectId, requestId),
      listExecutionApis: (projectId: string, draftToken?: string) => ipcRenderer.invoke('oxlyc:drama-assets:execution-apis', projectId, draftToken),
      runExecutionApi: (projectId: string, draftToken: string, apiId: string, prompt: string, attachments?: import('../shared/canvasAttachments').CanvasAssistantAttachment[]) =>
        ipcRenderer.invoke('oxlyc:drama-assets:run-api', projectId, draftToken, apiId, prompt, attachments),
      videoAssetDirectory: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:video-directory', projectId),
      videoLibraryState: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:video-directory', projectId, 'library'),
      videoReferenceState: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:video-directory', projectId, true),
      analyses: (id: string) => ipcRenderer.invoke('oxlyc:drama-assets:analyses', id),
      analysis: (id: string, task: string) => ipcRenderer.invoke('oxlyc:drama-assets:analysis', id, task),
      analysisPrompts: (id: string, task: string, revision: number, raw: Record<string,unknown>) => ipcRenderer.invoke('oxlyc:drama-assets:analysis-prompts', id, task, revision, raw),
      publishAnalysisCards: (id: string, task: string, revision: number,
        mode?: import('../shared/drama/publicationMode').AnalysisPublicationMode, expected?: number) =>
        ipcRenderer.invoke('oxlyc:drama-assets:publish-analysis-cards', id, task, revision, mode, expected),
      prepareAnalysis: (id: string, task: string) => ipcRenderer.invoke('oxlyc:drama-assets:analysis-import', id, task),
      beginDraft: (projectId: string, revision: number) => ipcRenderer.invoke('oxlyc:drama-assets:begin-draft', projectId, revision),
      endDraft: (projectId: string, token: string) => ipcRenderer.invoke('oxlyc:drama-assets:end-draft', projectId, token),
      skillInfo: (projectId: string, skillId: string, readPromptMaterials?: boolean) => ipcRenderer.invoke('oxlyc:drama-assets:skill-info', projectId, skillId, readPromptMaterials),
      promptSkill: (projectId: string, skillId: string) => ipcRenderer.invoke('oxlyc:drama-assets:prompt-skill', projectId, skillId),
      bindWritingSkill: (projectId: string, skillId: string, fingerprint?: string, draftToken?: string) => ipcRenderer.invoke('oxlyc:drama-assets:bind-writing-skill', projectId, skillId, fingerprint, draftToken),
      readWritingSkillFile: (projectId: string, boundId: string, path: string, draftToken?: string) => ipcRenderer.invoke('oxlyc:drama-assets:read-writing-file', projectId, boundId, path, draftToken),
      getWritingDefault: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:writing-default', projectId),
      listWritingSkills: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:list-writing-skills', projectId),
      importWritingSkill: (projectId: string, kind: 'file' | 'directory') => ipcRenderer.invoke('oxlyc:drama-assets:import-writing-skill', projectId, kind),
      deleteWritingSkill: (projectId: string, skillId: string) => ipcRenderer.invoke('oxlyc:drama-assets:delete-writing-skill', projectId, skillId),
      onWritingSkillsChanged: (callback: () => void) => {
        const changed = () => callback()
        ipcRenderer.on('oxlyc:drama-assets:writing-skills-changed', changed)
        return () => ipcRenderer.removeListener('oxlyc:drama-assets:writing-skills-changed', changed)
      },
      chooseWritingDirectory: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:choose-writing-directory', projectId),
      openWritingDirectory: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:open-writing-directory', projectId),
      setWritingDefault: (projectId: string, skillId: string) => ipcRenderer.invoke('oxlyc:drama-assets:set-writing-default', projectId, skillId),
      savePromptFile: (projectId: string, title: string, markdown: string, draftToken?: string) =>
        ipcRenderer.invoke('oxlyc:drama-assets:save-prompt-file', projectId, title, markdown, draftToken),
      renderSkill: (projectId: string, raw: unknown, script?: string) => ipcRenderer.invoke('oxlyc:drama-assets:render-skill', projectId, raw, script),
      readDraft: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:read-draft', projectId),
      readWritingPreview: (id: string, scope: string) => ipcRenderer.invoke('oxlyc:drama-assets:read-writing-preview', id, scope),
      ...writingPreviewBridge((id, scope, revision, value) => ipcRenderer.invoke('oxlyc:drama-assets:save-writing-preview', id, scope, revision, value)),
      hasPendingDraft: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:has-pending-draft', projectId),
      saveDraft: (projectId: string, revision: number, value: unknown) => ipcRenderer.invoke('oxlyc:drama-assets:save-draft', projectId, revision, value),
      backup: (projectId: string, restore: boolean) => ipcRenderer.invoke('oxlyc:drama-assets:backup', projectId, restore),
      read: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:read', projectId),
      write: (projectId: string, expectedRevision: number, data: unknown, finishDraftRevision?: number, analysis?: import('../shared/drama/projectAnalysis').AnalysisImportGuard) =>
        ipcRenderer.invoke('oxlyc:drama-assets:write', projectId, expectedRevision, data, finishDraftRevision, analysis),
      image: (projectId: string, name: string, input: string | ArrayBuffer) =>
        ipcRenderer.invoke('oxlyc:drama-assets:image', projectId, name, input),
      prepareNamedImage: (projectId: string, mediaKey: string, name: string) =>
        ipcRenderer.invoke('oxlyc:drama-assets:prepare-named-image', projectId, mediaKey, name),
      recoverOriginal: (projectId: string, mediaKey: string) =>
        ipcRenderer.invoke('oxlyc:drama-assets:recover-original', projectId, mediaKey),
      export: (projectId: string, name: string, contents: string) =>
        ipcRenderer.invoke('oxlyc:drama-assets:export', projectId, name, contents),
    },
  };
}
