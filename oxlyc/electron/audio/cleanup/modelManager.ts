import { dialog, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { audioLocation, audioModelFolder, checkFolder, saveAudioLocation } from './modelLocation'
import { ensureAudioModel, modelBytes, modelDirectory, models, verified, type Model } from './models'
import { modelsInUse, withAudioModels } from './modelActivity'
import type { AudioModelAction, AudioModelInfo, ModelId } from './manageContract'

const ids: ModelId[] = ['music', 'noise', 'reverb', 'karaoke', 'drums', 'bass']
let download: AudioModelInfo['download']
let controller: AbortController | undefined

async function fileBytes(dir: string, name: string) {
  const stat = await fs.promises.lstat(path.join(dir, name)).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  return stat?.isFile() ? stat.size : 0
}

export async function audioModelInfo(): Promise<AudioModelInfo> {
  const { root, custom, legacy } = audioLocation()
  await checkFolder(root)
  const items = await Promise.all(ids.map(async id => {
    const model = models[id], dir = modelDirectory(root, model)
    await checkFolder(dir)
    const sizes = await Promise.all(Object.keys(model.files).map(name => fileBytes(dir, name)))
    const installed = sizes.reduce((a, b) => a + b, 0), bytes = modelBytes(model)
    // The panel reports occupied bytes, while every actual use verifies all hashes.
    return { id, bytes, installed, ready: sizes.every(Boolean) && installed === bytes }
  }))
  return { root, custom, legacy, items, busy: modelsInUse(), download }
}

async function removeModel(root: string, model: Model) {
  await checkFolder(root)
  const dir = modelDirectory(root, model)
  if (!await verified(dir, model)) throw new Error('模型文件已变化，未删除。请重新下载后重试。')
  // Only delete positively identified weights. Keep unrelated files, even
  // when they were placed in the model's own versioned subdirectory.
  for (const name of Object.keys(model.files)) await fs.promises.unlink(path.join(dir, name))
  await fs.promises.rmdir(dir).catch(error => {
    if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error
  })
}

async function copyModel(source: string, target: string, model: Model) {
  const from = modelDirectory(source, model), to = modelDirectory(target, model)
  if (await verified(to, model)) return
  // A previous move can leave unrelated files in this directory. Only the
  // exact target names matter. COPYFILE_EXCL also protects concurrent writes.
  await fs.promises.mkdir(to, { recursive: true })
  await checkFolder(to)
  const created: string[] = []
  try {
    for (const file of Object.keys(model.files)) {
      const destination = path.join(to, file)
      await fs.promises.copyFile(path.join(from, file), destination, fs.constants.COPYFILE_EXCL)
      created.push(destination)
    }
    if (!await verified(to, model)) throw new Error('复制后的模型校验失败，原位置未变。')
  } catch (error) {
    await Promise.allSettled(created.map(file => fs.promises.unlink(file)))
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('目标位置已有不同的同名文件，请选择其他文件夹。', { cause: error })
    }
    throw error
  }
}

export async function relocateModels(parent: string | null) {
  const { root, standard } = audioLocation()
  const target = parent ? audioModelFolder(parent) : standard
  if (path.relative(root, target) === '') return
  if (parent && !path.isAbsolute(parent)) throw new Error('请选择有效文件夹。')
  const isInside = (a: string, b: string) => {
    const relative = path.relative(a, b)
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
  }
  if (isInside(root, target) || isInside(target, root)) throw new Error('请选择与当前模型目录互相独立的位置。')
  await checkFolder(root)
  await fs.promises.mkdir(target, { recursive: true })
  await checkFolder(target)
  const probe = await fs.promises.mkdtemp(path.join(target, '.write-test-'))
  await fs.promises.rmdir(probe)
  if (fs.existsSync(root)) {
    const a = await fs.promises.realpath(root), b = await fs.promises.realpath(target)
    if (isInside(a, b) || isInside(b, a)) throw new Error('所选位置指向当前模型目录，请选择其他文件夹。')
  }
  const copied: Model[] = []
  for (const id of ids) {
    const model = models[id]
    if (!await verified(modelDirectory(root, model), model)) continue
    await copyModel(root, target, model)
    copied.push(model)
  }
  // Commit only after all copies pass their checksums. A failed move leaves
  // the original usable, and already verified destination files can be reused.
  saveAudioLocation(parent)
  const cleanup = await Promise.allSettled(copied.map(model => removeModel(root, model)))
  if (cleanup.some(item => item.status === 'rejected')) throw new Error('新位置已启用，原目录有文件未能清理。')
}

export async function manageAudioModels(action: AudioModelAction): Promise<AudioModelInfo> {
  if (action?.type === 'info') return audioModelInfo()
  if (action?.type === 'cancel') {
    controller?.abort()
    return audioModelInfo()
  }
  if (action?.type === 'open') {
    const { root } = audioLocation()
    await fs.promises.mkdir(root, { recursive: true })
    await checkFolder(root)
    if (await shell.openPath(root)) throw new Error('无法打开模型目录。')
    return audioModelInfo()
  }
  if (modelsInUse()) throw new Error('模型正在使用，请稍后再试。')
  let parent: string | null = null
  if (action?.type === 'choose') {
    const picked = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    if (picked.canceled || !picked.filePaths[0]) return audioModelInfo()
    parent = picked.filePaths[0]
    if (modelsInUse()) throw new Error('模型正在使用，请稍后再试。')
  }
  await withAudioModels(async () => {
    if (action?.type === 'choose' || action?.type === 'reset') return relocateModels(parent)
    if ((action?.type !== 'download' && action?.type !== 'remove') || !ids.includes(action.id)) {
      throw new Error('无效的模型操作。')
    }
    const { id } = action
    if (action.type === 'remove') return removeModel(audioLocation().root, models[id])
    const abort = new AbortController()
    controller = abort
    download = { id, percent: 0 }
    try {
      await ensureAudioModel(id, abort.signal, percent => { download = { id, percent } })
    } catch (error) {
      if (!abort.signal.aborted) throw error
    } finally {
      download = undefined
      controller = undefined
    }
  })
  return audioModelInfo()
}
