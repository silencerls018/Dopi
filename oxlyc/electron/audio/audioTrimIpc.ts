import { ipcMain } from 'electron'
import { joinAudio } from './joinAudio'
import { trimAudio } from './trimAudio'
import { manageAudioModels } from './cleanup/modelManager'
import type { AudioJoinInput, AudioTrimInput, AudioTrimResult } from './audioTrimContract'

export function registerAudioTrimIpc(): void {
  ipcMain.handle('oxlyc:audio:models', (_event, action) => manageAudioModels(action))
  ipcMain.handle('oxlyc:audio:join', async (event, input: AudioJoinInput) => {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    event.sender.once('destroyed', cancel)
    try { return await joinAudio(input, controller.signal) }
    finally { event.sender.removeListener('destroyed', cancel) }
  })
  const jobs = new Map<string, { controller: AbortController; result: Promise<AudioTrimResult> }>()
  ipcMain.handle('oxlyc:audio:trim', (event, input: AudioTrimInput) => {
    if (!input || typeof input.requestId !== 'string' || !/^[\da-f-]{36}$/i.test(input.requestId)) throw new Error('Invalid trim request')
    const key = `${event.sender.id}:${input.requestId}`
    const existing = jobs.get(key)
    if (existing) return existing.result
    const controller = new AbortController()
    const cancel = () => controller.abort()
    event.sender.once('destroyed', cancel)
    const result = trimAudio(input, controller.signal).finally(() => {
      jobs.delete(key)
      event.sender.removeListener('destroyed', cancel)
    })
    jobs.set(key, { controller, result })
    return result
  })
  ipcMain.handle('oxlyc:audio:trim:cancel', (event, requestId: string) => {
    jobs.get(`${event.sender.id}:${requestId}`)?.controller.abort()
  })
}
