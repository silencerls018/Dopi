import { getDesktopBridge } from '../../desktop/bridge'
import type { DramaLibrary } from './model'
import { renderDramaPromptMarkdown, type DramaPromptFile } from '../../../electron/shared/drama/promptMarkdown'
import { exportDramaLibrary } from './persistence'

export async function savePromptFile(projectId: string, library: DramaLibrary, draftToken?: string): Promise<DramaPromptFile> {
  try {
    const bridge = getDesktopBridge()?.dramaAssets
    if (!bridge?.savePromptFile) throw new Error('请重新打开桌面端后保存文件。')
    return await bridge.savePromptFile(projectId, library.title, renderDramaPromptMarkdown(library), draftToken)
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

export function exportPromptFile(projectId: string, library: DramaLibrary) {
  return exportDramaLibrary(projectId, '资产提示词.md', renderDramaPromptMarkdown(library))
}
