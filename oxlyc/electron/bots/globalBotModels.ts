import fs from 'node:fs';
import path from 'node:path';
import { hermesRoot, hermesProfileHome } from '../ai/hermes/hermesHome';
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager';
import { readCatalog, setDefaultTextApi } from '../catalog/catalogStore';
import { resolveCatalogTextApi } from '../catalog/generalApiRuntime';
import type { TextApiDefault } from '../catalog/textApiSelectionContract';
import { getSettingsRoot } from '../settings/settingsRoot';
import { listRecentWorkspaces } from '../workspace/workspaceRegistry';
import { desiredBotModel, saveBotModelTarget, syncSavedBotModel, BOT_SELECTION_FILE, atomicModelWrite, assertActiveBotModel, modelDocument, type BotModelTarget } from './botModelConfig';
import { BotModelSync, serializeBotModelChange, type BotModelRoute } from './botModelSync';
import { isNativeBotVendor, nativeBotModelCapabilities } from './desktopBotModelCapabilities';
import { globalReasoningChoices, globalTextApiSelection, reasoningChoices } from './globalBotReasoning';
import { botModelOptions } from './desktopBotModels';
import { ProfileSyncError } from '../ai/hermes/profileSyncError';
import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility';

export const botModelSync = new BotModelSync((route, method, params) =>
  route.home === hermesRoot() ? hermesRuntimeManager.requestProfileDesktopRpc(route.profile, method, params, 65_000)
    : hermesRuntimeManager.requestHomeDesktopRpc(route.home, route.profile, method, params, 65_000));
const profileHome = (home: string, profile: string) => profile === 'default' ? home : path.join(home, 'profiles', profile);
const safeProfile = (profile: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile);

function existingProfiles(home: string): string[] {
  const result = fs.existsSync(path.join(home, 'config.yaml')) ? [home] : [];
  const directory = path.join(home, 'profiles');
  if (fs.existsSync(directory)) for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.isSymbolicLink() && safeProfile(entry.name)
      && !fs.existsSync(path.join(directory, '.deleted', entry.name)) && fs.existsSync(path.join(directory, entry.name, 'config.yaml'))) result.push(path.join(directory, entry.name));
  }
  return result;
}

export function applyGlobalBotModel(ref: TextApiDefault) {
  return serializeBotModelChange(async () => {
    if (!resolveCatalogTextApi(readCatalog(), ref)) throw new Error('所选文本 API 不可用');
    if (isNativeBotVendor(ref.vendorKey) && !(await nativeBotModelCapabilities(ref.vendorKey))?.available) throw new Error('所选账号尚未就绪，请先开启并检测登录');
    const previous = readCatalog();
    const sameModel = previous.defaultTextModel?.vendorKey === ref.vendorKey && previous.defaultTextModel.modelKey === ref.modelKey;
    const choices = await globalReasoningChoices(ref);
    // Account cards are the single global control for native login providers.
    const requestedEffort = choices.managedByAccount ? choices.accountReasoningEffort || 'default'
      : ref.reasoningEffort ?? (sameModel ? previous.defaultTextReasoningEffort : undefined) ?? 'default';
    if ((ref.reasoningEffort !== undefined || choices.managedByAccount) && !choices.options.includes(requestedEffort)) throw new Error('所选模型不支持此推理强度，请刷新模型列表');
    const reasoningEffort = choices.options.includes(requestedEffort) ? requestedEffort : 'default';
    setDefaultTextApi({ ...ref, reasoningEffort }, true);
    const routes = hermesRuntimeManager.startedDesktopRoutes();
    const roots = new Set([hermesRoot(), ...routes.map(route => route.home)]);
    const errors: string[] = [];
    // Registry read only: do not discover, create, garbage-collect or resurrect projects.
    for (const workspace of listRecentWorkspaces(getSettingsRoot())) {
      const home = path.join(workspace.rootPath, '.oxlyc', 'hermes-bots-native');
      const binding = path.join(home, 'oxlyc-project.json');
      if (!workspace.missing && fs.existsSync(binding)) {
        try {
          const saved = JSON.parse(fs.readFileSync(binding, 'utf8'));
          if (saved.projectId === workspace.id && path.resolve(saved.directory) === path.resolve(workspace.rootPath)) roots.add(home);
        } catch { errors.push(`${workspace.name}：无法读取 BOT 项目归属`); }
      }
    }
    let profiles = 0;
    for (const home of roots) {
      let targets: string[];
      try { targets = existingProfiles(home); }
      catch (error) { errors.push(`${path.basename(home)}：${error instanceof Error ? error.message : String(error)}`); continue; }
      for (const target of targets) {
        try { syncSavedBotModel(target); profiles++; }
        catch (error) { errors.push(new ProfileSyncError(path.basename(target), '保存模型与推理强度', error).message); }
      }
    }
    let sessions = 0, pending = 0;
    // Only already-started backends. Unopened BOTs adopt the durable generation on next open.
    const results = await Promise.allSettled(routes.map(async route => {
      const rpc = (method: string, params: Record<string, unknown>) => route.home === hermesRoot()
        ? hermesRuntimeManager.requestProfileDesktopRpc(route.profile, method, params, 65_000)
        : hermesRuntimeManager.requestHomeDesktopRpc(route.home, route.profile, method, params, 65_000);
      const live = await rpc('session.active_list', {}) as { sessions?: Array<{ id?: string }> };
      if (!Array.isArray(live.sessions)) throw new Error(`${route.profile}：无法读取活动会话`);
      for (const row of live.sessions) {
        if (!row.id) continue;
        try {
          const info = await botModelSync.info(route, row.id);
          const owner = String(info.profile_name || route.profile);
          if (!safeProfile(owner)) throw new Error('BOT 岗位归属无效');
          const target = desiredBotModel(profileHome(route.home, owner));
          if (!target) continue;
          await botModelSync.reconcile(route, row.id, target, info);
          sessions++; if (botModelSync.status(route, row.id)?.pending) pending++;
        } catch (error) { errors.push(`${route.profile}：${error instanceof Error ? error.message : String(error)}`); }
      }
    }));
    for (const result of results) if (result.status === 'rejected') errors.push(String(result.reason?.message || result.reason));
    return { ...await globalTextApiSelection(), botSync: { profiles, sessions, pending, errors } };
  });
}

/** A BOT-only effort change uses the same native deferred transaction as models. */
export function switchIndividualBotReasoning(route: BotModelRoute, session: string, effort: string, expectedModel: string) {
  return serializeBotModelChange(async () => {
    const info = await botModelSync.info(route, session);
    const status = botModelSync.status(route, session);
    const current = status?.pending || status?.actual || { model: String(info.model || ''), provider: String(info.provider || '') };
    if (!current.model || current.model !== expectedModel) throw new Error('模型已变化，请在当前模型中重新选择档位');
    const home = profileHome(route.home, route.profile);
    const rpc = (_profile: string, method: string, params: Record<string, unknown>, timeout = 65_000) =>
      hermesRuntimeManager.requestHomeDesktopRpc(route.home, route.profile, method, params, timeout);
    const options = await botModelOptions(route.profile, { session_id: session, model: current.model, provider: current.provider }, rpc, () => home);
    const owner = options.providers.find(row => row.models.includes(current.model) && (row.slug === current.provider || row.aliases?.includes(current.provider)));
    if (!owner || !reasoningChoices(owner.capabilities?.[current.model] || {}).options.includes(effort)) throw new Error('当前模型不支持此推理档位，请刷新模型列表');
    const target = { model: current.model, provider: current.provider, reasoningEffort: effort };
    const files = [path.join(home, 'config.yaml'), path.join(home, BOT_SELECTION_FILE)];
    const before = files.map(file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    try {
      // Default/future tiers use native config re-resolution at model-switch time.
      saveBotModelTarget(home, target);
      const desired = desiredBotModel(home)!;
      const result = await botModelSync.switch(route, session, target, desired.selectionId, true, info);
      if (result.confirm_required) throw new Error('推理档位切换尚未完成，请在当前 BOT 中重试');
      return { ...result, modelSync: botModelSync.status(route, session) };
    } catch (error) {
      files.forEach((file, index) => { if (before[index] === null) fs.rmSync(file, { force: true }); else atomicModelWrite(file, before[index]!); });
      throw error;
    }
  });
}

export function reconcileBotSession(route: BotModelRoute, session: string, info?: Record<string, unknown>) {
  return serializeBotModelChange(async () => {
    const sessionHome = (snapshot?: Record<string, unknown>) => {
      const owner = String(snapshot?.profile_name || route.profile);
      if (!safeProfile(owner)) throw new Error('BOT 岗位归属无效');
      return route.home === hermesRoot() ? hermesProfileHome(owner) : profileHome(route.home, owner);
    };
    let home = sessionHome(info);
    let target = fs.existsSync(path.join(home, 'config.yaml')) ? desiredBotModel(home) : null;
    if (!isNativeTextBridgeEnabled()) {
      // A historical session can pin an account independently of the profile's
      // default and selection marker. Read its identity before another turn.
      info ??= await botModelSync.info(route, session);
      const actualHome = sessionHome(info);
      if (actualHome !== home) {
        home = actualHome;
        target = fs.existsSync(path.join(home, 'config.yaml')) ? desiredBotModel(home) : null;
      }
      const { doc } = modelDocument(home);
      assertActiveBotModel(info, doc);
      const pending = botModelSync.status(route, session)?.pending;
      if (pending) assertActiveBotModel(pending, doc);
    }
    if (target) await botModelSync.reconcile(route, session, target, info);
  });
}

export function switchIndividualBotModel(route: BotModelRoute, session: string, target: BotModelTarget, confirmed: boolean) {
  return serializeBotModelChange(async () => {
    assertActiveBotModel(target, modelDocument(profileHome(route.home, route.profile)).doc);
    const result = await botModelSync.switch(route, session, target, 'manual', confirmed);
    if (!result.confirm_required) {
      const home = profileHome(route.home, route.profile);
      saveBotModelTarget(home, target);
      const desired = desiredBotModel(home);
      if (desired) botModelSync.stamp(route, session, desired.selectionId);
    }
    return { ...result, modelSync: botModelSync.status(route, session) };
  });
}
