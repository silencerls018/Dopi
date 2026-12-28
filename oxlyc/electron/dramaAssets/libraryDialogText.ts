import { getUiTextLocale } from '../i18n/uiText'

const english = {
  '找不到项目目录': 'Project folder not found',
  '单张资产图片不能超过 64 MB': 'Each asset image must be 64 MB or smaller.',
  '缺少图片地址': 'Missing image address',
  '当前项目中找不到这张图片': 'Image not found in the current project.',
  '无法读取图片地址': 'Unreadable image address',
  '图片下载不完整': 'Incomplete image download',
  '导出图片丢失，请重新绑定或移除该图片': 'An image for export is missing. Relink or remove it.',
  '导出图片过大': 'Image too large to export',
  '导出文件包含不支持的图片': 'The export includes an unsupported image.',
  '只能访问当前窗口的项目拆解连接': 'Only the current window’s project breakdown connection is available.',
  '写词请求编号无效': 'Invalid writing request ID.',
  '该写词请求正在执行': 'This writing request is already running.',
  '请重新打开清单，核对当前资产库再替换。': 'Reopen the list and review the current library before replacing it.',
  '当前写词目录已移走，请更换目录。': 'The prompt folder was moved. Choose another.',
  '打开写词目录失败：': 'Could not open prompt folder. ',
  '无效的写词 Skill 导入类型。': 'Invalid writing skill import type.',
  '添加写词 Skill 文件夹': 'Add writing skill folder',
  '添加写词 Skill 文件': 'Add writing skill file',
  '写词 Skill 文件或压缩包': 'Writing skill file or archive',
  '选择存放提示词 Skill 的目录': 'Choose a folder for prompt skills',
  '暂存进度已变化，请重新打开拆解入口。': 'Saved progress changed. Reopen the breakdown.',
  '另一窗口正在拆解该项目的剧本。': 'Another window is already analyzing this project’s script.',
  'Dopi 全剧资产备份': 'Dopi asset library backup',
  '请选择 .dopi-assets.zip 资产库备份': 'Choose a .dopi-assets.zip asset backup.',
  '资产备份超过 384 MB': 'Asset backup exceeds 384 MB.',
  'exports/全剧资产库.dopi-assets.zip': 'exports/Asset library.dopi-assets.zip',
  '文件名请以 .dopi-assets.zip 结尾': 'The filename must end in .dopi-assets.zip.',
  '项目位置已变更，请重新绑定图片': 'The project location changed. Relink the image.',
  '请在原项目中找回图片。': 'Recover images from the original project.',
  '此导出格式暂不支持': 'This export format isn’t supported.',
} as const

export function libraryDialog(source: keyof typeof english): string {
  return getUiTextLocale() === 'en' ? english[source] : source
}
