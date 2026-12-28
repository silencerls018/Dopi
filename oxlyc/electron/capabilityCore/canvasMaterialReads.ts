import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_METHOD } from '../shared/assetPromptRewriteTool'

// Bound repeated reads of one page, including parallel loops over several files.
// Never cache the actual contents, which may include private scripts and images.
export class CanvasMaterialReads {
  private readonly pages = new Map<string, { since: number; count: number }>()

  progress() {
    this.pages.clear()
  }

  check(method: string, args: Record<string, unknown>, now = Date.now()) {
    const analysis = method === DRAMA_ANALYSIS_METHOD
    const writing = method === ASSET_PROMPT_REWRITE_METHOD
    if ((analysis || writing) && args.action === 'submit') {
      this.progress()
      return
    }
    if (!((analysis || writing) && args.action === 'material' || writing && args.action === 'read_card'
      || method === 'canvas.skill' || method === 'canvas.attachment')) return
    const key = JSON.stringify([method, args.action, args.taskId, args.path, args.assetId, args.assetName,
      args.version, args.promptSkill, args.promptView, args.name, args.resource, args.attachmentId, args.archiveEntry,
      args.timeSeconds, args.offset ?? 0])
    const page = this.pages.get(key)
    if (!page || now - page.since >= 12_000) {
      if (this.pages.size >= 512) this.pages.delete(this.pages.keys().next().value!)
      this.pages.set(key, { since: now, count: 1 })
      return
    }
    if (++page.count > 4) {
      throw new CanvasOperationRejected('已停止重复读取同一页。沿用之前的内容，读完就继续下一步。仅在未读完且 nextOffset 增大时续读。', 'repeated_page')
    }
  }
}
