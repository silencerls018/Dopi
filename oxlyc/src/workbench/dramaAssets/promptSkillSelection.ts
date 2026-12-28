import { flowLabel } from './assetFlowLabels'
import type { BoundWritingSkill, DramaSkillInfo } from '../../../electron/shared/dramaSkill'
import { getDesktopBridge } from '../../desktop/bridge'
import type { OriginalSkillMaterials } from './originalBreakdown'

type Selection = {
  materials: OriginalSkillMaterials
  promptRules: string
  promptSource: string
  promptSkillId?: string
  bound?: BoundWritingSkill
}

export async function resolveDramaPromptSelection(
  info: DramaSkillInfo, rules: string, promptSkillId: string, projectId: string, draftToken?: string,
): Promise<Selection> {
  if (rules.trim()) {
    return { materials: { ...info, packagePrompt: undefined, promptAttachments: undefined },
      promptRules: rules.trim(), promptSource: '本次指定的写词规则' }
  }
  if (!promptSkillId) {
    return { materials: info, promptRules: info.packagePrompt || '', promptSource: info.promptSource }
  }
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge?.bindWritingSkill) throw new Error(flowLabel('请重新启动桌面端以读取所选提示词 Skill。'))
  const selected = await bridge.bindWritingSkill(projectId, promptSkillId, undefined, draftToken)
  return {
    materials: { ...info, packagePrompt: undefined, selectedPromptSkill: { name: selected.name, fingerprint: selected.fingerprint, promptSkillId }, promptAttachments: undefined },
    promptRules: '',
    promptSource: selected.name,
    bound: selected,
    promptSkillId,
  }
}
