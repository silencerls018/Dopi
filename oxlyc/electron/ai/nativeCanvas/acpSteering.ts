import type { NativeCanvasSteer } from '../../shared/nativeCanvas';
import type { NativeCanvasTurnInput } from './runtime';

/** A write to ACP stdin is not an admission receipt. Advertise only after the
 * active session starts work, before the host considers a stop-and-send action. */
export function acpSteering(input: NativeCanvasTurnInput, signal: AbortSignal) {
  let send: NativeCanvasSteer | undefined, started = false, closed = false;
  const pending = new Set<Promise<void>>();
  const steer: NativeCanvasSteer = (messageId, text) => {
    if (closed || signal.aborted || !send) return Promise.reject(new Error('本轮已结束，消息仍保留在队列中'));
    const delivery = send(messageId, text);
    let timer: NodeJS.Timeout | undefined;
    const request = Promise.race([delivery, new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // Transport may already have submitted the message. Don't issue another
        // request against this turn while that delivery is uncertain.
        close();
        reject(new Error('追加确认超时，请核对当前回复。本轮不再追加。'));
      }, 30_000);
    })]).finally(() => clearTimeout(timer));
    pending.add(request);
    const settled = () => pending.delete(request);
    void request.then(settled, settled);
    return request;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    input.onSteerReady?.(null);
  };
  return {
    configure(handler: NativeCanvasSteer) { send = handler; },
    started() {
      if (started || closed || signal.aborted) return;
      started = true;
      if (send) input.onSteerReady?.(steer);
      input.onPromptSubmitted?.();
    },
    close,
    async finish() {
      close();
      if (!pending.size || signal.aborted) return;
      // A final prompt response can race the steering reply on the same pipe.
      // Allow late receipts, then let RPC teardown reject unanswered requests.
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([Promise.allSettled(pending), new Promise<void>(resolve => { timer = setTimeout(resolve, 3000); })]);
      } finally { clearTimeout(timer); }
    },
  };
}
