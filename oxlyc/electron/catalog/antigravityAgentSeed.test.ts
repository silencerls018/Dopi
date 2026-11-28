import { describe, expect, it, vi } from 'vitest';
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => true }));
import type { CatalogState } from './types';
import { applyBuiltinSeeds } from './seedBuiltins';
import { resolveCatalogTextApi, resolveGeneralApiRuntimeWithCatalog } from './generalApiRuntime';
import { ANTIGRAVITY_AGENT_FIXED_PORT } from './antigravityAgentVendor';
import { QODER_AGENT_FIXED_PORT } from '../ai/qoderAgent/chatServer';
import { WORKBUDDY_AGENT_FIXED_PORT } from './workbuddyAgentVendor';
import { CODEX_AGENT_FIXED_PORT } from './codexAgentVendor';
import { MCP_FIXED_PORT, MCP_PORT_MAX_TRIES } from '../capabilityCore/mcpHttpServer';

describe('Antigravity text catalog integration', () => {
  const empty: CatalogState = { version: 7, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
  it('adds a disabled text source and seeds idempotently', () => {
    const { state } = applyBuiltinSeeds(empty, '2026-10-06T00:00:00Z');
    expect(state.vendors.find(vendor => vendor.key === 'antigravity-agent')).toMatchObject({ enabled: false, authType: 'bearer' });
    expect(state.models.filter(model => model.vendorKey === 'antigravity-agent')).toMatchObject([{ kind: 'text', modelKey: 'antigravity-agent' }]);
    expect(applyBuiltinSeeds(state, '2026-10-06T00:00:00Z').changed).toBe(false);
  });
  it('resolves the general default to the loopback adapter and keeps an unavailable explicit default', () => {
    const { state } = applyBuiltinSeeds(empty, '2026-10-06T00:00:00Z');
    state.vendors.find(vendor => vendor.key === 'antigravity-agent')!.enabled = true;
    state.models.find(model => model.vendorKey === 'antigravity-agent')!.enabled = true;
    state.apiKeysByVendor['antigravity-agent'] = { vendorKey: 'antigravity-agent', apiKey: 'local-only', enc: 'plain', enabled: true, createdAt: '', updatedAt: '' };
    state.defaultTextModel = { vendorKey: 'antigravity-agent', modelKey: 'antigravity-agent' };
    expect(resolveCatalogTextApi(state, state.defaultTextModel))
      .toMatchObject({ provider: 'custom', model: 'antigravity-agent', baseUrl: `http://127.0.0.1:${ANTIGRAVITY_AGENT_FIXED_PORT}/v1` });
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)?.model).toBe('antigravity-agent');
    state.vendors.find(vendor => vendor.key === 'antigravity-agent')!.enabled = false;
    expect(resolveGeneralApiRuntimeWithCatalog(() => state)).toBeNull();
    expect(state.defaultTextModel).toEqual({ vendorKey: 'antigravity-agent', modelKey: 'antigravity-agent' });
  });
  // profile 的 base_url 是落盘的：端口一漂就留下指向死端口的配置，所以四个后端必须互不重叠，
  // 且不能落进 MCP 从 49152 向后回退的活动区。
  it('keeps every loopback backend port distinct and clear of the MCP range', () => {
    const ports = [QODER_AGENT_FIXED_PORT, WORKBUDDY_AGENT_FIXED_PORT, CODEX_AGENT_FIXED_PORT, ANTIGRAVITY_AGENT_FIXED_PORT];
    expect(new Set(ports).size).toBe(4);
    for (const port of ports) {
      expect(port).toBeGreaterThan(MCP_FIXED_PORT + MCP_PORT_MAX_TRIES);
    }
  });
});
