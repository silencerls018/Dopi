import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { apimartAdapter } from './providerAdapter/apimartAdapter';

let root = '';
vi.mock('electron', async () => ({ app: { getPath: () => root, getAppPath: () => process.cwd() }, safeStorage: (await import('./testSupport/testSafeStorage')).testSafeStorage }));
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-async-recovery-')); vi.resetModules(); });
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }); });

async function seed(modelKey = 'midjourney', withMapping = true) {
  const store = await import('./catalog/catalogStore');
  const vendor = store.upsertModelCatalogVendor({ key: 'api-test', name: 'Test', baseUrlHint: 'https://api.apimart.ai', authType: 'bearer', enabled: true });
  await store.upsertModelCatalogVendorApiKey('api-test', { apiKey: 'test-not-a-real-key' });
  const model = store.upsertModelCatalogModel({ vendorKey: 'api-test', modelKey, kind: 'image', enabled: true, meta: { adapter: { state: withMapping ? 'configured' : 'failed' } } });
  if (withMapping) for (const mode of apimartAdapter(vendor, [model])!.models[0].modes) store.upsertModelCatalogMapping({ vendorKey: 'api-test', modelKey, ...mode, enabled: true, name: 'Test' });
}

describe('async media recovery in the production runtime', () => {
  it.each(['midjourney', 'gpt-image-2.5-ext'])('%s submits once and recovers all images after cache loss', async modelKey => {
    await seed(modelKey);
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const urls = [0, 1, 2, 3].map(index => 'https://cdn.example.com/' + index + '.png');
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      calls.push({ url: String(url), method: init.method, body: init.body });
      return new Response(JSON.stringify(init.method === 'POST'
        ? modelKey === 'midjourney' ? { data: [{ task_id: 'task_real_upstream', status: 'submitted' }] } : { data: { id: 'task_real_upstream', status: 'pending' } }
        : { data: { id: 'task_real_upstream', status: 'completed', result: { images: [{ url: urls }] } } }), { status: 200 });
    }));
    const runtime = await import('./runtime');
    const { mintSpendGrant } = await import('./spendGrant');
    const submitted = await runtime.runTask({ vendor: 'api-test', request: { kind: 'text_to_image', prompt: 'fixture', extras: { modelKey, grantId: mintSpendGrant({ nodeIds: [] }), idempotencyKey: 'one-operation', size: '16:9', resolution: '2K', version: modelKey === 'midjourney' ? '6.1' : 'flare' } } });
    expect(submitted.id).toBe('task_real_upstream');
    expect(submitted.status).toBe('queued');
    runtime.taskCache.delete(submitted.id);
    const recovered = await runtime.fetchTaskResult({ vendor: 'api-test', modelKey, taskKind: 'text_to_image', taskId: submitted.id });
    expect(recovered.result.status).toBe('succeeded');
    expect(recovered.result.assets.map(asset => asset.url)).toEqual(urls);
    expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
    expect(calls[1].url).toBe('https://api.apimart.ai/v1/tasks/task_real_upstream');
  });

  it('rejects incomplete adapter configuration before spending or submitting', async () => {
    await seed('midjourney', false);
    const fetch = vi.fn(() => { throw new Error('Must not submit'); });
    vi.stubGlobal('fetch', fetch);
    const { runTask } = await import('./runtime');
    await expect(runTask({ vendor: 'api-test', request: { kind: 'text_to_image', prompt: 'fixture', extras: { modelKey: 'midjourney' } } })).rejects.toThrow('协议尚未配置完整');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a missing query route instead of endlessly returning queued', async () => {
    const { admitTask, fetchTaskResult } = await import('./runtime');
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    admitTask('task_real', { vendor: 'api-test', projectId: 'fixture', request: { kind: 'text_to_image', prompt: 'fixture' }, raw: { data: [{ task_id: 'task_real' }] } });
    const result = await fetchTaskResult({ taskId: 'task_real' });
    expect(result.result.status).toBe('failed');
    expect(result.result.error).toContain('没有任务查询配置');
    expect(result.result.raw).toMatchObject({ code: 'task_query_failed' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
