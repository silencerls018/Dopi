import { describe, expect, it } from 'vitest';
import { capabilityRpcRequest } from './capabilityRpc';

describe('capability RPC boundary', () => {
  it('routes official connector reads and configuration to the selected profile', () => {
    expect(capabilityRpcRequest('camera', { method: 'connectors.list', params: { owner: { type: 'account' } } }))
      .toEqual({ method: 'connectors.list', params: { owner: { type: 'account' }, profile: 'camera' }, timeoutMs: 45_000 });
    expect(capabilityRpcRequest('camera', { method: 'connectors.policy.set', params: { expected_revision: 'r1', change: { enabled: false } } }).params.profile).toBe('camera');
  });
  it('rejects session execution, unknown methods and cross-profile routing', () => {
    for (const method of ['prompt.submit', 'session.create', 'connectors.unknown']) {
      expect(() => capabilityRpcRequest('camera', { method })).toThrow('范围');
    }
    expect(() => capabilityRpcRequest('camera', { method: 'connectors.list', params: { profile: 'director' } })).toThrow('其他');
    expect(() => capabilityRpcRequest('../camera', { method: 'connectors.list' })).toThrow('无效');
  });
  it('preserves native plugin actions while binding them to the edited BOT', () => {
    for (const params of [{ action: 'list' }, { action: 'toggle', key: 'example', enable: false },
      { action: 'settings', key: 'example', values: { enabled: false } }]) {
      expect(capabilityRpcRequest('camera', { method: 'plugins.manage', params }).params)
        .toEqual({ ...params, profile: 'camera' });
    }
    expect(() => capabilityRpcRequest('camera', { method: 'plugins.manage', params: { action: 'list', profile: 'director' } })).toThrow('其他');
    expect(() => capabilityRpcRequest('camera', { method: 'plugins.exec' })).toThrow('范围');
  });
});
