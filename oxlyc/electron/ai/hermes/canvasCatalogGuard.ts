import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const canvasCatalogUnavailableMessage = '画布工具尚未加载，本轮没有执行画布操作。请点击“重发原消息”重试。'
export const canvasConnectionStoppedMessage = '画布助手的本轮请求已停止或过期。请先查看执行记录，再继续未完成的操作。'
const canvasToolsPausedMessage = '画布工具可连接，但连续多次调用被拒绝，Hermes 已暂时停用该工具服务。请先查看执行记录，再继续未完成的操作。'

function readPausedMessage(receipt: string): string {
  try {
    const { calls, seconds, cause } = JSON.parse(fs.readFileSync(receipt, 'utf8'))
    if (!Number.isInteger(calls) || calls < 1 || calls > 9999 ||
        !Number.isInteger(seconds) || seconds < 0 || seconds > 999999) return canvasToolsPausedMessage
    const detail = cause === 'video_locked_or_pending' ? '本轮有视频节点因锁定或任务未完成而无法同步站位文字。' : ''
    return '画布工具可连接，但连续 ' + calls + ' 次调用被拒绝，Hermes 已暂停调用约 ' + seconds + ' 秒。' +
      detail + '请先查看执行记录，再继续未完成的操作。'
  } catch {
    return canvasToolsPausedMessage
  }
}

export class CanvasCatalogUnavailableError extends Error {
  constructor() { super(canvasCatalogUnavailableMessage) }
}

/** Replay only a locally attested pre-provider refusal, with the original turn and its attachments. */
export async function withCanvasCatalogRecovery<T>(run: () => Promise<T>, reload: (() => Promise<boolean>) | undefined, signal: AbortSignal): Promise<T> {
  try { return await run() }
  catch (error) {
    if (!(error instanceof CanvasCatalogUnavailableError) || !reload) throw error
    signal.throwIfAborted()
    if (!await reload().catch(() => false)) throw error
    signal.throwIfAborted()
    return run()
  }
}

/** Only the local pre-provider middleware can leave this per-attempt receipt. */
export function canvasCatalogGuard(profileHome: string, server: string, tool: string) {
  const nonce = crypto.randomUUID()
  const receipt = path.join(profileHome, `.dopi-missing-catalog-${nonce}`)
  const stopped = path.join(profileHome, `.dopi-canvas-stopped-${nonce}`)
  const paused = path.join(profileHome, `.dopi-canvas-paused-${nonce}`)
  return {
    instruction: `[Dopi canvas tools ${nonce} mcp__${server}__${tool}]`,
    hasLocalFailure: () => fs.existsSync(receipt) || fs.existsSync(stopped) || fs.existsSync(paused),
    verify(text: string, receivedActivity: boolean) {
      // Some operations in this run may already have succeeded. Never replay the run.
      if (fs.existsSync(stopped)) throw new Error(canvasConnectionStoppedMessage)
      if (fs.existsSync(paused)) throw new Error(readPausedMessage(paused))
      if (text.trim() !== canvasCatalogUnavailableMessage) return
      if (!receivedActivity && fs.existsSync(receipt)) throw new CanvasCatalogUnavailableError()
      // A provider's own reply must never authorize an automatic replay.
      throw new Error(canvasCatalogUnavailableMessage)
    },
    dispose() {
      fs.rmSync(receipt, { force: true })
      fs.rmSync(stopped, { force: true })
      fs.rmSync(paused, { force: true })
    },
  }
}
