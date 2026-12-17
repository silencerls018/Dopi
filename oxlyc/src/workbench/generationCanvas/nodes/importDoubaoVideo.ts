import { acceptAttrForKinds, mediaKindFromExtension } from '../../../../electron/assets/mediaTypes'
import i18n from '../../../i18n'
import { toast } from '../../../ui/toast'
import { currentImportTarget, importLocalMediaFilesToGenerationCanvas } from '../adapters/assetImportAdapter'
import { categoryAllowsCreation, categoryImportRestrictionKey } from '../model/categoryCreationPolicy'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from '../model/generationNodeKinds'
import { dropKindFromFile } from '../model/nodeAssetDrop'

function chooseVideo(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = acceptAttrForKinds(['video'])
    input.multiple = false
    input.oncancel = () => resolve([])
    input.onchange = () => resolve(Array.from(input.files || []))
    input.click()
  })
}

/** 豆包可能将确认后的成片放在另一轮。用户选取的文件只作独立素材，保留原任务供查询。 */
export async function importDoubaoVideo(node: GenerationCanvasNode): Promise<void> {
  const target = currentImportTarget()
  if (!categoryAllowsCreation(node.categoryId, 'video')) {
    toast(i18n.t(categoryImportRestrictionKey(node.categoryId)), 'info')
    return
  }
  try {
    const files = await chooseVideo()
    if (!files.length) return
    // 文件对话框打开期间也可能切换项目。确认归属后同步进入导入器，由它保护复制过程。
    const source = target.isCurrent() && target.readNode(node.id)
    if (!target.projectId || !source || source.categoryId !== node.categoryId || source.runs?.[0]?.id !== node.runs?.[0]?.id) {
      toast(i18n.t('generationCommon.recoverable.doubaoImportMoved'), 'info')
      return
    }
    const file = files[0]
    if (files.length !== 1 || !file.size || dropKindFromFile(file) !== 'video' || mediaKindFromExtension(file.name) !== 'video') {
      toast(i18n.t('generationCommon.recoverable.doubaoImportInvalid'), 'warning')
      return
    }
    const result = await importLocalMediaFilesToGenerationCanvas([file], {
      basePosition: { x: source.position.x + getNodeSize(source).width + 64, y: source.position.y },
      categoryId: source.categoryId,
    })
    if (!target.isCurrent()) return
    if (result.skippedTooLargeCount) {
      toast(i18n.t('generationCommon.canvas.importSkippedTooLarge', { count: 1 }), 'info')
    } else if (result.failedCount || !result.created.length) {
      toast(i18n.t('generationCommon.canvas.importFailed', { count: 1 }), 'error')
    } else {
      toast(i18n.t('generationCommon.canvas.importedOne'), 'success')
    }
  } catch {
    if (target.isCurrent()) toast(i18n.t('generationCommon.canvas.importFailed', { count: 1 }), 'error')
  }
}
