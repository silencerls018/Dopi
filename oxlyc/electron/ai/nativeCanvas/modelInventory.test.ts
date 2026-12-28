import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativeCanvasModelInventory } from './modelInventory';

const fixture = vi.hoisted(() => ({ codex: vi.fn(), refresh: vi.fn(), workbuddy: vi.fn(), metadata: vi.fn(), qoder: vi.fn(), gemini: vi.fn(), doubao: vi.fn(), doubaocli: vi.fn(), trae: vi.fn(), minimax: vi.fn(), traedesktop: vi.fn(), zcode: vi.fn() }));
const invalidate = vi.hoisted(() => ({ codex: vi.fn(), workbuddy: vi.fn() }));
const createMiniMax = vi.hoisted(() => vi.fn(() => fixture.minimax));
vi.mock('../codexAgent/service', () => ({ getCodexAgentStatus: fixture.codex, refreshCodexAgentModels: fixture.refresh, invalidateCodexAccount: invalidate.codex }));
vi.mock('../workbuddyAgent/service', () => ({ getWorkBuddyAgentStatus: fixture.workbuddy, invalidateWorkBuddyAccount: invalidate.workbuddy, resolveConfiguredWorkBuddyEntry: () => ({ hostExe: 'native-cli', installDir: '' }) }));
vi.mock('../workbuddyAgent/officialSdk', () => ({ getOfficialCodeBuddyModelInventorySnapshot: fixture.metadata }));
vi.mock('./qoderModelInventory', () => ({ createQoderCanvasModelInventory: () => fixture.qoder }));
vi.mock('./geminiModelInventory', () => ({ createGeminiCanvasModelInventory: () => fixture.gemini }));
vi.mock('./doubaoModelInventory', () => ({ createDoubaoCanvasModelInventory: () => fixture.doubao }));
vi.mock('./doubaoCliModelInventory', () => ({ createDoubaoCliCanvasModelInventory: () => fixture.doubaocli }));
vi.mock('./traeModelInventory', () => ({ createTraeCanvasModelInventory: () => fixture.trae }));
vi.mock('./minimaxModelInventory', () => ({ createMiniMaxCanvasModelInventory: createMiniMax }));
vi.mock('./traeDesktopModelInventory', () => ({ createTraeDesktopCanvasModelInventory: () => fixture.traedesktop }));
vi.mock('./zcodeModelInventory', () => ({ createZCodeCanvasModelInventory: () => fixture.zcode }));
const status = { installed: true, loggedIn: true, message: '' };
beforeEach(() => { vi.clearAllMocks(); });

describe('native canvas public model reasoning inventory', () => {
  it('discards late Codex models and resets the music inventory without expiring a different agent', async () => {
    const canvas = createNativeCanvasModelInventory(), music = createNativeCanvasModelInventory();
    const old = { ok: true, status: { ...status, modelOptions: [{ id: 'old', name: 'Old' }] } };
    const next = { ok: true, status: { ...status, modelOptions: [{ id: 'next', name: 'Next' }] } };
    fixture.refresh.mockResolvedValueOnce(old);
    fixture.workbuddy.mockResolvedValueOnce(status).mockResolvedValueOnce(status);
    await music(false);
    await music(false, 'workbuddy');
    let release!: () => void;
    fixture.refresh.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(old); })).mockResolvedValueOnce(next);
    const pending = canvas(true);
    canvas.invalidate('codex');
    expect(invalidate.codex).toHaveBeenCalledOnce();
    expect(invalidate.workbuddy).not.toHaveBeenCalled();
    release();
    await expect(pending).rejects.toThrow('账号状态已变化');
    expect((await music(false)).models[0]?.id).toBe('next');
    expect(fixture.codex).not.toHaveBeenCalled();
    await music(false, 'workbuddy');
    expect(fixture.workbuddy).toHaveBeenLastCalledWith(false, {}, true);
  });
  it('rejects stale WorkBuddy metadata even if the model status already arrived', async () => {
    const canvas = createNativeCanvasModelInventory(), music = createNativeCanvasModelInventory();
    let release!: () => void;
    fixture.workbuddy.mockResolvedValueOnce(status).mockResolvedValueOnce({ ...status, loggedIn: false });
    fixture.metadata.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const pending = music(false, 'workbuddy');
    await vi.waitFor(() => expect(fixture.metadata).toHaveBeenCalledOnce());
    canvas.invalidate('workbuddy');
    expect(invalidate.workbuddy).toHaveBeenCalledOnce();
    expect(invalidate.codex).not.toHaveBeenCalled();
    release();
    await expect(pending).rejects.toThrow('账号状态已变化');
    expect((await music(false, 'workbuddy')).models).toEqual([]);
    expect(fixture.workbuddy).toHaveBeenLastCalledWith(false, {}, false);
  });
  it('recreates lazy provider caches across workspaces while the old provider is still probing', async () => {
    const canvas = createNativeCanvasModelInventory(), music = createNativeCanvasModelInventory();
    let release!: () => void;
    const old = { ...status, models: [{ id: 'old', name: 'Old' }] };
    const next = { ...status, loggedIn: false, models: [] };
    fixture.minimax.mockResolvedValueOnce(old).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(old); }))
      .mockResolvedValueOnce(next).mockResolvedValueOnce(next);
    await canvas(false, 'minimax');
    const pending = music(false, 'minimax');
    await vi.waitFor(() => expect(fixture.minimax).toHaveBeenCalledTimes(2));
    canvas.invalidate('minimax');
    expect(await music(false, 'minimax')).toEqual(next);
    release();
    await expect(pending).rejects.toThrow('账号状态已变化');
    expect(await canvas(false, 'minimax')).toEqual(next);
    expect(createMiniMax).toHaveBeenCalledTimes(4);
    expect(invalidate.codex).not.toHaveBeenCalled();
    expect(invalidate.workbuddy).not.toHaveBeenCalled();
  });
  it.each(['qoder', 'gemini', 'doubao', 'doubaocli', 'trae', 'minimax', 'traedesktop', 'zcode'] as const)('loads only %s and preserves disconnected status without probing another provider', async agent => {
    const expected = { ...status, capabilityNote: `${agent} capabilities`, models: [{ id: `${agent}-one`, name: agent }] };
    fixture[agent].mockResolvedValueOnce(expected).mockResolvedValueOnce({ ...status, loggedIn: false, message: '本机客户端未连接', models: [] });
    const inventory = createNativeCanvasModelInventory();
    expect(await inventory(true, agent)).toEqual(expected);
    expect(await inventory(false, agent)).toMatchObject({ loggedIn: false, models: [] });
    expect(fixture[agent].mock.calls).toEqual([[true], [false]]);
    for (const other of ['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'doubaocli', 'trae', 'minimax', 'traedesktop', 'zcode'] as const) if (other !== agent) expect(fixture[other]).not.toHaveBeenCalled();
    expect(fixture.refresh).not.toHaveBeenCalled(); expect(fixture.metadata).not.toHaveBeenCalled();
  });
  it('respects the actual Codex model default on refresh and cached reads', async () => {
    const codex = { ...status, modelOptions: [{ id: 'codex-model', name: 'Codex', isDefault: true,
      supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'high' }] };
    fixture.refresh.mockResolvedValue({ ok: true, status: codex }); fixture.codex.mockResolvedValue(codex);
    const inventory = createNativeCanvasModelInventory();
    for (const force of [true, false]) expect((await inventory(force)).models[0]).toEqual({ id: 'codex-model', name: 'Codex', isDefault: true,
      reasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'high' });
    expect(fixture.refresh).toHaveBeenCalledOnce();
  });
  it('expires Codex models even when login status keeps returning the old catalog', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const old = { ...status, modelOptions: [{ id: 'old', name: 'Old' }] };
      fixture.codex.mockResolvedValue(old);
      fixture.refresh.mockResolvedValueOnce({ ok: true, status: old })
        .mockResolvedValueOnce({ ok: true, status: { ...status, modelOptions: [{ id: 'new', name: 'New' }] } });
      const inventory = createNativeCanvasModelInventory();
      expect((await inventory(false)).models[0].id).toBe('old');
      clock.mockReturnValue(1000 + 5 * 60_000 - 1);
      expect((await inventory(false)).models[0].id).toBe('old');
      expect(fixture.refresh).toHaveBeenCalledOnce();
      clock.mockReturnValue(1000 + 5 * 60_000);
      expect((await inventory(false)).models.map(model => model.id)).toEqual(['new']);
      expect(fixture.refresh).toHaveBeenCalledTimes(2);
    } finally { clock.mockRestore(); }
  });
  it('uses actual WorkBuddy model capabilities and resolves auto from the initialized account default', async () => {
    fixture.workbuddy.mockResolvedValue({ ...status, model: 'auto', modelOptions: [{ id: 'auto', name: 'Default' }, { id: 'hy4free', name: 'Hy4' }, { id: 'glm', name: 'GLM' }, { id: 'unknown', name: 'Unknown' }] });
    fixture.metadata.mockResolvedValue({ defaultModelId: 'glm', models: [
      { id: 'unknown', supportsReasoning: false, reasoning: { supportedEfforts: ['high'] } },
      { id: 'hy4free', reasoning: { supportedEfforts: ['high'], defaultEffort: 'high' } },
      { id: 'glm', reasoning: { supportedEfforts: ['low', 'high', 'max'], defaultEffort: 'max' }, maxInputTokens: 300_000,
        contextWindow: { supportedLengths: [300_000, 600_000, 1_000_000], defaultLength: 300_000 } },
    ] });
    const inventory = createNativeCanvasModelInventory(), first = await inventory(true, 'workbuddy');
    expect(first.models[0]).toMatchObject({ id: 'auto', reasoningEfforts: ['low', 'high', 'max'], defaultReasoningEffort: 'low' });
    expect(first.models[1]).toMatchObject({ reasoningEfforts: ['high'], defaultReasoningEffort: 'high' });
    expect(first.models[2]).toMatchObject({ defaultReasoningEffort: 'low' });
    expect(first.models[3]).not.toHaveProperty('reasoningEfforts');
    for (const index of [0, 2]) expect(first.models[index].contextWindow).toEqual({ options: [300_000, 600_000, 1_000_000], defaultTokens: 300_000, maxTokens: 300_000 });
    expect(first.models[3]).not.toHaveProperty('contextWindow');
    await inventory(false, 'workbuddy'); expect(fixture.metadata).toHaveBeenCalledTimes(2);
    expect(fixture.workbuddy.mock.calls.map(call => [call[0], call[2]])).toEqual([[true, false], [false, true]]);
  });
  it('does not guess auto from the first model or retain capability metadata after a failed refresh', async () => {
    fixture.workbuddy.mockResolvedValue({ ...status, modelOptions: [{ id: 'auto', name: 'Default' }, { id: 'first', name: 'First' }] });
    fixture.metadata.mockResolvedValueOnce({ defaultModelId: 'not-in-catalog', models: [{ id: 'first', reasoning: { supportedEfforts: ['high'] } }] })
      .mockRejectedValueOnce(new Error('Metadata offline'));
    const inventory = createNativeCanvasModelInventory();
    expect((await inventory(true, 'workbuddy')).models[0]).not.toHaveProperty('reasoningEfforts');
    const failed = await inventory(true, 'workbuddy'); expect(failed.loggedIn).toBe(true);
    expect(failed.models.every(model => model.reasoningEfforts === undefined)).toBe(true);
    fixture.workbuddy.mockResolvedValue({ ...status, loggedIn: false, modelOptions: [] });
    expect((await inventory(false, 'workbuddy')).models).toEqual([]);
    expect(fixture.metadata).toHaveBeenCalledTimes(2);
  });
});
