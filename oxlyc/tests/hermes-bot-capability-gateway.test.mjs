import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ gateway: undefined, profile: undefined, source: vi.fn(), report: vi.fn() }));
vi.mock('@/hermes', () => ({ HermesGateway: class {} }));
vi.mock('@/store/gateway', () => ({
  setPrimaryGateway: (gateway, profile) => { state.gateway = gateway; state.profile = profile; },
  setPrimaryGatewayConnectionId: state.source,
  reportPrimaryGatewayState: state.report,
}));
vi.mock('@hermes/shared', () => ({ JsonRpcGatewayError: class extends Error {
  constructor(message, error) { super(message); Object.assign(this, error); }
} }));
import { JsonRpcGatewayError } from '@hermes/shared';
import { createBotProjectGateway, installBotCapabilityGateway } from '../hermes-embed/embed/bot-capability-gateway';
afterEach(() => vi.unstubAllGlobals());

it('uses the project IPC route for explicit and primary profiles without exposing a socket', async () => {
  const window = { hermesDesktop: {} };
  vi.stubGlobal('window', window);
  const request = vi.fn(async () => ({ available: true }));
  installBotCapabilityGateway('oxlyc', request);
  expect(state.profile).toBe('oxlyc');
  expect(state.source).toHaveBeenLastCalledWith('local', 'local');
  const route = await window.hermesDesktop.getConnectionFor({ connectionId: 'local', profile: 'camera' });
  expect(route).toMatchObject({ profile: 'camera', sharedPrimary: true, token: '', wsUrl: '' });
  await state.gateway.request('connectors.list', { profile: 'camera', owner: { type: 'account' } }, 45000);
  expect(request).toHaveBeenLastCalledWith('camera', 'connectors.list', { profile: 'camera', owner: { type: 'account' } }, 45000);
  await state.gateway.request('connectors.catalog');
  expect(request).toHaveBeenLastCalledWith('oxlyc', 'connectors.catalog', {}, undefined);
  await expect(window.hermesDesktop.getConnectionFor({ connectionId: 'other', profile: 'camera' })).rejects.toThrow('其他来源');
  await expect(window.hermesDesktop.getConnection('../other')).rejects.toThrow('Invalid BOT profile');
});

it('preserves official authentication reasons and does not replay failed requests', async () => {
  vi.stubGlobal('window', { hermesDesktop: {} });
  const request = vi.fn().mockRejectedValue(Object.assign(new Error('Sign in'), { code: 4032, data: { reason: 'NEEDS_NOUS_AUTH' } }));
  installBotCapabilityGateway('oxlyc', request);
  const error = await state.gateway.request('connectors.list').catch(error => error);
  expect(error).toBeInstanceOf(JsonRpcGatewayError);
  expect(error).toMatchObject({ code: 4032, data: { reason: 'NEEDS_NOUS_AUTH' } });
  expect(request).toHaveBeenCalledOnce();
});

it('keeps editing another BOT scoped after a chat replaces the primary gateway', async () => {
  const request = vi.fn(async () => ({}));
  const gateway = createBotProjectGateway('film-director', request);
  await gateway.request('connectors.list', { profile: 'production-designer', owner: { type: 'account' } }, 45000);
  expect(request).toHaveBeenLastCalledWith('production-designer', 'connectors.list', { profile: 'production-designer', owner: { type: 'account' } }, 45000);
  await gateway.request('session.control.read', { session_id: 'director-chat' });
  expect(request).toHaveBeenLastCalledWith('film-director', 'session.control.read', { session_id: 'director-chat' }, undefined);
  expect(gateway.connectionState).toBe('open');
});
