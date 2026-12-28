import { waitForDesktopStartup } from '../desktopStartupReadiness';
import { waitForPortableRuntimeReady } from '../ai/hermes/portableRuntimeBinding';
import { sourceText } from '../i18n/uiText'
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ipcMain, type WebContents } from 'electron';
import { botModelSync, reconcileBotSession, switchIndividualBotModel, switchIndividualBotReasoning } from './globalBotModels';
import { serializeBotModelChange } from './botModelSync';
import { projectDirById } from '../projects/repository';
import { hermesActiveProfile } from '../ai/hermes/hermesHome';
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager';
import { ensureAllRoleProfiles } from '../ai/hermes/roleProfileSync';
import { handleBotModelRequest } from './desktopBotModels';
import { callHermesProfile } from './hermesProfileBridge';
import { ensureFilmProjectAgentsFile } from '../workspace/projectAgents';
import { beginDesktopBotMutation, getDesktopBotWorkRevision, markDesktopBotSessionStopped, observeDesktopBotEvent, registerDesktopBotHome, trackDesktopBotSession, trackDesktopBotGroups, forgetDesktopBotGroups } from './desktopBotWorkState';
import { handleDesktopBotFile } from './desktopBotFiles';
import { handleDesktopBotClipboard } from './desktopBotClipboard';
import { backupDesktopBotGroup } from './desktopBotGroupBackup';
import { DesktopBotProjectScope, sameBotProjectDirectory, type BotProjectScope } from './desktopBotProjectScope';
import { ensureBotDramaServer, ensureProjectBotCanvasServer, ensureProjectBotHome, projectBotHome, projectBotProfileHome } from './projectBotHome';
import { withBotAgentReplies } from './desktopBotReplies';
import { archiveDirectorInput } from '../capabilityCore/crewHandoff';
import { withCreationBotInput } from './creationBotInput';
import { withProjectOperation } from '../projects/projectResetGuard';
import { projectTaskResetAt } from '../projects/projectTaskReset';
import { hasBundledRoleDefaults, restoreBundledRoleDefaults } from '../roles/roleDefaults';
import { providerActivities, sameProviderHome } from '../ai/providerActivity';
import { ensureProviderActivityPlugin } from '../ai/hermes/providerActivityPlugin';
import { capabilityRpcRequest, isCapabilityRpcMethod } from './capabilityRpc';
import { assertDesktopBotRpcParams } from './desktopBotRpcParams';
import { captureBotShotModelAnswer, forgetBotShotModelQuestion, trackBotShotModelQuestion } from './shotBlockingModelAnswers';

const MANAGED = new Set(['oxlyc', 'film-director', 'gaffer', 'cinematographer', 'production-designer', 'screenwriter', 'oxlyc-bot-jubao', 'oxlyc-bot-jingzai']);
const LOCAL_REQUEST_KINDS = new Set(['prepare', 'file', 'clipboard', 'work-state', 'storage', 'defaults-available', 'restore-defaults']);
// The official Bots UI owns group negotiation and lifecycle. Forward its
// explicit RPC surface through the same project-owned home as direct chats.
// Screen capability/preview reads use the native platform verdict. Display
// control and streaming need their own complete transport and remain gated.
const RPC = /^(profiles\.(list|create|configure|describe|get_asset|set_asset|delete|sessions)|groups\.(capabilities|list|create|state|send|rename|context|log|disband|stop|continue|retry|discard|approve|attachment\.(upload|download))|session\.(create|resume|title|list|set_hidden|interrupt|delete|compact|cwd\.set|info|model|steer|redirect|control(?:\.read)?|usage|events\.since)|display\.(status|thumbnail)|subagent\.(list|tail)|process\.(list|kill)|prompt\.(submit|cancel|resolve_unknown|steer_queued|replace_queued)|approval\.(respond|pending|received)|message\.react|reload\.mcp|setup\.runtime_check|cli\.exec|request\.answer|clarify\.lock|skills\.manage|mcp\.catalog|model\.(options|set)|config\.(get|set)|commands\.catalog|complete\.(path|slash)|image\.(generate|attach_bytes|detach)|file\.attach|pet\.[a-z_]+|cron\.[a-z_]+)$/;

function projectScope(id: string): BotProjectScope {
  const dir = projectDirById(id);
  if (!dir) throw new Error('请先打开一个已保存的项目');
  return { id, dir, storage: path.join(dir, '.oxlyc', 'hermes-bots.json') };
}

function readStorage(file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) return {};
  const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('BOT 群聊存档损坏，请保留原文件后修复');
  return value as Record<string, unknown>;
}

function writeStorage(file: string, storage: Record<string, unknown>): void {
  const json = JSON.stringify(storage);
  if (Buffer.byteLength(json) > 32 * 1024 * 1024) throw new Error('群聊存档过大，未覆盖原存档');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, json, 'utf8'); fs.renameSync(temporary, file); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

export function registerDesktopBotIpc(): void {
  const initialized = new Set<string>();
  const initializing = new Map<string, Promise<void>>();
  async function initializeProject(scope: BotProjectScope, resetAt: number): Promise<void> {
    const key = JSON.stringify([scope.id, scope.dir, resetAt]);
    if (initialized.has(key)) return;
    let pending = initializing.get(key);
    if (!pending) {
      pending = (async () => {
        // Let the official renderer paint before doing synchronous filesystem
        // preparation. Every backend request still awaits this same project gate.
        await new Promise<void>(resolve => setImmediate(resolve));
        await ensureAllRoleProfiles(scope.id);
        ensureFilmProjectAgentsFile(scope.dir);
        await ensureProjectBotHome(scope);
        initialized.add(key);
      })().finally(() => initializing.delete(key));
      initializing.set(key, pending);
    }
    await pending;
  }
  const ownership = new DesktopBotProjectScope((profile, request, scope) => hermesRuntimeManager.requestHomeDesktopApi(projectBotHome(scope), profile, request));
  const subscriptions = new Map<number, { sender: WebContents; projectId: string; home: string; profiles: Set<string> }>();
  const groupSenders = new Set<number>();
  providerActivities.onChange(({ home, session, activity }) => {
    for (const subscription of subscriptions.values()) {
      if (subscription.sender.isDestroyed()) continue;
      for (const profile of subscription.profiles) {
        const profileHome = profile === 'default' ? subscription.home : path.join(subscription.home, 'profiles', profile);
        if (sameProviderHome(home, profileHome)) subscription.sender.send('oxlyc:bots:desktop-event', {
          projectId: subscription.projectId, profile,
          event: { type: 'oxlyc.provider-activity', session_id: session, payload: { activity } },
        });
      }
    }
  });
  botModelSync.onChange((route, session, status) => {
    for (const subscription of subscriptions.values()) if (!subscription.sender.isDestroyed() && subscription.home === route.home) {
      subscription.sender.send('oxlyc:bots:desktop-event', { projectId: subscription.projectId, profile: route.profile,
        event: { type: 'oxlyc.model-sync', session_id: session, payload: status } });
    }
  });
  hermesRuntimeManager.onDesktopEvent((profile, event, home) => {
    if (home) event = botModelSync.event({ home, profile }, event);
    if (home && event.type === 'server.request') event = { ...event, payload:trackBotShotModelQuestion(home,profile,event.payload) };
    if (home && event.type === 'request.cancel' && event.payload && typeof event.payload === 'object') {
      const cancel = event.payload as Record<string,unknown>;
      forgetBotShotModelQuestion(home,profile,cancel.request_id ?? cancel.id);
    }
    // Compression can rotate the durable session while the desktop runtime ID
    // stays stable. The native info event is authoritative for that transition.
    if (home && event.type === 'session.info' && event.payload && typeof event.payload === 'object') {
      const payload = event.payload as Record<string, unknown>;
      if (typeof payload.stored_session_id === 'string' && payload.stored_session_id) {
        const profileHome = profile === 'default' ? home : path.join(home, 'profiles', profile);
        event = { ...event, payload: { ...payload,
          oxlyc_provider_activity: providerActivities.read(profileHome, payload.stored_session_id) } };
      }
    }
    observeDesktopBotEvent(profile, event, home);
    for (const subscription of subscriptions.values()) {
      if (!subscription.sender.isDestroyed() && subscription.profiles.has(profile) && home === subscription.home) {
        subscription.sender.send('oxlyc:bots:desktop-event', { projectId: subscription.projectId, profile, event });
      }
    }
  });
  ipcMain.handle('oxlyc:bots:desktop', async (event, payload: Record<string, unknown>) => {
    const projectId = payload.projectId;
    if (typeof projectId !== 'string' || !projectId) throw new Error('请先打开一个已保存的项目');
    const kind = String(payload.kind || '');
    // Startup and runtime downloads do not use this project's folder. A refresh
    // waiting here can use its new path if the user renames the project meanwhile.
    if (!LOCAL_REQUEST_KINDS.has(kind)) {
      await waitForDesktopStartup('bot');
      await waitForPortableRuntimeReady();
    }
    return withProjectOperation(projectId, async () => {
    const scope = projectScope(projectId);
    const resetAt = projectTaskResetAt(scope.id);
    if (kind !== 'prepare' && Number(payload.resetAt || 0) !== resetAt) throw new Error('当前项目记录已清空，请重新打开 BOT 页面');
    if (kind === 'file') return handleDesktopBotFile(scope.dir, payload);
    if (kind === 'clipboard') return handleDesktopBotClipboard(payload);
    if (kind === 'work-state') {
      trackDesktopBotGroups(event.sender.id, scope.id, payload.running === true);
      if (!groupSenders.has(event.sender.id)) {
        groupSenders.add(event.sender.id);
        event.sender.once('destroyed', () => {
          groupSenders.delete(event.sender.id);
          forgetDesktopBotGroups(event.sender.id);
        });
      }
      return { ok: true };
    }
    if (kind === 'prepare') {
      // Only hydrate project-owned presentation state here. Provisioning Python
      // and native histories belongs behind the backend gate, not first paint.
      registerDesktopBotHome(scope.id, projectBotHome(scope));
      const storage = readStorage(scope.storage);
      if (!Object.hasOwn(storage, 'group-chats')) {
        storage['group-chats'] = { '虚拟剧组': {
          log: [], watermarks: {}, sessions: {}, sessionOwners: {}, stranded: {}, holds: {},
          members: [{ name: 'film-director', title: sourceText('director') }, { name: 'gaffer', title: sourceText('actingDirector') }, { name: 'cinematographer', title: sourceText('directorOfPhotography') }, { name: 'production-designer', title: sourceText('artDirector') }],
          roomId: crypto.randomUUID(), epoch: 0, running: false, syncRevision: 0,
        } };
        writeStorage(scope.storage, storage);
      }
      return { profile: hermesActiveProfile(), projectId: scope.id, projectRoot: scope.dir, storage, resetAt };
    }
    if (kind === 'storage') {
      const key = String(payload.key || '');
      if (!/^[a-z0-9_-]{1,80}$/.test(key)) throw new Error('Invalid BOT storage key');
      const storage = readStorage(scope.storage);
      if (payload.remove) delete storage[key];
      else storage[key] = payload.value;
      writeStorage(scope.storage, storage);
      return { ok: true };
    }
    const profile = String(payload.profile || hermesActiveProfile());
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error('Invalid BOT profile');
    if (kind === 'defaults-available') return { available: hasBundledRoleDefaults(profile) };
    if (kind === 'restore-defaults') {
      // The native BOT editor owns this project's profile. Never reset another
      // project's same-named BOT or the shared profile from this surface.
      const profileHome = projectBotProfileHome(scope, profile);
      if (!fs.existsSync(path.join(profileHome, 'config.yaml'))) throw new Error('BOT 已不存在，请刷新列表');
      return { ok: true, ...restoreBundledRoleDefaults(profile, { profileHome }) };
    }
    await initializeProject(scope, resetAt);
    scope.home = await ensureProjectBotHome(scope);
    ensureProviderActivityPlugin(projectBotProfileHome(scope, profile));
    registerDesktopBotHome(scope.id, scope.home);
    const rpc: typeof hermesRuntimeManager.requestProfileDesktopRpc = (owner, method, params, timeout) => hermesRuntimeManager.requestHomeDesktopRpc(scope.home!, owner, method, params, timeout);
    const api: typeof hermesRuntimeManager.requestProfileDesktopApi = (owner, request) => hermesRuntimeManager.requestHomeDesktopApi(scope.home!, owner, request);
    const route = { home: scope.home, profile };
    if (kind === 'switch-bot-model') {
      const session = typeof payload.session_id === 'string' ? payload.session_id : '';
      const model = String(payload.model || ''), provider = String(payload.provider || '');
      if (!session || !model || !provider || /\s/.test(model + provider)) throw new Error('请选择明确的 BOT 会话和模型');
      await ownership.assert(profile, session, scope);
      return switchIndividualBotModel(route, session, { model, provider }, payload.confirm_expensive_model === true);
    }
    if (kind === 'set-bot-reasoning') {
      const session = String(payload.session_id || '');
      if (!session) throw new Error('请先打开 BOT 聊天');
      await ownership.assert(profile, session, scope);
      return switchIndividualBotReasoning(route, session, String(payload.effort || ''), String(payload.model || ''));
    }
    if (['catalog-models', 'prepare-catalog-model', 'save-bot-model-default'].includes(kind)) {
      if (kind === 'save-bot-model-default') return serializeBotModelChange(() => handleBotModelRequest(profile, { ...payload, projectId: scope.id }, rpc, owner => projectBotProfileHome(scope, owner)));
      return handleBotModelRequest(profile, { ...payload, projectId: scope.id }, rpc, owner => projectBotProfileHome(scope, owner));
    }
    if (kind === 'api') {
      const request = payload.request as { path: string; method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown };
      const audioStatus = request?.path === '/api/audio/voice-live/status' && (!request.method || request.method === 'GET');
      if (!request || (!audioStatus && !/^\/api\/(profiles|sessions|config|env|skills|tools|mcp|models|model|providers|status|pet|cron|actions|analytics|learning)(?:\/|\?|$)/.test(request.path))) throw new Error(`Unsupported BOT Desktop API: ${request?.path || '(missing)'}`);
      const url = new URL(request.path, 'http://hermes.local');
      const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {};
      const owner = String(url.searchParams.get('profile') || body.profile || profile);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(owner)) throw new Error('Invalid BOT profile');
      const storedSession = /^\/api\/sessions\/([^/]+)/.exec(url.pathname)?.[1];
      if (storedSession) await ownership.assert(owner, decodeURIComponent(storedSession), scope);
      const result = await api(profile, request);
      return url.pathname === '/api/profiles/sessions' || url.pathname === '/api/sessions'
        ? ownership.filterSessions(result, owner, scope) : result;
    }
    if (kind !== 'rpc') throw new Error('Unsupported BOT request');
    const method = String(payload.method || '');
    if (!RPC.test(method) && !isCapabilityRpcMethod(method)) throw new Error(`Unsupported BOT RPC: ${method}`);
    const params = (payload.params || {}) as Record<string, unknown>;
    if (method === 'profiles.delete' && MANAGED.has(String(params.name))) throw new Error('内置剧组和基础 BOT 不能删除');
    if (method === 'profiles.delete') return callHermesProfile(method, params, projectBotProfileHome(scope, hermesActiveProfile()));
    let subscription = subscriptions.get(event.sender.id);
    if (!subscription) {
      subscription = { sender: event.sender, projectId: scope.id, home: scope.home, profiles: new Set() };
      subscriptions.set(event.sender.id, subscription);
      event.sender.once('destroyed', () => subscriptions.delete(event.sender.id));
    }
    if (subscription.projectId !== scope.id || subscription.home !== scope.home) {
      subscription.projectId = scope.id;
      subscription.home = scope.home;
      subscription.profiles.clear();
    }
    subscription.profiles.add(profile);
    const finishMutation = method === 'prompt.submit' ? beginDesktopBotMutation(scope.id) : () => {};
    try {
      const scoped = { ...params };
      const owner = String(scoped.profile || profile);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(owner)) throw new Error('Invalid BOT profile');
      assertDesktopBotRpcParams(method, scoped, owner);
      if (owner !== profile) ensureProviderActivityPlugin(projectBotProfileHome(scope, owner));
      if (method === 'process.kill') {
        // Require the native session identity so the project check cannot be
        // skipped. Hermes then checks that this process belongs to that session.
        for (const key of ['session_id', 'process_id']) {
          if (typeof scoped[key] !== 'string' || !scoped[key].trim()) throw new Error(`BOT process.kill: ${key} required`);
        }
      }
      if (typeof scoped.session_id === 'string') await ownership.assert(owner, scoped.session_id, scope, method === 'session.resume');
      if (method === 'session.cwd.set' && !sameBotProjectDirectory(scoped.cwd, scope)) throw new Error('BOT 工作目录属于其他项目，请通过项目切换打开');
      if (method === 'session.create') {
        ensureBotDramaServer(scope, owner);
        ensureFilmProjectAgentsFile(scope.dir);
        Object.assign(scoped, { cwd: scope.dir, cwd_explicit: true, source: 'desktop', follow_profile_config: true });
      }
      if (['prompt.submit', 'session.redirect'].includes(method) && typeof scoped.session_id === 'string') {
        ensureBotDramaServer(scope, owner);
        await reconcileBotSession(route, scoped.session_id);
      }
      const saveShotModelAnswer = captureBotShotModelAnswer(scope.home!,owner,method,scoped);
      if (method === 'prompt.submit') trackDesktopBotSession(scope.id, owner, String(params.session_id || ''), true, scope.home);
      if ((method === 'prompt.submit' || method === 'session.redirect') && typeof scoped.text === 'string') {
        if (payload.creationInput !== undefined) scoped.text = withCreationBotInput(scope.dir, String(scoped.session_id || ''), scoped.text, payload.creationInput);
        else if (method === 'prompt.submit' && owner === 'film-director') archiveDirectorInput(scope.dir, String(scoped.session_id || ''), scoped.text);
      }
      const snapshotRevision = getDesktopBotWorkRevision();
      if (method === 'groups.disband') {
        await backupDesktopBotGroup(scope.dir, owner, scoped.room_id,
          (readMethod, readParams) => rpc(profile, readMethod, { ...readParams, profile: owner }));
      }
      const capability = isCapabilityRpcMethod(method)
        ? capabilityRpcRequest(profile, { method, params: scoped, timeoutMs: payload.timeoutMs }) : undefined;
      let result = capability
        ? await hermesRuntimeManager.requestHomeProfileDesktopRpc(scope.home!, profile, capability.method, capability.params, capability.timeoutMs)
        : await rpc(profile, method, scoped, Number(payload.timeoutMs) || undefined);
      saveShotModelAnswer?.(result);
      if (method === 'session.interrupt' && result && typeof result === 'object' && 'status' in result && result.status === 'interrupted') {
        markDesktopBotSessionStopped(scope.id, owner, String(scoped.session_id || ''), scope.home);
      }
      if (method === 'profiles.create' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(String(scoped.name || ''))) {
        ensureProjectBotCanvasServer(scope, String(scoped.name));
        ensureBotDramaServer(scope, String(scoped.name));
        ensureProviderActivityPlugin(projectBotProfileHome(scope, String(scoped.name)));
      }
      if (method === 'session.resume' && result && typeof result === 'object' && 'session_id' in result) {
        const snapshot = result as Record<string, unknown>;
        const info = (snapshot.info || snapshot) as Record<string, unknown>;
        const sameDirectory = (dir: unknown) => path.resolve(String(dir || '')).toLowerCase() === path.resolve(scope.dir).toLowerCase();
        if (!sameDirectory(info.cwd)) {
          // The effective cwd can be a launch fallback. Check the persisted
          // workspace before binding legacy sessions with no chosen directory.
          const metadata = await api(profile, {
            path: `/api/sessions/${encodeURIComponent(String(scoped.session_id))}?profile=${encodeURIComponent(profile)}`,
          }) as { cwd?: string | null };
          if (metadata.cwd && !sameDirectory(metadata.cwd)) throw new Error('该 BOT 会话属于其他工作目录，请在原项目中打开');
          ensureFilmProjectAgentsFile(scope.dir);
          await rpc(profile, 'session.cwd.set', { session_id: result.session_id, cwd: scope.dir });
          info.cwd = scope.dir;
        }
        if (Array.isArray(snapshot.open_requests)) snapshot.open_requests = snapshot.open_requests.map(request=>trackBotShotModelQuestion(scope.home!,owner,request));
      }
      if ((method === 'session.resume' || method === 'session.create') && result && typeof result === 'object') {
        const snapshot = result as { session_id?: string; stored_session_id?: string; running?: boolean; inflight?: boolean | { status?: string } | null };
        // Native resume snapshots can retain a turn for display after it settles.
        const busy = snapshot.running ?? Boolean(snapshot.inflight && (typeof snapshot.inflight !== 'object' || snapshot.inflight.status !== 'error'));
        ownership.bind(owner, snapshot.session_id || '', scope);
        ownership.bind(owner, snapshot.stored_session_id || '', scope);
        if (typeof scoped.session_id === 'string') ownership.bind(owner, scoped.session_id, scope);
        trackDesktopBotSession(scope.id, owner, snapshot.session_id || '', busy, scope.home, snapshotRevision);
        if (snapshot.session_id) {
          const data: Record<string, unknown> = { ...(result as Record<string, unknown>),
            oxlyc_provider_activity: providerActivities.read(projectBotProfileHome(scope, owner), snapshot.stored_session_id || snapshot.session_id) };
          const info = (data.info || data) as Record<string, unknown>;
          // History stays readable on a synchronization error; the status explains the failed switch.
          await reconcileBotSession(route, snapshot.session_id, info).catch(() => undefined);
          const decorated = botModelSync.decorate(route, snapshot.session_id, info);
          result = data.info ? { ...data, info: decorated } : { ...data, ...decorated };
        }
      }
      if (method === 'session.delete') trackDesktopBotSession(scope.id, owner, String(params.session_id || ''), false, scope.home);
      if (method === 'session.list' || method === 'profiles.sessions') result = await ownership.filterSessions(result, owner, scope);
      if (method === 'session.resume' && result && typeof result === 'object') {
        result = await withBotAgentReplies(result as Record<string, unknown>, owner, String(scoped.session_id || ''), request => api(owner, request));
      }
      return result;
    } catch (error) {
      if (method === 'prompt.submit') trackDesktopBotSession(scope.id, String(params.profile || profile), String(params.session_id || ''), false, scope.home);
      // Electron does not retain custom Error fields; native Bots needs the RPC code to create missing sessions.
      if (error instanceof Error && 'code' in error && typeof error.code === 'number' && Number.isFinite(error.code)) {
        return { __oxlycRpcError: { message: error.message, code: error.code, ...('data' in error ? { data: error.data } : {}) } };
      }
      throw error;
    } finally { finishMutation(); }
    });
  });
}
