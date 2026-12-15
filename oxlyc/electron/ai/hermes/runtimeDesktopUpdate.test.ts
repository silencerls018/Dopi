import { afterEach, describe, expect, it, vi } from 'vitest'
import { setUiTextLocale } from '../../i18n/uiText'
import { desktopBuildLog } from './runtimeDesktopUpdate'

describe('Hermes desktop update diagnostics', () => {
  afterEach(() => setUiTextLocale('zh-CN'))

  it('shows only localized stages and keeps the actual failure above Vite output', () => {
    const progress = vi.fn()
    const log = desktopBuildLog(progress)
    log.consume('[dopi:hermes] dependencies')
    log.consume('Progress: resolved 965, reused 965, downloaded 0, added 965')
    log.consume('[dopi:hermes] webapp')
    log.consume('✓ built in 1m 45s')
    log.consume('[dopi:hermes] management')
    log.consume('throw new Error("Pinned Hermes custom model picker changed")')
    log.consume('\x1b[31mError: Pinned Hermes custom model picker changed\x1b[0m')
    log.consume('    at modelPickerEmbedSource (hermes-desktop-build.mjs:123:13)')
    for (let i = 0; i < 150; i++) {
      log.consume(`.build/.official-webapp-build-C5iSeY/product/assets/starmap-${i}.js   51.66 kB │ gzip: 21.71 kB`)
    }
    expect(progress.mock.calls.flat()).toEqual(['正在准备 Hermes 界面依赖…', '正在准备 Hermes 官方 BOT 页面…', '正在构建 Dopi 的 Hermes 管理页面…'])
    expect(log.failure(1)).toMatch(/^Error: Pinned Hermes custom model picker changed\n/)
    expect(log.failure(1)).toContain('at modelPickerEmbedSource')
    expect(log.failure(1)).not.toMatch(/gzip|starmap|Progress:/)
    expect(log.failure(1)).not.toContain('\x1b')
  })

  it('keeps the cause across noisy output and redacts sensitive arguments', () => {
    setUiTextLocale('en')
    const progress = vi.fn()
    const log = desktopBuildLog(progress)
    log.consume('[dopi:hermes] webapp')
    expect(progress).toHaveBeenCalledWith('Preparing the official Hermes BOT page…')
    expect(log.failure(7)).toBe('exit 7')
    log.consume('Error: EPERM token=private-token')
    for (let i = 0; i < 500; i++) log.consume('irrelevant build context')
    log.consume('Error: Hermes Desktop build step failed (exit 1)')
    expect(log.failure(1)).toMatch(/^Error: EPERM/)
    expect(log.failure(1)).not.toContain('private-token')
    expect(log.failure(1).length).toBeLessThan(8000)
  })
})
