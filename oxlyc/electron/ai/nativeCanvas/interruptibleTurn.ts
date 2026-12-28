import type { NativeCanvasResult, NativeCanvasSteer } from '../../shared/nativeCanvas'
import type { NativeCanvasTurnInput } from './runtime'

type Followup = { text: string; accept(): void; reject(error: unknown): void }
type Run = (input: NativeCanvasTurnInput) => Promise<NativeCanvasResult>

/** For transports with no in-flight input, the explicit stop-and-send action waits
 * for native teardown, then submits the chosen message using the same saved session. */
export async function runInterruptibleTurn(run: Run, input: NativeCanvasTurnInput): Promise<NativeCanvasResult> {
  if (!input.onSteerReady) return run(input)
  if (input.scope || input.execution) return run({ ...input, onSteerReady: undefined })
  // Restart only on transports with a verified stop path. Never replay a previous
  // prompt's files, one-off instructions or targets when sending another message.
  const mayRestart = ['doubao', 'doubaocli', 'traedesktop', 'zcode'].includes(input.agent ?? '') &&
    !input.skills.length && !input.attachments?.length && !input.priorDocuments?.length &&
    !input.promptEdit && !input.chatDraft && !input.operationCanvasId && !input.scriptRouting &&
    !input.assetReference && !input.assetFeedbackCardId && (!input.assetFeedback || input.assetFeedback === 'inspect')
  let pending: Followup | undefined
  let prefix = ''
  try {
    for (;;) {
      input.signal.throwIfAborted()
      const interrupt = new AbortController()
      const signal = AbortSignal.any([input.signal, interrupt.signal])
      let active = true, advertised = false, emitted = ''
      const message = pending?.text ?? input.message
      const stopAndSend: NativeCanvasSteer = (_id, text) => {
        if (!active || signal.aborted || pending) return Promise.reject(new Error('本轮状态已变更，请重新选择消息'))
        return new Promise<void>((accept, reject) => {
          pending = { text, accept, reject }
          input.onSteerReady?.(null)
          interrupt.abort(new Error('已停止'))
        })
      }
      const submitted = () => {
        if (!active || signal.aborted) return
        pending?.accept()
        pending = undefined
        if (!advertised && mayRestart) {
          advertised = true
          input.onSteerReady?.(stopAndSend, 'interrupt')
        }
      }
      try {
        const result = await run({ ...input, signal, message, onPromptSubmitted: submitted,
          onSteerReady: steer => {
            if (!active || signal.aborted) return
            if (steer) advertised = true
            input.onSteerReady?.(steer)
          },
          onEvent: event => {
            if (!active || signal.aborted) return
            if (event.type === 'content-delta') emitted += event.delta
            input.onEvent(event)
          },
          onApproval: event => active && !signal.aborted ? input.onApproval(event) : Promise.resolve(false),
        })
        input.signal.throwIfAborted()
        if (!interrupt.signal.aborted) {
          if (pending) throw new Error('未收到新消息提交确认，请核对后重试')
          return { ...result, text: prefix + result.text }
        }
      } catch (error) {
        // Unknown stop outcomes must retain the queued message and the provider's recovery error.
        const stopped = error instanceof Error && (error === interrupt.signal.reason || error.message === '已停止'
          || error.name === 'AbortError' || ('doubaoStopped' in error && error.doubaoStopped === true))
        if (!interrupt.signal.aborted || input.signal.aborted || !stopped) throw error
      } finally {
        active = false
        if (advertised) input.onSteerReady?.(null)
      }
      prefix += emitted
    }
  } catch (error) {
    pending?.reject(error)
    throw error
  }
}
