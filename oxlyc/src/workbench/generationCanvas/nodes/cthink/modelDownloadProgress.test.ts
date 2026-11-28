import { describe, expect, it } from 'vitest'
import { modelDownloadProgress } from './modelDownloadProgress'

describe('native model download progress', () => {
  it('uses the backend 0–100 percentage and prefers transferred bytes when available', () => {
    expect(modelDownloadProgress({ download_status: { percent: 0.5 } }).percent).toBe(0.5)
    expect(modelDownloadProgress({ size: 1000, download_status: { current: 350, percent: 12 } }).percent).toBe(35)
    expect(modelDownloadProgress({ download_status: { percent: 120 } }).percent).toBe(100)
  })
  it('allows retry for failures and stopped downloads while distinguishing queued work', () => {
    expect(modelDownloadProgress({ download_status: { error: 'connection lost', percent: 30 } })).toMatchObject({
      active: false,
      error: 'connection lost',
    })
    expect(modelDownloadProgress({ download_status: { cancelled: true } }).active).toBe(false)
    expect(modelDownloadProgress({ download_status: { percent: 0, current: 0 } }).active).toBe(true)
    expect(modelDownloadProgress({}).active).toBe(false)
  })
})
