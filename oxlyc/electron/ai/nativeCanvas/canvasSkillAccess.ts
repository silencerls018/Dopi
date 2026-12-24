import { randomUUID } from 'node:crypto'
import type { CanvasChatActivity } from '../../shared/canvasChat'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../../shared/canvasCreativeSkills'

/** The entry and its cited text remain usable even for a package with optional scripts. */
export function canvasSkillExecutionNotice(files: readonly string[] | undefined): CanvasChatActivity | undefined {
  if (!files?.some(file => /\.(?:m?js|cjs|ts|py|rb|ps1|bat|cmd|sh|zsh|php|pl|lua|exe)$/iu.test(file))) return
  return { id: randomUUID(), toolName: 'canvas.skillAccess', kind: 'notice', status: 'done',
    label: 'Skill 使用范围', message: '这个 Skill 包含脚本。画布助手可以读取规则和参考资料、使用画布功能，但不会运行包内的本机脚本。' }
}

export function canvasSelectedSkillAccess(id: string) {
  return `本轮手选 Skill 的包内文字资料通过 ${CANVAS_CREATIVE_SKILL_TOOL} 读取，name=${id}，resource 使用 files 中的精确路径，长文按 nextOffset 续读。已收到的正文不必重读。若某一步必须在本机运行脚本，请说明未执行，勿虚构执行结果。`
}
