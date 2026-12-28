/** A document is not a command. Match roles only when the user asks to combine
 * the sources and there is one clear design brief and one possible screenplay. */
const draft = /开发方案|视觉(?:参考|说明|设计|方案|设定)|设计(?:稿|说明|方案|参考图?)|美术(?:说明|设计|方案|设定)|角色设定|人物设定|大纲|设定集|(?:design|visual|art)[ _-]?(?:brief|guide|bible|reference)|outline/iu
const script = /剧本|剧集正文|分场稿|screenplay|script/iu
const combine = /结合|合看|一起|同时|参照|参考|综合|对照|搭配|一并|两[个份篇]|这[俩两]|both|together|alongside/iu
const denied = /忽略|排除|只[要看读用拆按]|仅[看读用拆按]|不用|不要(?:看|读|用|结合|考虑|参考)|别用|不(?:看|读|结合|使用|参考|采纳)|无关|(?:项目|画布|节点|创作区)(?:中|里|的)?(?:正文|剧本)|ignore|instead of|do not (?:use|read)/iu

export function wantsDesignPair(input: string) {
  const command = input.trim().split(/\r?\n/u, 1)[0]
  if (!command || command.length > 650 || denied.test(command)) return false
  return combine.test(command) && (script.test(command) || /两份|这两个|这俩|两个文件|两个文档|both files/iu.test(command)) &&
    (draft.test(command) || /两份|这两个|这俩|两个文件|两个文档|both files/iu.test(command))
}

export function followsDesignPair(input: string) {
  const command = input.trim()
  return command.length <= 320 && !/[\n\r]/u.test(command) && !denied.test(command) &&
    /(?:之前|上次|旧|原来).{0,16}(?:拆解|资产|清单|结果).{0,20}(?:抛弃|弃用|丢弃|以最新|作废)|(?:重拆|重新拆解?|重新扫描|重扫|继续拆解?).{0,20}(?:这两份|刚才|这部|资产|剧本|最新)/u.test(command)
}

export function designPair<T extends { title: string }>(documents: T[]) {
  if (documents.length !== 2) return
  const plans = documents.filter(file => draft.test(file.title.replace(/《[^》]*》/gu, '')))
  if (plans.length !== 1) return
  const main = documents.find(file => file !== plans[0])
  if (!main || main.title === plans[0].title) return
  return { main, design: plans[0] }
}
