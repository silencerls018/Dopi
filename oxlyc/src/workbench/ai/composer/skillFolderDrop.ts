import { getDesktopBridge } from '../../../desktop/bridge'

// Capture directory identity synchronously: Chromium clears DataTransfer after
// drop, and a closed assistant may only consume the File once its chat loads.
const folders = new WeakSet<File>()
export function droppedChatFiles(transfer: DataTransfer): File[] {
  const files = Array.from(transfer.files)
  const items = Array.from(transfer.items || []).filter(item => item.kind === 'file')
  items.forEach((item, index) => {
    if (files[index] && item.webkitGetAsEntry?.()?.isDirectory) folders.add(files[index])
  })
  return files
}

export function isSkillFolderDrop(file: File) { return folders.has(file) }
export function folderArchiveName(file: File) { return file.name + '.zip' }

export async function prepareDroppedSkill(folder: File, projectId: string) {
  const prepare = getDesktopBridge()?.nativeCanvas?.prepareSkillFolder
  if (!prepare) throw new Error('当前版本无法读取文件夹，请先压缩为 ZIP 再添加。')
  const result = await prepare(folder, projectId)
  if (!result.ok) throw new Error(result.error)
  const file = new File([result.bytes as Uint8Array<ArrayBuffer>], folderArchiveName(folder), { type: 'application/zip' })
  return { file, count: result.count }
}
