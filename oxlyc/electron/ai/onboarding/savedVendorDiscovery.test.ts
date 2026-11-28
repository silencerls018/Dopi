import { afterEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: unknown[]) => unknown>();
vi.mock('electron', () => ({ ipcMain: { handle: (key: string, handler: (...args: unknown[]) => unknown) => handlers.set(key, handler) } }));
vi.mock('./savedVendorConnection', () => ({ savedVendorConnection: vi.fn() }));
import { savedVendorConnection } from './savedVendorConnection';
import { registerOnboardingIpc } from './onboardingIpc';

afterEach(() => vi.unstubAllGlobals());

describe('saved vendor model discovery', () => {
  it('fetches current IDs using saved credentials and ignores a caller supplied destination', async () => {
    vi.mocked(savedVendorConnection).mockReturnValue({
      vendorKey: 'apimart', vendorName: 'APIMart', baseUrl: 'https://api.apimart.ai/v1',
      apiKey: 'saved-secret', authType: 'bearer', providerKind: 'openai-compatible',
      headers: {}, authHeader: undefined, authQueryParam: undefined,
    });
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'image-next' }] })));
    vi.stubGlobal('fetch', fetch);
    registerOnboardingIpc();
    const result = await handlers.get('oxlyc:onboarding:list-models')?.({}, { vendorKey: 'apimart', baseUrl: 'https://unrelated.example' });
    expect(fetch).toHaveBeenCalledWith('https://api.apimart.ai/v1/models?expand=parameters', expect.objectContaining({ headers: { authorization: 'Bearer saved-secret' } }));
    expect(result).toEqual({ ok: true, models: ['image-next'] });
  });

  it('reports missing credentials without making any network request', async () => {
    vi.mocked(savedVendorConnection).mockImplementation(() => { throw new Error('请先保存供应商凭证'); });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    registerOnboardingIpc();
    expect(await handlers.get('oxlyc:onboarding:list-models')?.({}, { vendorKey: 'apimart' })).toEqual({ ok: false, error: '请先保存供应商凭证' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
