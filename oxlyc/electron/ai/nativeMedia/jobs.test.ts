import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ root: '', enabled: true, width: 1536, height: 1024 }));
vi.mock('electron', () => ({ nativeImage: { createFromPath: () => ({ isEmpty: () => false, getSize: () => ({ width: fixture.width, height: fixture.height }) }) } }));
vi.mock('../../settings/settingsRoot', () => ({ getSettingsRoot: () => fixture.root }));
vi.mock('./service', () => ({ getNativeMediaStatus: async () => ({ capabilities: [{ kind: 'image', available: true, enabled: fixture.enabled, models: [{ id: 'default',
  parameters: { text_to_image: [{ key: 'native_size', nativeKey: 'size', label: '分辨率', type: 'select', options: [{ value: '1536x1024', label: '1536x1024' }] }] } }] }] }) }));
vi.mock('../../catalog/catalogStore', () => ({ readCatalog: () => ({ models: [{ vendorKey: 'qoder-native-image', modelKey: 'qoder-native-image/default', enabled: true, meta: { nativeMedia: { model: 'default', modes: ['text_to_image'] } } }] }) }));
vi.mock('./worker', async () => {
  const actual = await vi.importActual<typeof import('./worker')>('./worker');
  return { ...actual, runNativeMedia: vi.fn(async (input: Parameters<typeof actual.runNativeMedia>[0]) => {
    const fs = await import('node:fs'), path = await import('node:path');
    const file = path.join(input.workDir, 'output', 'image.png');
    fs.writeFileSync(file, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(100)]));
    input.onProgress!({ sessionId: 'test-native-session', toolName: 'ImageGen', toolOutput: file, parameterReceipt: input.parameters });
    return { sessionId: 'test-native-session', toolNames: ['ImageGen'], toolOutput: file, text: '' };
  }) };
});
import { startNativeMediaOperation, queryNativeMediaOperation } from './jobs';
import { runNativeMedia } from './worker';
beforeEach(() => { fixture.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-job-test-')); fixture.enabled = true; fixture.width = 1536; fixture.height = 1024; vi.mocked(runNativeMedia).mockClear(); });
afterEach(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
const input = () => ({ process: { bin: 'qoder', parser: 'native-media' as const, args: ['create', 'qoder', 'image'] }, context: { model: { modelKey: 'qoder-native-image/default' }, request: { prompt: 'boat', params: {} } }, projectId: 'project-a', writeAsset: vi.fn(() => ({ data: { url: 'oxlyc-local://project-a/image.png' } })) });
it('does not run a disabled media account', async () => {
  fixture.enabled = false;
  await expect(startNativeMediaOperation(input(), 'qoder', 'image')).rejects.toThrow('开启');
  expect(runNativeMedia).not.toHaveBeenCalled();
});
it('imports once, rejects another project, and recovers an existing paid result after disablement', async () => {
  const request = input();
  const submitted = await startNativeMediaOperation(request, 'qoder', 'image');
  const id = submitted.response.submit_id;
  const query = { ...request, context: { providerMeta: { task_id: id } } };
  await vi.waitFor(() => expect(JSON.parse(fs.readFileSync(path.join(fixture.root, 'native-media-jobs', id, 'job.json'), 'utf8')).status).toBe('success'));
  await expect(queryNativeMediaOperation({ ...query, projectId: 'project-b' }, 'qoder', 'image')).rejects.toThrow('不属于当前项目');
  expect(request.writeAsset).not.toHaveBeenCalled();
  fixture.enabled = false;
  const results = await Promise.all([queryNativeMediaOperation(query, 'qoder', 'image'), queryNativeMediaOperation(query, 'qoder', 'image')]);
  expect(results.every(result => result.response.gen_status === 'success')).toBe(true);
  await queryNativeMediaOperation(query, 'qoder', 'image');
  expect(request.writeAsset).toHaveBeenCalledTimes(1); expect(runNativeMedia).toHaveBeenCalledTimes(1);
});
it('rejects reference modes the native tool cannot support before submission', async () => {
  const request = input(); request.context.request.params = { reference_images: ['file:///reference.png'] };
  await expect(startNativeMediaOperation(request, 'qoder', 'image')).rejects.toThrow('参考图模式');
  expect(runNativeMedia).not.toHaveBeenCalled();
});
it('stores selected native parameters and blocks a mismatched result even on later recovery', async () => {
  fixture.width = 1264; fixture.height = 848;
  const request = input(); request.context.request.params = { native_size: '1536x1024' };
  const submitted = await startNativeMediaOperation(request, 'qoder', 'image');
  const id = submitted.response.submit_id;
  expect(submitted.request).toMatchObject({ parameters: { size: '1536x1024' } });
  await vi.waitFor(() => expect(JSON.parse(fs.readFileSync(path.join(fixture.root, 'native-media-jobs', id, 'job.json'), 'utf8')).status).toBe('fail'));
  const result = await queryNativeMediaOperation({ ...request, context: { providerMeta: { task_id: id } } }, 'qoder', 'image');
  expect(result.response.gen_status).toBe('fail'); expect(result.response.fail_reason).toContain('1264x848');
  expect(request.writeAsset).not.toHaveBeenCalled(); expect(runNativeMedia).toHaveBeenCalledTimes(1);
});
it('rejects a stale unsupported option before starting or billing a native generation', async () => {
  const request = input(); request.context.request.params = { native_quality: 'high' };
  await expect(startNativeMediaOperation(request, 'qoder', 'image')).rejects.toThrow('不支持参数');
  expect(runNativeMedia).not.toHaveBeenCalled();
});
