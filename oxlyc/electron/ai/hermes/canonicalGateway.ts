import type { ChildProcess } from 'node:child_process';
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
const TICKET = `import sys,json,pathlib,time
from hermes_cli.gateway_runtime import discover_gateway_endpoint
from hermes_cli.gateway_client import _session_ticket,gateway_ws_target
home=pathlib.Path(sys.argv[1]).resolve()
d=discover_gateway_endpoint(home,timeout=5)
deadline=time.monotonic()+60
while d.state=='starting' and time.monotonic()<deadline:
 time.sleep(0.25)
 d=discover_gateway_endpoint(home,timeout=5)
if d.state!='ready' or d.endpoint is None: raise RuntimeError('Project gateway is not ready: '+d.state)
ticket=_session_ticket(home,d.endpoint,scope='host')
url,protocols=gateway_ws_target(d.endpoint,ticket)
print(json.dumps({'url':url,'protocols':protocols}))
`;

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

  constructor(private readonly python: string, private readonly home: string, private readonly profile: string,
    private readonly env: NodeJS.ProcessEnv, onEvent: (event: DesktopGatewayEvent) => void,
    private readonly beforeRequest?: (method: string) => void) {
    // Emitted beside this module by build-hermes-gateway.mjs, from the pinned official sources.
    const { HermesGateway } = require('./officialGateway.cjs') as { HermesGateway: new () => OfficialClient };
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
      const discovery = execHermesPython(this.python, ['-X', 'utf8', '-c', TICKET, this.home],
        { env: this.env, signal: this.discoveryAbort.signal, windowsHide: true, timeout: 75_000, maxBuffer: 128 * 1024 });
      this.discoveryChild = discovery.child;
      const { stdout } = await discovery.finally(() => {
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
