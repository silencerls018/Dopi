import { dramaMissingPreviewLink } from '../shared/dramaAnalysisTool'
import { missingImageScope, type MissingImageDocument } from '../shared/drama/missingImages'
import { readDramaDocument } from './libraryStore'

/** Read-only. Opening the link recalculates the scope with current renderer jobs.
 * The tool never authorizes text generation, image generation or a retry. */
export function missingPreview(root: string, projectId: string) {
  const { document } = readDramaDocument(root, projectId, { readOnly: true })
  if (document && !Array.isArray((document.library as MissingImageDocument['library'])?.assets)) {
    throw new Error('无法读取资产库清单，请先在全剧资产库核实。')
  }
  const { missingCount, preservedCount, pendingCount, reviewCount } =
    missingImageScope(document as MissingImageDocument | null, undefined, projectId)
  const guidance = missingCount
    ? '把预览缺图批次链接原样交给用户。打开后按最新资产重新核对，可勾选范围和设置模型。尚未提交生成，等待用户在资产库确认。'
    : '当前没有可补图的资产。已有图片和任务保持不变，待核对身份的卡片请先核对。'
  return {
    missingCount, preservedCount, pendingCount, waitingIdentityCount: reviewCount,
    ...(missingCount && { missingPreviewLink: '[预览缺图批次](' + dramaMissingPreviewLink(projectId) + ')' }),
    guidance,
  }
}
