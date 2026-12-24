import { isCatalogVendorConnected } from '../shared/catalogVendorConnection';
import { readCatalog } from '../catalog/catalogStore';
import { syncMusicCredentialToCatalog } from '../catalog/elevenLabsCatalog';
import { refreshElevenLabsModels } from '../catalog/elevenLabsRemote';
import { ELEVENLABS_VENDOR, record } from '../catalog/elevenLabsSchema';
import { musicSettingsView, readMusicCatalogCredential, saveMusicSettings } from './musicSettings';
import { requestMusicPipe } from './musicTransport';
import type { MusicSettingsUpdate, MusicSettingsView } from './musicContract';

export function importSavedMusicApi(): Promise<void> {
  return syncMusicCredentialToCatalog(readMusicCatalogCredential());
}

export function musicCatalogSettingsView(): MusicSettingsView {
  const view = musicSettingsView(), state = readCatalog();
  const vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR);
  return { ...view, musicConnection: state.elevenConnection?.mode, catalogConnected: Boolean(vendor && isCatalogVendorConnected(vendor)),
    musicModels: state.models.filter(m => m.vendorKey === ELEVENLABS_VENDOR && record(record(m.meta).elevenLabs).capability === 'music')
      .map(m => ({ value: m.modelKey, label: m.modelKey })) };
}

export async function saveMusicAndSyncCatalog(value: MusicSettingsUpdate): Promise<MusicSettingsView> {
  let syncError: unknown;
  await saveMusicSettings(value, async previous => {
    try {
      await syncMusicCredentialToCatalog(readMusicCatalogCredential(), value.elevenLabsApiKey !== undefined, previous);
    } catch (error) { syncError = error; }
    // Only send an invalidation. A closed workbench loads its own copy on next startup.
    await requestMusicPipe('window', { action: 'refresh-credentials' }, 1500).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT' && error.code !== 'ECONNREFUSED') {
        console.warn('[music] 工作台凭据刷新未确认，下次打开窗口时重新读取。');
      }
    });
  });
  try {
    if (syncError) throw syncError;
    if (readCatalog().elevenConnection?.mode === 'cli') return { ...musicCatalogSettingsView(),
      catalogMessage: '设置已保存。当前选择的是 CLI，保存或移除密钥不会切换通道。' };
    const result = value.elevenLabsApiKey?.trim() ? await refreshElevenLabsModels() : null;
    const view = musicCatalogSettingsView();
    return { ...view, catalogMessage: result?.message || (view.catalogConnected ? '已保存；音乐 API 已同步到模型接入。' : '音乐设置已保存。') };
  } catch (error) {
    return { ...musicCatalogSettingsView(), catalogMessage: `音乐设置已保存，但模型同步失败：${error instanceof Error ? error.message : '请重试'}` };
  }
}
