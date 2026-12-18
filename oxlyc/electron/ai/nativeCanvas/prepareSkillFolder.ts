import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { IpcMainInvokeEvent } from 'electron'
import type { SkillFolderResult } from '../../shared/nativeCanvas'
import { assertProjectNotResetting } from '../../projects/projectResetGuard'
import { projectIdFromUrl } from '../canvasProjectWindow'

const unavailable: SkillFolderResult = { ok: false, error: '无法打包 Skill 文件夹，请重试或直接添加 ZIP。' }

function runPack(directory: string): Promise<SkillFolderResult> {
  return new Promise(resolve => {
    const worker = new Worker(path.join(__dirname, 'skillFolderWorker.js'), { workerData: directory })
    const timer = setTimeout(() => {
      void worker.terminate()
      resolve({ ok: false, error: '打包超时，请检查文件是否已下载到本机。' })
    }, 30_000)
    const finish = (result: SkillFolderResult) => { clearTimeout(timer); resolve(result) }
    worker.once('message', finish)
    worker.once('error', () => finish(unavailable))
    worker.once('exit', () => finish(unavailable))
  })
}

// Serialize memory-heavy packs across windows. Only ZIP bytes return to the
// originating draft. This operation never installs, executes or writes a Skill.
let tail = Promise.resolve()
export function prepareSkillFolder(event: IpcMainInvokeEvent, projectId: unknown, directory: unknown): Promise<SkillFolderResult> {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || typeof projectId !== 'string' || !projectId) {
    return Promise.resolve(unavailable)
  }
  const current = () => !event.sender.isDestroyed() && !!event.senderFrame
    && event.senderFrame === event.sender.mainFrame && projectIdFromUrl(event.sender.getURL()) === projectId
  if (!current()) return Promise.resolve(unavailable)
  const run = async (): Promise<SkillFolderResult> => {
    if (!current()) return unavailable
    assertProjectNotResetting(projectId)
    const result = await runPack(directory)
    assertProjectNotResetting(projectId)
    return current() ? result : unavailable
  }
  const result = tail.then(run).catch(() => unavailable)
  tail = result.then(() => undefined)
  return result
}
