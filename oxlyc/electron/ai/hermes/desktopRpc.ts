import { WebSocket } from 'undici';
import { SharedRead } from './sharedRead';

export type DesktopGatewayEvent = { type: string; session_id?: string; payload?: unknown; [key: string]: unknown };

/** One durable Desktop socket per profile. Never retry a mutation after an ambiguous disconnect. */
export class DesktopRpc {
  private socket?: WebSocket;
  private opening?: Promise<void>;
  private serial = 0;
  private stopped = false;
  private readonly reads = new SharedRead();
  private pending = new Map<string, { method: string; resolve: (value: unknown) => void; reject: (cause: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly url: string, private readonly onEvent: (event: DesktopGatewayEvent) => void,
    private readonly beforeRequest?: (method: string) => void) {}

  isConnected(): boolean {
    return !this.stopped && !this.opening && this.socket?.readyState === WebSocket.OPEN;
  }

  private open(): Promise<void> {
    if (this.stopped) return Promise.reject(new Error('Hermes Desktop socket stopped'));
    if (this.opening) return this.opening;
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    const socket = new WebSocket(this.url);
    this.socket = socket;
    this.opening = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { socket.close(); reject(new Error('Hermes Desktop socket connection timed out')); }, 30_000);
      socket.addEventListener('open', () => {
        // Hermes refuses approvals/clarifications from clients that never advertise
        // support. Complete this handshake before attaching or submitting a session.
        void this.sendConnected(socket, 'client.capabilities', { server_requests: true }, 10_000)
          .then(() => { clearTimeout(timer); resolve(); }, error => {
            clearTimeout(timer); reject(error); socket.close();
          });
      }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Hermes Desktop socket connection failed')); }, { once: true });
      socket.addEventListener('close', (event) => {
        clearTimeout(timer);
        reject(new Error('Hermes Desktop socket closed'));
        if (this.socket !== socket) return;
        this.socket = undefined;
        for (const entry of this.pending.values()) {
          clearTimeout(entry.timer);
          entry.reject(new Error(`Hermes connection lost (close ${event.code}); inspect the saved conversation before retrying`));
        }
        this.pending.clear();
      });
      socket.addEventListener('message', (event) => {
        if (typeof event.data !== 'string') return;
        for (const line of event.data.split('\n').filter(Boolean)) {
          let frame: { id?: string; method?: string; params?: DesktopGatewayEvent; error?: { message?: string; code?: number; data?: unknown }; result?: unknown };
          try { frame = JSON.parse(line); } catch { continue; }
          if (frame.method === 'event' && frame.params?.type) this.onEvent(frame.params);
          else if (frame.method && frame.id != null) {
            this.onEvent({ type: 'server.request', session_id: typeof frame.params?.session_id === 'string' ? frame.params.session_id : undefined,
              payload: { id: String(frame.id), method: frame.method, params: frame.params || {} } });
          }
          else if (frame.id != null) {
            const entry = this.pending.get(String(frame.id));
            if (!entry) continue;
            this.pending.delete(String(frame.id));
            clearTimeout(entry.timer);
            if (frame.error) entry.reject(Object.assign(new Error(`Hermes ${entry.method}: ${frame.error.message || 'RPC failed'}`), { code: frame.error.code, data: frame.error.data }));
            else entry.resolve(frame.result);
          }
        }
      });
    }).finally(() => { this.opening = undefined; });
    return this.opening;
  }

  async request(method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<unknown> {
    await this.open();
    this.beforeRequest?.(method);
    if (method === 'model.options') return this.reads.run(method, params, timeoutMs,
      wireTimeout => this.sendConnected(this.socket!, method, params, wireTimeout));
    return this.sendConnected(this.socket!, method, params, timeoutMs);
  }

  private sendConnected(socket: WebSocket, method: string, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    const id = `oxlyc-desktop-${++this.serial}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Hermes ${method} timed out; the operation may still be running`)); }, Math.min(120_000, Math.max(1_000, timeoutMs)));
      this.pending.set(id, { method, resolve, reject, timer });
      try { socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })); }
      catch { clearTimeout(timer); this.pending.delete(id); reject(new Error('Hermes Desktop socket is unavailable')); }
    });
  }

  close(): void {
    this.stopped = true;
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('Hermes Desktop socket stopped')); }
    this.pending.clear();
    this.socket?.close();
  }
}
