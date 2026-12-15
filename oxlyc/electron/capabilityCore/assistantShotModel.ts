import { getShotBlockingModelPreferences } from '../settings/shotBlockingModelPreferences'
import type { ShotModelPhase,ShotModelChoices } from '../shared/shotBlockingModelChoice'

/** Only choices confirmed by a person can authorize assistant-created diagrams. */
export class ShotModelChoiceRequired extends Error {}

export function selectedAssistantShotModel(phase:ShotModelPhase,request:{vendor?:string;modelKey?:string}={},turn:ShotModelChoices={}) {
  const {selected,unavailable}=getShotBlockingModelPreferences()
  const model=selected[phase]
  const name=phase==='edit'?'垫图改图':'首图'
  if (!model || (turn[phase] && (turn[phase].vendor!==model.vendor || turn[phase].modelKey!==model.modelKey))) {
    const reason=unavailable[phase] ? '上次选择的'+name+'模型已不可用' : '请先选择'+name+'模型'
    throw new ShotModelChoiceRequired(reason+'。请列出当前已接入且支持这一步的模型，等用户选择后继续。')
  }
  if ((request.vendor && request.vendor!==model.vendor) || (request.modelKey && request.modelKey!==model.modelKey))
    throw new Error('用户的'+name+'模型为 '+model.vendor+' / '+model.modelKey+'。请使用此选择重新准备该镜。')
  return model
}
