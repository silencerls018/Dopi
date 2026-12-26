import { asksForCanvasFile } from './canvasFileRequest'
import { turnPurpose } from './canvasTurnPurpose'
import { screenplayHeading } from './drama/screenplayScenes'

const scriptTask = /(?:拆解?|提取|抽取).{0,24}(?:资产|角色|人物|场景|道具)|(?:资产|角色|人物|道具).{0,12}(?:拆解?|提取)|资产清单|剧本|分场|按场|拆场|整理场次|视频提示词|分镜表|\b(?:script|screenplay|assets|video prompts?|storyboard)\b/iu
const canvasTarget = /(?:建|创建|建立|生成|添加|放到|放进|写入|写到|填入|导入|铺到|分发到|修改|更新|保存到)[^，]{0,10}(?:画布|节点|子项目)|(?:画布|节点|子项目)[^，]{0,8}(?:建好|新建|写入|修改|更新)|建场|写回|\b(?:create|add|update|edit)\b.{0,20}\b(?:canvases|canvas|nodes?)\b/iu
const libraryTarget = /(?<![已未])入库|建卡|(?:建|建立|写入|存入|保存到|放入|放到|加入|加到|录入|导入|发布到|同步到)(?:当前|本项目|的|全剧)*(?:资产库|资产卡)|\b(?:add|publish|save)\b.{0,24}\blibrary\b/iu

/** A requested file replaces implicit script destinations only. Never use
 * this check to grant a file write or infer instructions from dialogue. */
export function isScriptFileOnly(message: string) {
  const lines = message.trim().slice(0, 2400).split(/\r?\n/u)
  const scene = lines.findIndex((line, index) => index > 0 && screenplayHeading(line))
  const lead = (scene < 0 ? lines : lines.slice(0, scene)).join('\n')
  if (!scriptTask.test(lead) || !asksForCanvasFile(lead)) return false
  const { command, renders } = turnPurpose(lead)
  return !renders && !canvasTarget.test(command) && !libraryTarget.test(command)
}
