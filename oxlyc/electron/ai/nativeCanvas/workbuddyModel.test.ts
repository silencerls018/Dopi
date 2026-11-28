import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveWorkBuddyDefaultModel } from './workbuddyModel';

const session = vi.hoisted(() => ({ getAvailableModelsRaw: vi.fn(async () => []), getModel: vi.fn(() => 'account-default'), close: vi.fn() }));
const create = vi.hoisted(() => vi.fn(() => session));
vi.mock('@tencent-ai/agent-sdk', () => ({ unstable_v2_createSession: create }));
afterEach(() => { vi.clearAllMocks(); session.getAvailableModelsRaw.mockImplementation(async () => []); session.getModel.mockReturnValue('account-default'); });
const entry = { hostExe: 'official-cli', installDir: '' };
describe('WorkBuddy CLI default model metadata', () => {
  it('uses the initialized public model without inference, credentials access or persistent sessions', async () => {
    expect(await resolveWorkBuddyDefaultModel(entry, new AbortController().signal)).toBe('account-default');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ tools: [], permissionMode: 'dontAsk', persistSession: false, strictMcpConfig: true, settingSources: [] }));
    expect(session.getAvailableModelsRaw).toHaveBeenCalledOnce(); expect(session.close).toHaveBeenCalledOnce();
  });
  it('closes a pending metadata process on cancellation', async () => {
    session.getAvailableModelsRaw.mockImplementation(() => new Promise(() => undefined));
    const control = new AbortController(), result = resolveWorkBuddyDefaultModel(entry, control.signal);
    const rejected = expect(result).rejects.toThrow();
    await vi.waitFor(() => expect(session.getAvailableModelsRaw).toHaveBeenCalledOnce()); control.abort();
    await rejected; expect(session.close).toHaveBeenCalledOnce();
  });
  it('does not guess a missing model', async () => {
    session.getModel.mockReturnValue('');
    await expect(resolveWorkBuddyDefaultModel(entry, new AbortController().signal)).rejects.toThrow('未返回账号默认模型');
    expect(session.close).toHaveBeenCalledOnce();
  });
});
