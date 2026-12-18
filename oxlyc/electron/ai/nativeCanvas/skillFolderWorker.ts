import { parentPort, workerData } from 'node:worker_threads'
import { packSkillFolder } from './skillFolderArchive'

try {
  const result = packSkillFolder(workerData)
  parentPort!.postMessage({ ok: true, ...result }, [result.bytes.buffer as ArrayBuffer])
} catch (error) {
  // Native filesystem errors can contain full local paths. Keep them out of chat.
  const message = error instanceof Error && !('code' in error)
    ? error.message : '无法读取 Skill 文件夹，请检查文件位置和读取权限。'
  parentPort!.postMessage({ ok: false, error: message })
}
