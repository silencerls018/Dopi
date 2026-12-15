import type { ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { execHermesPython } from './portableRuntimeProcess';
import type { DesktopGatewayEvent } from './desktopRpc';
import { SharedRead } from './sharedRead';

type ServerRequest = { id: string; method: string; params: Record<string, unknown>; respond: (result: Record<string, unknown>) => void };
type OfficialClient = {
  connect(url: string): Promise<void>;
  close(): void;
  readonly connectionState: string;
  request(method: string, params: Record<string, unknown>, timeout?: number): Promise<unknown>;
  onEvent(callback: (event: DesktopGatewayEvent) => void): () => void;
  onState(callback: (state: string) => void): () => void;
  onRequest(callback: (request: ServerRequest) => boolean): () => void;
};

// Discovery and Windows SID-checked ticket minting stay inside the installed runtime.
// A host grant is official Desktop policy: it seats sibling profiles in one group.
export const HERMES_GATEWAY_STILL_STARTING = 'HERMES_GATEWAY_STILL_STARTING';
const TICKET = `import sys,json,pathlib,time
from hermes_cli.gateway_runtime import discover_gateway_endpoint
from hermes_cli.gateway_client import _session_ticket,gateway_ws_target
home=pathlib.Path(sys.argv[1]).resolve()
deadline=time.monotonic()+float(sys.argv[2])/1000
d=discover_gateway_endpoint(home,timeout=5)
while d.state=='starting':
 time.sleep(min(0.25,max(0,deadline-time.monotonic())))
 remaining=deadline-time.monotonic()
 if remaining<=0:
  print('${HERMES_GATEWAY_STILL_STARTING}',file=sys.stderr)
  sys.exit(75)
 d=discover_gateway_endpoint(home,timeout=min(5,remaining))
if d.state!='ready' or d.endpoint is None: raise RuntimeError('Project gateway is not ready: '+d.state)
ticket=_session_ticket(home,d.endpoint,scope='host')
url,protocols=gateway_ws_target(d.endpoint,ticket)
print(json.dumps({'url':url,'protocols':protocols}))
`;

export function startGatewayDiscovery(python: string, home: string, env: NodeJS.ProcessEnv,
  signal: AbortSignal, timeoutMs: number) {
  const discovery = execHermesPython(python, ['-X', 'utf8', '-c', TICKET, home, String(timeoutMs)],
    { env, signal, windowsHide: true, timeout: timeoutMs + 15_000, maxBuffer: 128 * 1024 });
  const result = discovery.catch((error: unknown) => {
    signal.throwIfAborted();
    // Check stderr itself: execFile also includes the Python source in error.message.
    if (error instanceof Error && 'code' in error && error.code === 75
      && 'stderr' in error && typeof error.stderr === 'string'
      && error.stderr.trimEnd().split(/\r?\n/u).at(-1) === HERMES_GATEWAY_STILL_STARTING) {
      throw Object.assign(new Error('Hermes 网关在启动等待期结束时仍未就绪。'), { code: HERMES_GATEWAY_STILL_STARTING, cause: error });
    }
    throw error;
  });
  return { child: discovery.child, result };
}

/** Only transport plumbing; session admission, replay, controls and notifications are upstream. */
export class CanonicalGateway {
  private readonly client: OfficialClient;
  private opening?: Promise<void>;
  private stopped = false;
  private discoveryChild?: ChildProcess;
  private readonly discoveryAbort = new AbortController();

  hasRunningProcess(): boolean {
    return Boolean(this.discoveryChild?.pid && this.discoveryChild.exitCode === null && this.discoveryChild.signalCode === null);
  }
  private readonly reads = new SharedRead();
  private readonly requests = new Map<string, ServerRequest>();

  constructor(private readonly python: string, private readonly home: string,
    private readonly env: NodeJS.ProcessEnv, onEvent: (event: DesktopGatewayEvent) => void,
    private readonly beforeRequest?: (method: string) => void,
    private readonly discoveryTimeoutMs = 120_000) {
    // Emitted beside this module by build-hermes-gateway.mjs, from the pinned official sources.
    const { HermesGateway } = createRequire(__filename)('./officialGateway.cjs') as { HermesGateway: new () => OfficialClient };
    this.client = new HermesGateway();
    this.client.onEvent(onEvent);
    this.client.onState(state => onEvent({ type: 'oxlyc.connection-state', payload: { state } }));
    this.client.onRequest(request => {
      this.requests.set(String(request.id), request);
      onEvent({ type: 'server.request', session_id: String(request.params.session_id || ''),
        payload: { id: String(request.id), method: request.method, params: request.params } });
      return true;
    });
  }

  private async open(): Promise<void> {
    if (this.stopped) throw new Error('Hermes gateway client stopped');
    if (this.opening) return this.opening;
    if (this.client.connectionState === 'open') return;
    this.opening = (async () => {
      const discovery = startGatewayDiscovery(this.python, this.home, this.env,
        this.discoveryAbort.signal, this.discoveryTimeoutMs);
      this.discoveryChild = discovery.child;
      const { stdout } = await discovery.result.finally(() => {
        if (this.discoveryChild === discovery.child) this.discoveryChild = undefined;
      });
      if (this.stopped) throw new Error('Hermes gateway client stopped');
      const dial = JSON.parse(stdout) as { url: string; protocols: string[] };
      const target = new URL(dial.url);
      if (target.protocol !== 'ws:' || target.hostname !== '127.0.0.1' || target.pathname !== '/api/ws') throw new Error('Invalid local Hermes gateway endpoint');
      const ticket = dial.protocols.find(value => value.startsWith('hermes-gateway-ticket.'))?.slice('hermes-gateway-ticket.'.length);
      if (!ticket) throw new Error('Official Hermes gateway ticket is missing');
      // HermesGateway removes the ticket from this private URL before opening the socket.
      target.searchParams.set('native_dial', '1');
      target.searchParams.set('ticket', ticket);
      this.requests.clear();
      await this.client.connect(target.toString());
    })().finally(() => { this.opening = undefined; });
    return this.opening;
  }

  async request(method: string, params: Record<string, unknown>, timeout?: number): Promise<unknown> {
    await this.open();
    this.beforeRequest?.(method);
    if (method === 'request.answer') {
      const request = this.requests.get(String(params.id));
      if (!request || (params.session_id && request.params.session_id !== params.session_id)) throw new Error('Hermes request is stale or belongs to another session');
      request.respond((params.result || {}) as Record<string, unknown>);
      this.requests.delete(String(params.id));
      return { ok: true };
    }
    // The official ticket already binds this socket to its launch profile.
    // Preserve explicit sibling routes, but do not add keys to closed contracts
    // such as image.generate (including its read-only capability probe).
    if (method === 'session.list') return this.reads.run(method, params, timeout ?? 30_000,
      wireTimeout => this.client.request(method, params, wireTimeout));
    return this.client.request(method, params, timeout);
  }

  close(): void { this.stopped = true; this.discoveryAbort.abort(); this.requests.clear(); this.client.close(); }
}
