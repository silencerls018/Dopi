import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Vendor, Model, Mapping } from '../../catalog/types';

type Catalog = {
  vendors: Pick<Vendor, 'key' | 'enabled'>[];
  models: Pick<Model, 'modelKey' | 'enabled' | 'meta'>[];
  mappings: (Pick<Mapping, 'id'> & { create: { parser?: string } })[];
};
type CatalogChanges = {
  upsertVendor(vendor: Catalog['vendors'][number]): void;
  upsertModel(model: Catalog['models'][number]): void;
  upsertMapping(mapping: Catalog['mappings'][number]): void;
};
const fixture = vi.hoisted(() => ({ state: { vendors: [], models: [], mappings: [] } as Catalog, available: true }));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../catalog/catalogStore', () => ({ readCatalog: () => fixture.state, mutateCatalog: (fn: (tx: CatalogChanges) => void) => {
  function upsert<T extends object>(list: T[], key: keyof T, item: T) {
    const old = list.find(v => v[key] === item[key]);
    if (old) Object.assign(old, item); else list.push(item);
  }
  fn({
    upsertVendor: v => upsert(fixture.state.vendors, 'key', v),
    upsertModel: m => upsert(fixture.state.models, 'modelKey', m),
    upsertMapping: m => upsert(fixture.state.mappings, 'id', m),
  });
} }));
vi.mock('./inventory', () => ({ mediaEntry: () => ({}), mediaLogin: async () => ({ installed: true, loggedIn: fixture.available }),
  nativeVersion: async () => '9.0.0', versionSupportsMedia: () => true,
  nativeMediaModels: async (_p: string, kind: string) => [{ id: 'default', name: 'native default', modes: [kind === 'image' ? 'text_to_image' : 'text_to_video'] }] }));
import { getNativeMediaStatus, reconcileNativeModels, setNativeMediaEnabled } from './service';
import { invalidateNativeAccount } from '../nativeAccountGuard';
beforeEach(() => { fixture.state = { vendors: [{ key: 'workbuddy-agent', enabled: true }], models: [], mappings: [] }; fixture.available = true; });
describe('native account media catalog', () => {
  it('drops cached and in-flight capabilities after the account changes', async () => {
    const previous = await getNativeMediaStatus('workbuddy', true);
    expect(previous.capabilities.find(c => c.kind === 'image')?.available).toBe(true);
    const pending = getNativeMediaStatus('workbuddy', true);
    invalidateNativeAccount('workbuddy');
    fixture.available = false;
    const next = getNativeMediaStatus('workbuddy');
    await expect(pending).rejects.toThrow('账号状态已变化');
    expect((await next).capabilities.some(c => c.available)).toBe(false);
    expect((await getNativeMediaStatus('workbuddy')).capabilities.some(c => c.available)).toBe(false);
  });
  it('keeps image/video enablement independent and leaves text enablement untouched', async () => {
    await getNativeMediaStatus('workbuddy', true);
    await setNativeMediaEnabled('workbuddy', 'image', true);
    expect(fixture.state.vendors.find(v => v.key === 'workbuddy-native-image')?.enabled).toBe(true);
    expect(fixture.state.vendors.find(v => v.key === 'workbuddy-native-video')?.enabled).toBe(false);
    expect(fixture.state.vendors.find(v => v.key === 'workbuddy-agent')?.enabled).toBe(true);
    await setNativeMediaEnabled('workbuddy', 'video', true);
    await setNativeMediaEnabled('workbuddy', 'image', false);
    expect(fixture.state.vendors.find(v => v.key === 'workbuddy-native-video')?.enabled).toBe(true);
  });
  it('discovers new model IDs and preserves user toggles through removal/reappearance', () => {
    const model = { id: 'future-image-v7', name: 'Future Image', modes: ['text_to_image' as const] };
    reconcileNativeModels('workbuddy', 'image', [model], true);
    fixture.state.models[0].enabled = false;
    reconcileNativeModels('workbuddy', 'image', [], true);
    reconcileNativeModels('workbuddy', 'image', [model], true);
    expect(fixture.state.models[0].enabled).toBe(false);
    expect(fixture.state.models[0].meta).toHaveProperty('nativeMedia.model', 'future-image-v7');
    fixture.state.models[0].enabled = true;
    reconcileNativeModels('workbuddy', 'image', [], true);
    expect(fixture.state.models[0].enabled).toBe(false);
    reconcileNativeModels('workbuddy', 'image', [model], true);
    expect(fixture.state.models[0].enabled).toBe(true);
  });
  it('preserves the existing Codex image integration instead of replacing its mappings', () => {
    fixture.state.vendors.push({ key: 'codex-local', enabled: true });
    fixture.state.models.push({ modelKey: 'codex-imagegen', enabled: true });
    fixture.state.mappings.push({ id: 'existing-codex', create: { parser: 'codex-cli-image' } });
    reconcileNativeModels('codex', 'image', [], true);
    expect(fixture.state.vendors.find(v => v.key === 'codex-local')?.enabled).toBe(true);
    expect(fixture.state.models).toHaveLength(1); expect(fixture.state.mappings).toHaveLength(1);
  });
  it('does not enable a logged-out account or an unsupported native video route', async () => {
    fixture.available = false; await getNativeMediaStatus('workbuddy', true);
    await expect(setNativeMediaEnabled('workbuddy', 'image', true)).rejects.toThrow();
    await expect(setNativeMediaEnabled('codex', 'video', true)).rejects.toThrow('尚未确认');
  });
});
