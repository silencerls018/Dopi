import type { HermesClient } from './client';

type Receipt = { ok: boolean; error?: string };
type Selection = { messageId?: string; input: string };
type SteerEvent = { type: 'steer-ready'; ready: boolean } | { type: 'steer-pending'; input: string; messageIds: string[] };
const refused = (error: string): Receipt => ({ ok: false, error });
const expired = () => refused('当前 Hermes 任务已结束，请核对消息后再发送。');

/** Scoped to one gateway run, even when a profile recovery reuses the outer IPC session. */
export class HermesRunSteering {
  private readonly ending = new AbortController();
  private readonly requests = new Map<string, { input: string; promise: Promise<Receipt> }>();
  private readonly accepted: Selection[] = [];
  private inFlight = false;
  private returned = false;

  constructor(
    readonly runId: string,
    private readonly client: Pick<HermesClient, 'steerRun'>,
    private readonly signal: AbortSignal,
    private readonly emit: (event: SteerEvent) => void,
    private readonly onAccepted?: (input: string) => void,
  ) {
    emit({ type: 'steer-ready', ready: true });
  }

  send(input: string, messageId?: string): Promise<Receipt> {
    if (this.ending.signal.aborted || this.signal.aborted) return Promise.resolve(expired());
    const old = messageId && this.requests.get(messageId);
    if (old) return old.input === input ? old.promise : Promise.resolve(refused('补充消息已改变，请重新确认。'));
    if (this.inFlight) return Promise.resolve(refused('上一条补充消息尚未确认，请稍后再试。'));
    if (this.requests.size >= 100 || this.accepted.length >= 100) return Promise.resolve(refused('本轮补充消息过多，请等本轮结束。'));
    this.inFlight = true;
    const promise = this.submit({ messageId, input }).then(receipt => {
      if (!receipt.ok && messageId) this.requests.delete(messageId);
      return receipt;
    }).finally(() => { this.inFlight = false; });
    if (messageId) this.requests.set(messageId, { input, promise });
    return promise;
  }

  private async submit(selection: Selection): Promise<Receipt> {
    const timeout = new AbortController();
    const signal = AbortSignal.any([this.signal, this.ending.signal, timeout.signal]);
    const timer = setTimeout(() => timeout.abort(), 10_000);
    let aborted!: () => void;
    const cancellation = new Promise<never>((_, reject) => {
      aborted = () => reject(signal.reason);
      signal.addEventListener('abort', aborted, { once: true });
    });
    try {
      const receipt = await Promise.race([this.client.steerRun(this.runId, selection.input, signal), cancellation]);
      if (signal.aborted) return expired();
      if (receipt.runId !== this.runId || receipt.accepted !== true) return refused('Hermes 未确认接收本条消息，请核对后再发送。');
      this.accepted.push(selection);
      this.onAccepted?.(selection.input);
      return { ok: true };
    } catch {
      if (this.ending.signal.aborted || this.signal.aborted) return expired();
      return refused(timeout.signal.aborted ? '等待 Hermes 接收确认超时，请核对后再发送。' : 'Hermes 未确认接收本条消息，请核对后再发送。');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', aborted);
    }
  }

  close(runId: string, pending?: string): void {
    if (runId !== this.runId) return;
    if (!this.ending.signal.aborted) {
      this.ending.abort();
      this.emit({ type: 'steer-ready', ready: false });
    }
    if (!pending || this.returned) return;
    // The gateway drains a batch at each tool boundary. Its terminal pending_steer
    // joins only the undelivered suffix with newlines. Never split multiline user text.
    const ids: string[] = [];
    let suffix = pending;
    for (let i = this.accepted.length - 1; i >= 0; i--) {
      const { input, messageId } = this.accepted[i];
      if (messageId) ids.unshift(messageId);
      if (suffix === input) {
        this.returned = true;
        this.emit({ type: 'steer-pending', input: pending, messageIds: ids });
        return;
      }
      if (!suffix.endsWith('\n' + input)) break;
      suffix = suffix.slice(0, -input.length - 1);
    }
  }
}
