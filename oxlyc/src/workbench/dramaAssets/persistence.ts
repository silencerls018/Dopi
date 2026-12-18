import { getDesktopBridge } from '../../desktop/bridge'
import { originalAvailable } from '../../media/recoverOriginal'

export type DramaLibrarySnapshot<T> = { revision: number; document: T | null }
export type DramaImageRef = { url: string; name: string; projectId: string; mediaKey: string }

export class DramaLibraryConflictError extends Error {
  constructor(readonly revision: number) {
    super('该项目的剧集资产库已在另一个窗口更新，请重新载入后再保存。')
    this.name = 'DramaLibraryConflictError'
  }
}

function desktop(projectId: string) {
  if (!projectId.trim()) throw new Error('请先打开项目')
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge) throw new Error('当前版本缺少剧集资产库服务，请重新启动更新后的桌面端。')
  return bridge
}

export async function loadDramaLibrary<T>(projectId: string): Promise<DramaLibrarySnapshot<T>> {
  return await desktop(projectId).read(projectId) as DramaLibrarySnapshot<T>
}

export async function saveDramaLibrary<T>(projectId: string, expectedRevision: number, document: T, finishDraftRevision?: number, analysis?: import('../../../electron/shared/drama/projectAnalysis').AnalysisImportGuard): Promise<{ revision: number; document: T }> {
  const reply = await desktop(projectId).write(projectId, expectedRevision, document, finishDraftRevision, analysis)
  if (!reply.ok) throw new DramaLibraryConflictError(reply.revision)
  return { document, revision: reply.revision }
}

export async function importDramaImage(projectId: string, file: File): Promise<DramaImageRef> {
  if (file.size > 64 * 1024 * 1024) throw new Error('单张资产图片不能超过 64 MB')
  const bridge = desktop(projectId)
  const image = await bridge.image(projectId, file.name, await file.arrayBuffer())
  originalAvailable(image.url)
  return image
}

export async function bindDramaImage(projectId: string, url: string, name: string): Promise<DramaImageRef> {
  const image = await desktop(projectId).image(projectId, name, url)
  originalAvailable(image.url)
  return image
}

export function exportDramaLibrary(projectId: string, fileName: string, contents: string): Promise<{ canceled: boolean; path?: string }> {
  return desktop(projectId).export(projectId, fileName, contents)
}
