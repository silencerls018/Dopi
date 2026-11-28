import { expect, it, vi } from 'vitest';
import { BotModelSync, serializeBotModelChange } from './botModelSync';

const route = { home: '/project-a', profile: 'director' };
const old = { model: 'old', provider: 'custom:old' };
const next = { model: 'new', provider: 'custom:new' };
it('keeps the actual model through refresh and applies a deferred switch only on the next turn', async () => {
  let info = { ...old, running: true, turn_started_at: 100 };
  const rpc = vi.fn(async (_route, method) => method === 'config.set' ? { deferred: true } : { info });
  const sync = new BotModelSync(rpc);
  await sync.reconcile(route, 'session', { ...next, selectionId: 'global:1' });
  expect(sync.status(route, 'session')).toMatchObject({ actual: old, pending: next });
  // Hermes reports the pending pick as the model even while the old turn still streams.
  info = { ...next, running: false, turn_started_at: 100 };
  expect(sync.event(route, { type: 'session.info', session_id: 'session', payload: info })).toMatchObject({ payload: { ...old, modelSync: { pending: next } } });
  await sync.reconcile(route, 'session', { ...next, selectionId: 'global:1' }, info);
  expect(rpc.mock.calls.filter(row => row[1] === 'config.set')).toHaveLength(1);
  expect(sync.decorate(route, 'session', info)).toMatchObject(old);
  sync.event(route, { type: 'message.start', session_id: 'session' });
  expect(sync.status(route, 'session')).toMatchObject({ actual: old, pending: next });
  info = { ...next, running: true, turn_started_at: 101 };
  sync.event(route, { type: 'session.info', session_id: 'session', payload: info });
  expect(sync.status(route, 'session')).toEqual({ actual: next, selectionId: 'global:1' });
});
it('reports a failed next-turn adoption instead of presenting the chosen model as running', async () => {
  const sync = new BotModelSync(async (_route, method) => method === 'config.set' ? { deferred: true } : { info: { ...old, running: true, turn_started_at: 1 } });
  await sync.reconcile(route, 's', { ...next, selectionId: 'global:2' });
  sync.event(route, { type: 'session.info', session_id: 's', payload: { ...old, running: true, turn_started_at: 2 } });
  expect(sync.status(route, 's')).toMatchObject({ actual: old, error: expect.stringContaining('未生效') });
});
it('keeps pending state isolated by home, profile and session, including later picks in the same turn', async () => {
  const sync = new BotModelSync(async (_route, method) => method === 'config.set' ? { deferred: true } : { info: { ...next, running: true } });
  await sync.switch(route, 's', old, 'local:1');
  await sync.switch(route, 's', { model: 'third', provider: 'custom:third' }, 'global:2');
  expect(sync.status(route, 's')).toMatchObject({ actual: next, pending: { model: 'third' } });
  expect(sync.status({ ...route, home: '/project-b' }, 's')).toBeUndefined();
  expect(sync.status(route, 'another')).toBeUndefined();
});
it('does not record a rejected or unconfirmed switch as applied', async () => {
  const rpc = vi.fn(async (_route, method) => method === 'config.set' ? { confirm_required: true } : { info: old });
  const sync = new BotModelSync(rpc);
  expect(await sync.switch(route, 's', next, 'manual')).toEqual({ confirm_required: true });
  expect(sync.status(route, 's')).toBeUndefined();
  rpc.mockImplementation(async (_route, method) => { if (method === 'config.set') throw new Error('unavailable'); return { info: old }; });
  await expect(sync.reconcile(route, 's', { ...next, selectionId: 'global:3' })).rejects.toThrow('unavailable');
  expect(sync.status(route, 's')).toMatchObject({ actual: old, error: 'unavailable' });
});
it('waits for a lazy build before switching and never interrupts or submits a message', async () => {
  let built = false;
  const rpc = vi.fn(async (_route, method) => {
    if (method === 'process.list') { built = true; return {}; }
    if (method === 'config.set') { expect(built).toBe(true); return {}; }
    return { info: { ...old, lazy: !built } };
  });
  const sync = new BotModelSync(rpc);
  await sync.reconcile(route, 's', { ...next, selectionId: 'global:4' });
  expect(rpc.mock.calls.map(row => row[1])).toEqual(['session.activate', 'process.list', 'session.activate', 'config.set']);
});
it('serializes global then local then global actions even when the first network request is slow', async () => {
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const a = serializeBotModelChange(async () => { order.push('global-start'); await gate; order.push('global-finish'); });
  const b = serializeBotModelChange(async () => { order.push('local'); });
  const c = serializeBotModelChange(async () => { order.push('global-latest'); });
  await Promise.resolve(); expect(order).toEqual(['global-start']);
  release(); await Promise.all([a, b, c]);
  expect(order).toEqual(['global-start', 'global-finish', 'local', 'global-latest']);
});
it('switches a canonical lazy session through the official client without polling an agent build', async () => {
  const rpc = vi.fn(async (_route, method) => {
    if (method === 'process.list') throw new Error('Canonical reads never build agents');
    return method === 'session.model' ? {} : { info: { ...old, lazy: true, desktop_protocol: 'hermes-gateway-v1' } };
  });
  const sync = new BotModelSync(rpc);
  await sync.reconcile(route, 'cold', { ...next, selectionId: 'canonical' });
  expect(rpc.mock.calls.map(row => row[1])).toEqual(['session.activate', 'session.model']);
  expect(sync.status(route, 'cold')).toMatchObject({ actual: next });
});
it('restores an aligned canonical model and effort without writing to its conversation', async () => {
  const rpc = vi.fn(async () => { throw new Error('Already aligned snapshot must not mutate'); });
  const sync = new BotModelSync(rpc);
  await sync.reconcile(route, 'cold', { ...old, reasoningEffort: 'low', selectionId: 'saved' },
    { ...old, reasoning_effort: 'low', lazy: true, desktop_protocol: 'hermes-gateway-v1' });
  expect(rpc).not.toHaveBeenCalled();
  expect(sync.status(route, 'cold')).toEqual({ actual: { ...old, reasoningEffort: 'low' }, selectionId: 'saved' });
});
it('carries canonical reasoning in the same pick and reuses the native confirmation token only after confirmation', async () => {
  const rpc = vi.fn(async (_route, method, params) => method === 'session.model'
    ? params.confirm === 'native-token' ? { deferred: true } : { confirm_required: true, confirm: 'native-token' }
    : { info: { ...old, desktop_protocol: 'hermes-gateway-v1', lazy: true } });
  const sync = new BotModelSync(rpc);
  await sync.switch(route, 's', { ...next, reasoningEffort: 'high' }, 'pick');
  expect(rpc.mock.calls.filter(row => row[1] === 'session.model')).toHaveLength(1);
  expect(sync.status(route, 's')).toBeUndefined();
  await sync.switch(route, 's', { ...next, reasoningEffort: 'high' }, 'pick', true);
  expect(rpc).toHaveBeenLastCalledWith(route, 'session.model', { session_id: 's',
    payload: { ...next, reasoning: 'high' }, confirm: 'native-token' });
  expect(sync.status(route, 's')?.pending).toMatchObject({ ...next, reasoningEffort: 'high' });
});
it('replaces an older canonical effort pin with the official default or a provider-specific tier', async () => {
  const rpc = vi.fn(async (_route, method) => method === 'session.model' ? {} : {
    info: { ...old, reasoning_effort: 'medium', lazy: true, desktop_protocol: 'hermes-gateway-v1' },
  });
  const sync = new BotModelSync(rpc);
  await sync.switch(route, 's', { ...old, reasoningEffort: 'default' }, 'default', true);
  expect(rpc).toHaveBeenCalledWith(route, 'session.model', { session_id: 's', payload: { ...old, reasoning: 'medium' } });
  await sync.switch(route, 's', { ...next, reasoningEffort: 'adaptive-next' }, 'future', true);
  expect(rpc).toHaveBeenCalledWith(route, 'session.model', { session_id: 's', payload: { ...next, reasoning: { enabled: true, effort: 'adaptive-next' } } });
});
it('defers model and effort together and waits for the native effort commit before clearing pending', async () => {
  const rpc = vi.fn(async (_route, method) => method === 'config.set' ? { deferred: true } : { info: { ...old, reasoning_effort: 'low', running: true } });
  const sync = new BotModelSync(rpc);
  await sync.reconcile(route, 'effort', { ...next, reasoningEffort: 'high', selectionId: 'global:effort' });
  expect(rpc).toHaveBeenCalledWith(route, 'config.set', expect.objectContaining({ value: 'new --provider custom:new --session --reasoning high' }));
  expect(sync.decorate(route, 'effort', { ...next, reasoning_effort: 'high' })).toMatchObject({ ...old, reasoning_effort: 'low' });
  sync.event(route, { type: 'message.start', session_id: 'effort' });
  sync.event(route, { type: 'session.info', session_id: 'effort', payload: { ...next, reasoning_effort: 'low', running: true } });
  expect(sync.status(route, 'effort')).toMatchObject({ actual: { reasoningEffort: 'low' }, pending: { reasoningEffort: 'high' } });
  sync.event(route, { type: 'session.info', session_id: 'effort', payload: { ...next, reasoning_effort: 'high', running: true } });
  expect(sync.status(route, 'effort')).toEqual({ actual: { ...next, reasoningEffort: 'high' }, selectionId: 'global:effort' });
});
it('reads the native actual default effort and reports a failed deferred tier instead of staying pending forever', async () => {
  const rpc = vi.fn(async (_route, method) => method === 'config.set' ? {} : { info: { ...old, reasoning_effort: 'medium' } });
  const sync = new BotModelSync(rpc);
  await sync.switch(route, 'default', { ...old, reasoningEffort: 'default' }, 'default');
  expect(sync.status(route, 'default')?.actual.reasoningEffort).toBe('medium');
  rpc.mockImplementation(async (_route, method) => method === 'config.set' ? { deferred: true } : { info: { ...old, reasoning_effort: 'low' } });
  await sync.switch(route, 'failed-tier', { ...old, reasoningEffort: 'high' }, 'failed-tier');
  sync.event(route, { type: 'message.start', session_id: 'failed-tier' });
  sync.event(route, { type: 'message.complete', session_id: 'failed-tier' });
  await vi.waitFor(() => expect(sync.status(route, 'failed-tier')).toMatchObject({ actual: { reasoningEffort: 'low' }, error: expect.stringContaining('未生效') }));
  expect(sync.status(route, 'failed-tier')?.pending).toBeUndefined();
});
