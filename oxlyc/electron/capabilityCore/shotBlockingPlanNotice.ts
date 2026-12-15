import { randomUUID } from 'node:crypto'
import { readCatalog } from '../catalog/catalogStore'
import { getShotBlockingModelPreferences } from '../settings/shotBlockingModelPreferences'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { sanitizeShotBlockingChatPlan, type ShotBlockingChatPlan, type ShotBlockingPlanRow } from '../shared/shotBlockingChatPlan'

/** A single, incrementally updated notice per scene and assistant turn. */
export class ShotBlockingPlanNotices {
  private readonly notices = new Map<string,CanvasChatActivity>()

  update(input:unknown):CanvasChatActivity | undefined {
    const incoming = sanitizeShotBlockingChatPlan(input)
    if (!incoming) return
    const previous = this.notices.get(incoming.canvasId), oldPlan = previous?.shotBlockingPlan
    const byImage = new Map(oldPlan?.rows.map(row => [row.imageId,row]))
    let models:ReturnType<typeof readCatalog>['models'] = []
    let vendorNames = new Map<string,string>()
    try {
      const catalog=readCatalog()
      models=catalog.models.filter(model=>model.enabled && model.kind==='image')
      vendorNames=new Map(catalog.vendors.map(v=>[v.key,v.name?.trim() || v.key]))
    }
    catch { /* A missing display label can be represented by the actual model key. */ }
    for (const row of incoming.rows) {
      if (row.mode !== 'reuse' && row.modelKey) {
        const candidates = models.filter(m => m.modelKey === row.modelKey && (!row.vendor || m.vendorKey === row.vendor))
        if (candidates.length === 1) {
          row.vendor ??= candidates[0].vendorKey
          row.modelLabel ??= candidates[0].labelZh
        }
      }
      const prior = byImage.get(row.imageId)
      if (prior?.state === 'authorized' && row.state === 'planned' && row.mode === prior.mode &&
          (!row.modelKey || row.modelKey === prior.modelKey) && (!row.vendor || row.vendor === prior.vendor) && row.sourceTitle === prior.sourceTitle) continue
      byImage.set(row.imageId,row)
    }
    const rows = [...byImage.values()].map(row=>({...row,vendorLabel:row.vendor && vendorNames.get(row.vendor)}))
    const plan:ShotBlockingChatPlan = {canvasId:incoming.canvasId,scene:incoming.scene ?? oldPlan?.scene,rows}
    if (rows.some(row=>row.mode==='initial') && !rows.some(row=>row.mode==='edit')) {
      try {
        const {selected,unavailable}=getShotBlockingModelPreferences()
        const edit=selected.edit ?? unavailable.edit
        if(edit) plan.savedEditModel={...edit,vendorLabel:vendorNames.get(edit.vendor),modelLabel:models.find(m=>m.modelKey===edit.modelKey && m.vendorKey===edit.vendor)?.labelZh,
          ...(unavailable.edit && {unavailable:true})}
      } catch { /* Display only a selection we could verify. */ }
    }
    if (JSON.stringify(oldPlan) === JSON.stringify(plan)) return
    const now = Date.now()
    const notice:CanvasChatActivity = {id:previous?.id ?? randomUUID(),kind:'notice',toolName:'oxlyc_generate',status:'done',
      label:'站位图生成计划',startedAt:previous?.startedAt ?? now,finishedAt:now,shotBlockingPlan:plan}
    this.notices.set(plan.canvasId,notice)
    return notice
  }

  staged(method:string,params:Record<string,unknown>,result:unknown):CanvasChatActivity | undefined {
    if (method !== 'canvas.scene' || (params.request as {action?:string} | undefined)?.action !== 'place' || !result || typeof result !== 'object') return
    const receipt = result as {canvasId?:unknown; targetCanvasId?:unknown; scene?:unknown; blockingPlan?:unknown}
    if (receipt.targetCanvasId && receipt.targetCanvasId !== receipt.canvasId) return
    return this.update({canvasId:receipt.canvasId,scene:receipt.scene,rows:receipt.blockingPlan})
  }

  spending(canvasId:string,row:ShotBlockingPlanRow,scenePlan:readonly ShotBlockingPlanRow[] = []):CanvasChatActivity | undefined {
    const rows = new Map(scenePlan.map(planned => [planned.imageId,planned]))
    rows.set(row.imageId,row)
    return this.update({canvasId,rows:[...rows.values()]})
  }
}
