import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ enabled: false, starts: Array.from({ length: 5 }, () => vi.fn()), stops: Array.from({ length: 5 }, () => vi.fn()) }));
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => state.enabled }));
vi.mock('./qoderAgent/service', () => ({ startQoderAgentBackendAtBoot: state.starts[0], suspendQoderAgentBackend: state.stops[0] }));
vi.mock('./workbuddyAgent/service', () => ({ startWorkBuddyAgentBackendAtBoot: state.starts[1], suspendWorkBuddyAgentBackend: state.stops[1] }));
vi.mock('./codexAgent/service', () => ({ startCodexAgentBackendAtBoot: state.starts[2], suspendCodexAgentBackend: state.stops[2] }));
vi.mock('./antigravityAgent/service', () => ({ startAntigravityAgentBackendAtBoot: state.starts[3], suspendAntigravityAgentBackend: state.stops[3] }));
vi.mock('./doubaoAgent/service', () => ({ startDoubaoAgentBackendAtBoot: state.starts[4], suspendDoubaoAgentBackend: state.stops[4] }));
import { startEnabledNativeTextBridges, stopNativeTextBridges } from './nativeTextBridgeLifecycle';
beforeEach(() => {
  state.enabled = false;
  for (const action of [...state.starts, ...state.stops]) action.mockReset().mockResolvedValue(undefined);
});
it('does no account startup while the opt-in is disabled', async () => {
  expect(await startEnabledNativeTextBridges()).toEqual([]);
  for (const start of state.starts) expect(start).not.toHaveBeenCalled();
});
it('restores opted-in preferences independently and returns named failures without blocking the remaining accounts', async () => {
  state.enabled = true;
  state.starts[0].mockResolvedValue('fixture unavailable'); state.starts[2].mockRejectedValue(new Error('fixture failed'));
  expect(await startEnabledNativeTextBridges()).toEqual(['Qoder: fixture unavailable', 'Codex: fixture failed']);
  for (const start of state.starts) expect(start).toHaveBeenCalledOnce();
});
it('attempts every transport shutdown even if one cleanup fails', async () => {
  state.stops[1].mockRejectedValue(new Error('fixture cleanup failed'));
  await expect(stopNativeTextBridges()).rejects.toThrow('WorkBuddy: fixture cleanup failed');
  for (const stop of state.stops) expect(stop).toHaveBeenCalledOnce();
  for (const start of state.starts) expect(start).not.toHaveBeenCalled();
});
