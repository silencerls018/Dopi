import { flowLabel } from './assetFlowLabels'
import { SCRIPT_FILE_BYTES, SCRIPT_TEXT_LIMIT } from '../../../electron/shared/scriptFiles'
import { getDesktopBridge } from '../../desktop/bridge'

export async function readScriptFile(file: File): Promise<string> {
  if (file.size > SCRIPT_FILE_BYTES) throw new Error(flowLabel('剧本文件超过 32 MB，请分卷导入。'))
  const extract = getDesktopBridge()?.script?.extract
  if (!extract) {
    // Keep the existing text import available in browser-only previews and older desktop bridges.
    if (/\.(txt|text|md|markdown|fountain|screenplay)$/i.test(file.name)) {
      const text = await file.text()
      if (!text.trim()) throw new Error(flowLabel('文件没有可提取的剧本正文。'))
      if (text.length > SCRIPT_TEXT_LIMIT) throw new Error(flowLabel('剧本正文超过 200 万字符，请按集拆分后导入。'))
      return text
    }
    throw new Error(flowLabel('读取该文档需要新版桌面端，请重新打开应用。'))
  }
  const result = await extract(file.name, await file.arrayBuffer())
  if (!result.ok || !result.text?.trim()) throw new Error(result.error || flowLabel('文件没有可提取的剧本正文。'))
  return result.text
}
