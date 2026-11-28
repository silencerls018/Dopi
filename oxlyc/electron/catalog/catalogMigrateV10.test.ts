import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { migrateDocumentedAdapters } from './documentedAdapterMigration';
import type { CatalogState } from './types';

let root = '';
vi.mock('electron', () => ({ app: { getPath: () => root, getAppPath: () => process.cwd() }, safeStorage: { isEncryptionAvailable: () => false } }));
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-catalog-v10-')); vi.resetModules(); });
afterEach(() => { vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }); });

describe('managed MJ control upgrade', () => {
  it('backs up and upgrades an existing v9 catalog without network access or enabling disabled models', async () => {
    const original: CatalogState = { version: 9, vendors: [{ key: 'test', name: 'test', baseUrlHint: 'https://api.apimart.ai', authType: 'bearer', enabled: true, createdAt: '', updatedAt: '' }],
      models: [{ vendorKey: 'test', modelKey: 'midjourney', labelZh: 'MJ', kind: 'image', enabled: false, createdAt: '', updatedAt: '' }], mappings: [], apiKeysByVendor: {} };
    const previous = migrateDocumentedAdapters(original, 'first');
    delete previous.models[0].meta!.fixedOutputCount;
    previous.models[0].meta!.parameters = (previous.models[0].meta!.parameters as Array<Record<string, unknown>>).map(control =>
      control.key === 'size' ? { key: 'size', type: 'text', default: '1:1' } : control);
    const file = path.join(root, 'model-catalog.json');
    const contents = JSON.stringify(previous);
    fs.writeFileSync(file, contents);
    const fetch = vi.fn(() => { throw new Error('No network expected'); }); vi.stubGlobal('fetch', fetch);
    const { readCatalog } = await import('./catalogStore');
    const upgraded = readCatalog();
    expect(upgraded.version).toBe(10);
    const mj = upgraded.models.find(model => model.vendorKey === 'test' && model.modelKey === 'midjourney')!;
    expect(mj.enabled).toBe(false);
    expect(mj.meta).toMatchObject({ fixedOutputCount: 4, parameters: expect.arrayContaining([expect.objectContaining({ key: 'size', type: 'select', allowCustom: true })]) });
    expect(fs.readFileSync(file + '.pre-v10.backup', 'utf8')).toBe(contents);
    const once = fs.readFileSync(file, 'utf8');
    readCatalog();
    expect(fs.readFileSync(file, 'utf8')).toBe(once);
    expect(fetch).not.toHaveBeenCalled();
  });
});
