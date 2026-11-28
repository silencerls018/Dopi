import fs from 'node:fs';
import asyncFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '', otherRoot: '' }));
vi.mock('../projects/repository', () => ({
  projectDirById: (id: string) => id === 'p' ? state.root : id === 'q' ? state.otherRoot || null : null,
  readProject: () => null,
  sanitizeName: (name: string) => name,
}));
vi.mock('../promptLibrary/userPromptStore', () => ({ listUserPrompts: () => [] }));
import { listProjectAssets, listProjectAssetsAsync } from './projectAssetStore';
import { scanAssetFiles } from './asyncAssetScan';
import { projectAssetListingCache } from './projectAssetListingCache';
import { broadcastAssetsUpdated } from './assetEvents';

afterEach(() => {
  projectAssetListingCache.clear();
  vi.restoreAllMocks();
  if (state.root) fs.rmSync(state.root, { recursive: true, force: true });
  if (state.otherRoot) fs.rmSync(state.otherRoot, { recursive: true, force: true });
  state.root = '';
  state.otherRoot = '';
});
function fixture() {
  state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-async-scan-'));
  const dir = path.join(state.root, 'assets', 'generated');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 30; i++) {
    const file = path.join(dir, `${i}.${i % 2 ? 'mp4' : 'png'}`);
    fs.writeFileSync(file, 'fixture');
    if (i !== 0) fs.writeFileSync(`${file}.meta`, i === 1 ? 'invalid json' : JSON.stringify({ kind: 'generated', ownerNodeId: `n${i}` }));
  }
  fs.writeFileSync(path.join(dir, '.oxlyc-scene.json'), '{}');
  return dir;
}
describe('async UI asset listing', () => {
  it('includes the files in distant scenes and their categories, isolating identical filenames in another project', async () => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-a-'));
    state.otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'project-b-'));
    for (const [root, scene, category, name] of [
      [state.root, '1-4', 'images', '近景.png'],
      [state.root, '1-22', 'cast', '透明素材.png'],
      [state.otherRoot, '1-22', 'images', '透明素材.png'],
    ]) {
      fs.mkdirSync(path.join(root, scene, category), { recursive: true });
      fs.writeFileSync(path.join(root, scene, '.oxlyc-scene.json'), '{}');
      fs.writeFileSync(path.join(root, scene, category, name), 'fixture');
    }
    const first = await listProjectAssetsAsync({ projectId: 'p', limit: 1 });
    const second = await listProjectAssetsAsync({ projectId: 'p', limit: 1, cursor: first.cursor });
    expect([...first.items, ...second.items].map(item => [item.projectId, item.data.relativePath]).sort())
      .toEqual([['p', '1-22/cast/透明素材.png'], ['p', '1-4/images/近景.png']]);
    expect((await listProjectAssetsAsync({ projectId: 'q' })).items.map(item => item.data.relativePath)).toEqual(['1-22/images/透明素材.png']);
  });
  it('scans once for five pages, while a new listing sees external edits', async () => {
    const dir = fixture();
    const reads = vi.spyOn(asyncFs, 'readdir');
    const first = await listProjectAssetsAsync({ projectId: 'p', limit: 7 });
    const scanCalls = reads.mock.calls.length;
    expect(scanCalls).toBeGreaterThan(0);
    let cursor = first.cursor;
    const items = [...first.items];
    while (cursor) {
      const page = await listProjectAssetsAsync({ projectId: 'p', limit: 7, cursor });
      items.push(...page.items);
      cursor = page.cursor;
    }
    expect(items).toHaveLength(30);
    expect(new Set(items.map((item) => item.id)).size).toBe(30);
    expect(reads).toHaveBeenCalledTimes(scanCalls);
    fs.writeFileSync(path.join(dir, 'external.png'), 'new');
    const fresh = await listProjectAssetsAsync({ projectId: 'p' });
    expect(fresh.items).toHaveLength(31);
    expect(reads).toHaveBeenCalledTimes(scanCalls * 2);
  });
  it('invalidates pagination after asset mutation broadcasts', async () => {
    const dir = fixture();
    await listProjectAssetsAsync({ projectId: 'p', limit: 7 });
    const reads = vi.spyOn(asyncFs, 'readdir');
    fs.writeFileSync(path.join(dir, 'new.png'), 'new');
    broadcastAssetsUpdated('p');
    await listProjectAssetsAsync({ projectId: 'p', limit: 7, cursor: '7' });
    expect(reads).toHaveBeenCalled();
  });
  it('preserves complete records, ordering, pagination and kind filters without synchronous sidecar reads', async () => {
    fixture();
    const requests = [{ projectId: 'p' }, { projectId: 'p', limit: 7 }, { projectId: 'p', limit: 7, cursor: '7' },
      { projectId: 'p', kind: 'generated' }, { projectId: 'p', kind: 'video' }];
    const expected = requests.map(listProjectAssets);
    const syncRead = vi.spyOn(fs, 'readFileSync');
    for (let i = 0; i < requests.length; i++) expect(await listProjectAssetsAsync(requests[i])).toEqual(expected[i]);
    expect(syncRead).not.toHaveBeenCalled();
  });
  it('lets the event loop run during a scan, with no sync directory/stat/file IO in the scanner', async () => {
    const dir = fixture();
    const reads = vi.spyOn(fs, 'readFileSync');
    const stats = vi.spyOn(fs, 'statSync');
    const dirs = vi.spyOn(fs, 'readdirSync');
    let finished = false;
    const scan = (async () => { let count = 0; for await (const _file of scanAssetFiles([dir])) count++; finished = true; return count; })();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(finished).toBe(false);
    expect(await scan).toBe(30);
    expect(reads).not.toHaveBeenCalled(); expect(stats).not.toHaveBeenCalled(); expect(dirs).not.toHaveBeenCalled();
  });
  it('keeps invalid and missing project behavior', async () => {
    await expect(listProjectAssetsAsync({})).rejects.toThrow('projectId is required');
    expect(await listProjectAssetsAsync({ projectId: 'missing' })).toEqual({ items: [], cursor: null });
  });
});
