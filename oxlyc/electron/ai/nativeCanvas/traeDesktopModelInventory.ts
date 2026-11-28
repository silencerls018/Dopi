import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NativeCanvasModel, NativeCanvasModels } from '../../shared/nativeCanvas';
import { connectTraeDesktopBridge, type DesktopObject } from './traeDesktopBridge';
import { discoverTraeDesktopEntry, TraeDesktopDiscoveryError } from './traeDesktopDiscovery';
import { readIdleTraeDesktopModels } from './traeDesktopPool';
import { TRAE_CN_DESKTOP_RELEASE } from '../../shared/canvasClientSetup';

export const TRAE_DESKTOP_NOTE = 'TRAE CN 专用窗口连接后自动最小化，连续对话复用后台连接；首次启动可能短暂显示窗口。最多保留一个空闲窗口，空闲 15 分钟后释放。支持画布工具和本条选中 Skill 的只读资源，暂不执行 Skill 脚本。网络沿用 TRAE 设置。';
export function traeDesktopModels(value: DesktopObject): NativeCanvasModel[] {
  if (value.loggedIn !== true || !Array.isArray(value.models)) return [];
  return value.models.flatMap(model => {
    if (!model || typeof model !== 'object' || typeof model.id !== 'string' || typeof model.name !== 'string' || model.status === false) return [];
    const config = model.reasoning_effort_config;
    const levels = config?.support_thinking === true && Array.isArray(config.options) && config.options.every((item: unknown) => typeof item === 'string' && item.length > 0)
      ? [...new Set(config.options as string[])] : undefined;
    const defaultLevel = levels?.includes(config.default_level) ? config.default_level as string : undefined;
    return [{ id: model.id, name: typeof model.display_name === 'string' ? model.display_name : model.name,
      ...(model.is_default === true ? { isDefault: true } : {}), ...(levels?.length && defaultLevel ? { reasoningEfforts: levels, defaultReasoningEffort: defaultLevel } : {}) }];
  });
}
export function createTraeDesktopCanvasModelInventory(dependencies: { connect?: typeof connectTraeDesktopBridge; discover?: typeof discoverTraeDesktopEntry } = {}) {
  let cached: { at: number; value: NativeCanvasModels } | undefined, loading: Promise<NativeCanvasModels> | undefined;
  return async (force = false): Promise<NativeCanvasModels> => {
    if (!force && cached && Date.now() - cached.at < 5 * 60_000) return cached.value;
    if (loading) return loading;
    loading = (async () => {
      let installed = false;
      try {
        const entry = await (dependencies.discover || discoverTraeDesktopEntry)({ force });
        if (!entry) return { installed: false, loggedIn: false, message: `请下载 TRAE CN 个人桌面版 ${TRAE_CN_DESKTOP_RELEASE.version}，安装后使用个人账号登录。`, models: [] };
        installed = true;
        const existing = !dependencies.connect ? await readIdleTraeDesktopModels(entry, AbortSignal.timeout(60_000)) : undefined;
        if (existing) return { installed: true, loggedIn: existing.loggedIn === true, models: traeDesktopModels(existing),
          message: existing.loggedIn === true ? '' : '请先在 TRAE CN 桌面版登录个人账号', capabilityNote: TRAE_DESKTOP_NOTE };
        const workspace = path.join(os.tmpdir(), 'oxlyc-trae-desktop-inventory-workspace'); fs.mkdirSync(workspace, { recursive: true });
        const bridge = await (dependencies.connect || connectTraeDesktopBridge)(workspace, AbortSignal.timeout(60_000), { entry });
        try {
          const metadata = await bridge.request('renderer', 'models'), models = traeDesktopModels(metadata);
          return { installed: true, loggedIn: metadata.loggedIn === true,
            message: metadata.loggedIn === true ? models.length ? '' : 'TRAE CN 暂未返回可用模型' : '请先在 TRAE CN 桌面版登录个人账号',
            capabilityNote: TRAE_DESKTOP_NOTE, models };
        } finally { await bridge.close(); }
      } catch (error) {
        return { installed: installed || error instanceof TraeDesktopDiscoveryError && error.installed, loggedIn: false,
          message: error instanceof Error ? error.message : 'TRAE CN 连接失败', models: [] };
      }
    })();
    try { const value = await loading; cached = { at: Date.now(), value }; return value; } finally { loading = undefined; }
  };
}
