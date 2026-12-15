import { afterEach, describe, expect, it, vi } from 'vitest';
const sockets = vi.hoisted(() => [] as Array<{ send: ReturnType<typeof vi.fn>; dispatchEvent: (event: Event) => boolean; readyState: number }>);
const handshake = vi.hoisted(() => ({ autoReply: true }));
vi.mock('undici', () => ({ WebSocket: class extends EventTarget {
  static OPEN = 1;
  readyState = 0;
  send = vi.fn((raw: string) => {
    const sent = JSON.parse(raw);
    if (sent.method === 'client.capabilities' && handshake.autoReply) queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ id: sent.id, result: { server_requests: ['approval', 'clarify'] } }),
    })));
  });
  constructor() { super(); sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
} }));
import { DesktopRpc } from './desktopRpc';
const frame = (value: unknown) => new MessageEvent('message', { data: JSON.stringify(value) });
const requests = (socket = sockets[0]) => socket.send.mock.calls.map(call => JSON.parse(call[0] as string));
afterEach(() => { sockets.length = 0; handshake.autoReply = true; vi.useRealTimers(); });

describe('Desktop RPC transport', () => {
  it('rechecks task admission after an in-flight connection handshake', async () => {
    handshake.autoReply = false;
    let updating = false;
    const rpc = new DesktopRpc('ws://localhost', vi.fn(), method => {
      if (updating && method !== 'session.active_list') throw new Error('update in progress');
    });
    const pending = rpc.request('session.submit', { text: 'must not be sent' }).catch(error => error);
    try {
      await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('client.capabilities'));
      updating = true;
      sockets[0].dispatchEvent(frame({ id: requests()[0].id, result: {} }));
      expect(await pending).toMatchObject({ message: 'update in progress' });
      expect(requests().map(item => item.method)).toEqual(['client.capabilities']);
    } finally { rpc.close(); }
  });

  it('shares a slow catalog wire request after a caller timeout but never merges mutations', async () => {
    vi.useFakeTimers();
    const rpc = new DesktopRpc('ws://localhost', vi.fn());
    const first = rpc.request('model.options', { profile: 'a' }, 1000).catch(error => error);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await first).toMatchObject({ message: expect.stringContaining('read timed out') });
    const next = rpc.request('model.options', { profile: 'a' }, 30_000);
    await vi.advanceTimersByTimeAsync(0);
    const sent = requests().filter(value => value.method === 'model.options');
    expect(sent).toHaveLength(1);
    sockets[0].dispatchEvent(frame({ id: sent[0].id, result: { providers: [] } }));
    await expect(next).resolves.toEqual({ providers: [] });
    const mutations = [rpc.request('config.set', { key: 'model', value: 'a' }), rpc.request('config.set', { key: 'model', value: 'a' })];
    await vi.advanceTimersByTimeAsync(0);
    const writes = requests().filter(value => value.method === 'config.set');
    expect(writes).toHaveLength(2);
    for (const write of writes) sockets[0].dispatchEvent(frame({ id: write.id, result: { ok: true } }));
    await Promise.all(mutations); rpc.close();
  });
  it('preserves structured connector errors for the native recovery UI', async () => {
    const rpc = new DesktopRpc('ws://localhost', vi.fn());
    const pending = rpc.request('connectors.policy.set', {}).catch(error => error);
    await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('connectors.policy.set'));
    sockets[0].dispatchEvent(frame({ id: requests().at(-1).id, error: { message: 'Revision changed', code: 4090, data: { reason: 'revision_conflict' } } }));
    expect(await pending).toMatchObject({ code: 4090, data: { reason: 'revision_conflict' } });
    rpc.close();
  });
  it('holds concurrent session requests until capability negotiation finishes', async () => {
    handshake.autoReply = false;
    const rpc = new DesktopRpc('ws://localhost', vi.fn());
    expect(rpc.isConnected()).toBe(false);
    const first = rpc.request('session.resume', { session_id: 's' });
    await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('client.capabilities'));
    expect(rpc.isConnected()).toBe(false);
    const second = rpc.request('session.list', {});
    await Promise.resolve();
    expect(requests().map(request => request.method)).toEqual(['client.capabilities']);
    sockets[0].dispatchEvent(frame({ id: requests()[0].id, result: { server_requests: ['approval'] } }));
    await vi.waitFor(() => expect(requests()).toHaveLength(3));
    for (const sent of requests().slice(1)) sockets[0].dispatchEvent(frame({ id: sent.id, result: {} }));
    await Promise.all([first, second]);
    expect(rpc.isConnected()).toBe(true);
    rpc.close();
    expect(rpc.isConnected()).toBe(false);
  });
  it('retains one socket, routes IDs, and forwards gateway events', async () => {
    const onEvent = vi.fn();
    const rpc = new DesktopRpc('ws://localhost/api/ws?token=private', onEvent);
    const first = rpc.request('session.create', {});
    await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('session.create'));
    expect(requests()[0]).toMatchObject({ method: 'client.capabilities', params: { server_requests: true } });
    const sent = requests().at(-1);
    sockets[0].dispatchEvent(frame({ id: sent.id, result: { session_id: 's' } }));
    expect(await first).toEqual({ session_id: 's' });
    const second = rpc.request('session.resume', { session_id: 's' });
    await vi.waitFor(() => expect(sockets[0].send).toHaveBeenCalledTimes(3));
    const next = requests().at(-1);
    sockets[0].dispatchEvent(frame({ method: 'event', params: { type: 'message.complete', session_id: 's' } }));
    sockets[0].dispatchEvent(frame({ id: next.id, result: { session_id: 's' } }));
    expect(await second).toEqual({ session_id: 's' });
    expect(sockets).toHaveLength(1);
    expect(onEvent).toHaveBeenCalledWith({ type: 'message.complete', session_id: 's' });
    rpc.close();
  });
  it('rejects ambiguous interrupted mutations without resending or leaking credentials', async () => {
    const rpc = new DesktopRpc('ws://localhost?token=private', vi.fn());
    const pending = rpc.request('prompt.submit', {}).catch(error => error);
    await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('prompt.submit'));
    sockets[0].dispatchEvent(new Event('close'));
    const cause = await pending;
    expect(cause).toMatchObject({ message: expect.stringContaining('inspect the saved conversation') });
    expect(cause).toMatchObject({ message: expect.not.stringContaining('private') });
    expect(requests().filter(request => request.method === 'prompt.submit')).toHaveLength(1);
    rpc.close();
    await expect(rpc.request('session.create', {})).rejects.toThrow('stopped');
  });
  it('forwards native approval and clarify server requests instead of discarding them as RPC replies', async () => {
    const onEvent = vi.fn();
    const rpc = new DesktopRpc('ws://localhost', onEvent);
    const pending = rpc.request('session.resume', { session_id: 's' });
    await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('session.resume'));
    sockets[0].dispatchEvent(frame({ jsonrpc: '2.0', id: 'approval-1', method: 'approval', params: { session_id: 's', command: 'example' } }));
    expect(onEvent).toHaveBeenCalledWith({ type: 'server.request', session_id: 's', payload: { id: 'approval-1', method: 'approval', params: { session_id: 's', command: 'example' } } });
    const sent = requests().at(-1);
    sockets[0].dispatchEvent(frame({ id: sent.id, result: {} }));
    await pending;
    rpc.close();
  });
  it('advertises again after reconnecting before attaching a session', async () => {
    const rpc = new DesktopRpc('ws://localhost', vi.fn());
    const first = rpc.request('session.resume', { session_id: 's' });
    await vi.waitFor(() => expect(requests().at(-1)?.method).toBe('session.resume'));
    sockets[0].dispatchEvent(frame({ id: requests().at(-1).id, result: {} }));
    await first;
    sockets[0].dispatchEvent(new Event('close'));
    const second = rpc.request('session.resume', { session_id: 's' });
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    await vi.waitFor(() => expect(requests(sockets[1]).at(-1)?.method).toBe('session.resume'));
    expect(requests(sockets[1])[0]).toMatchObject({ method: 'client.capabilities', params: { server_requests: true } });
    sockets[1].dispatchEvent(frame({ id: requests(sockets[1]).at(-1).id, result: {} }));
    await second; rpc.close();
  });
});
