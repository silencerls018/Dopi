import { afterEach, describe, expect, it, vi } from 'vitest'
import { canReconnectDoubao, reconnectDoubaoMedia } from './doubaoReconnect'

const image = { vendorKey: 'doubao-native-image', modelKey: 'doubao-native-image/seedream-5.5' }
const video = { vendorKey: 'doubao-native-video', modelKey: 'doubao-native-video/seedance-2.0-fast' }
const disconnected = '豆包本机连接不可用。请从豆包菜单或托盘完整退出，再点“启动豆包连接”；只关闭窗口可能仍在后台运行。'
const coldStart = '豆包兼容检测失败（运行参数）：Error: Doubao runtime parameters are not ready; open a chat and retry at <anonymous>:13:23 at <anonymous>:47:5'
const timedOut = '豆包聊天页尚未就绪。请在豆包打开聊天页后再验证，无需发送消息。'
const capabilities = [image, video].map(({ vendorKey, modelKey }) => ({
  vendorKey, enabled: true, available: true, models: [{ id: modelKey.split('/')[1] }], reason: '',
}))

function desktop() {
  const login = vi.fn().mockResolvedValue({ ok: true })
  const status = vi.fn().mockResolvedValue({ provider: 'doubao', capabilities })
  const run = vi.fn(), setEnabled = vi.fn()
  const events: string[] = []
  vi.stubGlobal('window', {
    oxlycDesktop: { nativeCanvas: { login }, nativeMedia: { status, setEnabled }, tasks: { run } },
    dispatchEvent: (e: Event) => events.push(e.type),
  })
  return { login, status, run, setEnabled, events }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Doubao desktop media reconnect', () => {
  it('does not offer to restart an unsupported desktop on a saved Mac node', () => {
    vi.stubGlobal('window', { oxlycDesktop: { platform: 'darwin' } })
    expect(canReconnectDoubao(disconnected, image)).toBe(false)
    expect(canReconnectDoubao(timedOut, video)).toBe(false)
  })

  it('recognizes both the initial and the subsequent offline errors without probing on render', () => {
    const api = desktop()
    for (const address of [image, video]) {
      expect(canReconnectDoubao("Error invoking remote method 'oxlyc:tasks:run': Error: " + disconnected, address)).toBe(true)
      expect(canReconnectDoubao('当前豆包账号未启用此模型，请验证豆包连接并重新选择模型。', address)).toBe(true)
      expect(canReconnectDoubao('请先在豆包客户端登录，再刷新检测。', address)).toBe(true)
      expect(canReconnectDoubao(coldStart, address)).toBe(true)
      expect(canReconnectDoubao(timedOut, address)).toBe(true)
      expect(canReconnectDoubao('豆包兼容检测失败（运行参数）：Runtime identity does not match Doubao', address)).toBe(false)
    }
    expect(api.login).not.toHaveBeenCalled()
    expect(api.status).not.toHaveBeenCalled()
  })

  it('does not offer desktop restart for other providers or unrelated errors', () => {
    expect(canReconnectDoubao(disconnected, { ...image, vendorKey: 'other' })).toBe(false)
    expect(canReconnectDoubao(disconnected, { ...image, modelKey: video.modelKey })).toBe(false)
    for (const raw of ['豆包参考图尚未就绪', '豆包额度不足', '豆包调试端点身份不匹配', '生成超时',
      disconnected + ' 请勿重复提交。', disconnected + ' (taskId=media-123)']) {
      expect(canReconnectDoubao(raw, image)).toBe(false)
    }
  })

  it('offers a read-only refresh when a menu or current account needs verification', async () => {
    const api = desktop()
    for (const reason of ['暂时无法读取豆包生成选项，请稍后刷新。', '豆包账号验证超时，请稍后刷新。',
      '豆包账号已切换，任务未提交。请确认账号后再生成。', '豆包登录账号已变化，请刷新检测后重试；未复用原会话。']) {
      expect(canReconnectDoubao(reason, video)).toBe(true)
      expect(canReconnectDoubao(reason + ' 请勿重复提交。', video)).toBe(false)
    }
    await reconnectDoubaoMedia({ ...video, verifyOnly: true })
    expect(api.login).not.toHaveBeenCalled()
    expect(api.status).toHaveBeenCalledExactlyOnceWith('doubao', true)
    expect(api.run).not.toHaveBeenCalled()
    expect(api.setEnabled).not.toHaveBeenCalled()
  })

  it('shares one launch and refresh between simultaneous nodes without touching generation or preferences', async () => {
    const api = desktop()
    await Promise.all([image, video, image].map(reconnectDoubaoMedia))
    expect(api.login).toHaveBeenCalledExactlyOnceWith('doubao')
    expect(api.status).toHaveBeenCalledExactlyOnceWith('doubao', true)
    expect(api.events).toEqual(['oxlyc-models-refresh', 'oxlyc-model-catalog-changed'])
    expect(api.run).not.toHaveBeenCalled()
    expect(api.setEnabled).not.toHaveBeenCalled()
  })

  it.each(['no Doubao chat page found', coldStart])('only rechecks discovery while loading (%s)', async reason => {
    vi.useFakeTimers()
    const api = desktop()
    api.status.mockResolvedValueOnce({ capabilities: [{ available: false, reason }] })
    const result = reconnectDoubaoMedia(video)
    await vi.runAllTimersAsync()
    await result
    expect(api.status).toHaveBeenCalledTimes(2)
    expect(api.login).toHaveBeenCalledTimes(1)
    expect(api.run).not.toHaveBeenCalled()
  })

  it('does not repeat the bridge wait on timeout and lets the user verify again', async () => {
    const api = desktop()
    api.status.mockResolvedValueOnce({ capabilities: [{ ...capabilities[0], available: false, reason: timedOut }] })
    await expect(reconnectDoubaoMedia(image)).rejects.toThrow(timedOut)
    expect(api.status).toHaveBeenCalledTimes(1)
    await reconnectDoubaoMedia(image)
    expect(api.status).toHaveBeenCalledTimes(2)
    expect(api.run).not.toHaveBeenCalled()
  })

  it('preserves the rejected identity, releases the lock, and allows a fresh manual attempt', async () => {
    const api = desktop()
    api.login.mockResolvedValueOnce({ ok: false, error: '豆包调试端点身份不匹配' })
    await expect(reconnectDoubaoMedia(image)).rejects.toThrow('身份不匹配')
    expect(api.status).not.toHaveBeenCalled()
    expect(api.events).toEqual([])
    await reconnectDoubaoMedia(image)
    expect(api.login).toHaveBeenCalledTimes(2)
  })

  it.each([{ enabled: false }, { models: [] }, { available: false, reason: '请先在豆包客户端登录' }])(
    'does not claim the selected image model is ready for %o', async unavailable => {
      const api = desktop()
      api.status.mockResolvedValueOnce({ capabilities: [{ ...capabilities[0], ...unavailable }, capabilities[1]] })
      await expect(reconnectDoubaoMedia(image)).rejects.toThrow()
      expect(api.status).toHaveBeenCalledTimes(1)
      expect(api.run).not.toHaveBeenCalled()
      expect(api.setEnabled).not.toHaveBeenCalled()
    })
})
