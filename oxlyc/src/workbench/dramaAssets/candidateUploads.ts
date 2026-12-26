import type { DramaGenerationRecord } from './generation'
import { bindDramaImage, importDramaImage, type DramaImageRef } from './persistence'

export type Picture = File | { name: string; url: string }
const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function sortedPictures(files: FileList | readonly File[]) {
  return Array.from(files).sort((a, b) => byName.compare(a.name, b.name))
}

// Read one file at a time so selecting many originals never queues all their buffers for IPC.
export async function importPictures(projectId: string, pictures: readonly Picture[], progress: (text: string) => void) {
  const images: DramaImageRef[] = []
  const failures: string[] = []
  for (const [index, picture] of pictures.entries()) {
    if (pictures.length > 1) progress('正在导入 ' + (index + 1) + ' / ' + pictures.length)
    try {
      const image = 'url' in picture ? await bindDramaImage(projectId, picture.url, picture.name)
        : await importDramaImage(projectId, picture)
      if (image.projectId !== projectId || !image.url || !image.mediaKey) throw new Error('图片未保存到当前项目，请重新选择。')
      images.push(image)
    } catch (cause) {
      const position = pictures.length > 1 ? '第 ' + (index + 1) + ' 张' : ''
      failures.push(position + '「' + picture.name + '」' + (cause instanceof Error ? cause.message : String(cause)))
    }
  }
  const error = failures.length > 1 ? failures.length + ' 张导入失败，' + failures.slice(0, 3).join('。') : failures[0] ?? ''
  return { images, error }
}

const pictureKey = (image: DramaImageRef) => JSON.stringify([image.projectId, image.mediaKey])

export function appendCandidates(record: DramaGenerationRecord, images: readonly DramaImageRef[]): DramaGenerationRecord {
  const history = record.history ?? []
  const known = new Set(history.map(pictureKey))
  if (record.selected) known.add(pictureKey(record.selected))
  if (record.provisional) known.add(pictureKey(record.provisional))
  const fresh = images.filter(image => {
    const key = pictureKey(image)
    if (known.has(key)) return false
    known.add(key)
    return true
  })
  if (!fresh.length) return record
  // Version numbers follow creation order, while stored history is newest first.
  const uploadBatch = fresh.length > 1 ? crypto.randomUUID() : undefined
  const additions = uploadBatch ? fresh.map(image => ({ ...image, uploadBatch })) : fresh
  return { ...record, history: [...additions.reverse(), ...history],
    status: record.status === 'idle' ? 'review' : record.status }
}
