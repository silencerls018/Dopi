import { ipcMain } from "electron";
import fs from 'node:fs';
import path from 'node:path';
import { projectDirById } from '../projects/repository';
import { projectBotProfileHome } from '../bots/projectBotHome';
import { applyGlobalBotModel } from '../bots/globalBotModels';
import { globalTextApiSelection } from '../bots/globalBotReasoning';
import { canvasTextApiSelection } from '../ai/hermes/canvasTextApi';
import { checkCodexLogin, connectCodexLogin, startCodexSignIn } from './codexLogin';
import { isNativeTextBridgeEnabled, assertNativeTextCompatibility } from '../settings/nativeTextCompatibility';
import type { RoleApiType } from '../catalog/types';
import { migrateLegacyDefaultTextApi } from '../catalog/catalogStore';
import type { TextApiRef } from '../catalog/textApiSelectionContract';
import { runHermesAgentTurn } from "../ai/hermes/agentRuntime";
import { ProfileSyncError } from '../ai/hermes/profileSyncError';
import { hermesRuntimeManager } from "../ai/hermes/runtimeManager";
import { ensureRoleProfile, deleteRoleProfile, configureA2aForRoleProfiles, roleProfileHome, syncApiRuntimeToProfile } from "../ai/hermes/roleProfileSync";
import { provisionFilmCrewProfiles } from "./filmCrewProvision";
import { hasBundledRoleDefaults, restoreBundledRoleDefaults } from './roleDefaults';
import { listHermesBundledSkills, countHermesBundledSkills } from "../ai/hermes/hermesBundledSkills";
import { isUpstreamConnectionError, runDirectTextFallback } from "../ai/hermes/directTextFallback";
import {
  deleteCustomRole,
  deleteProjectStyleProfile,
  hasRoleApiPatch,
  migrateLegacyRoleTextApi,
  listProjectRoleProfiles,
  readProjectRoleProfiles,
  readProjectStyleSelection,
  readRestoredRoleSettings,
  readRoleApiSettings,
  readRoleMaintenanceState,
  resolveRoleApiRuntime,
  resolveRoleSettingsRuntime,
  readRoleWorkspaceSettings,
  saveCustomRole,
  saveProjectStyleSelection,
  saveRoleSettingsPatch,
  type GeneratedStyleProfile,
  type ProjectRoleWorkspaceSettings,
  type ProjectStyleSelection,
} from "./roleProfileStore";

function jsonFromModel(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Hermes did not return a valid profile");
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
}

async function generateJson(prompt: string, sessionKey: string): Promise<Record<string, unknown>> {
  const apiRuntime = await resolveRoleApiRuntime("", "");
  if (!apiRuntime) throw new Error("通用 API 尚未配置");
  const instructions = "你是影视制作资料研究与角色设计助手。只输出合法 JSON，不输出 Markdown，不调用工具。不得虚构具体履历事实；不确定时用风格分析措辞。";
  let result;
  try {
    const client = await hermesRuntimeManager.createClient();
    await client.assertCompatible();
    result = await runHermesAgentTurn(client, {
      prompt,
      instructions,
      sessionId: sessionKey,
      sessionKey,
      model: apiRuntime.model,
      provider: apiRuntime.provider,
      apiType: apiRuntime.apiType,
      baseUrl: apiRuntime.baseUrl,
      apiKey: apiRuntime.apiKey,
    }, { emit: () => {} });
  } catch (error) {
    if (!isUpstreamConnectionError(error)) throw error;
    try {
      result = await runDirectTextFallback({
        apiRuntime,
        prompt,
        instructions,
        conversationHistory: [],
        onDelta: () => {},
      });
    } catch (fallbackError) {
      const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      throw new Error(`角色生成失败：通用 API 连接失败。${message}`, { cause: fallbackError });
    }
  }
  return jsonFromModel(result.text);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).map((item) => item.trim()).filter(Boolean).slice(0, 8) : [];
}

async function generateStyle(kind: GeneratedStyleProfile["kind"], name: string): Promise<GeneratedStyleProfile> {
  const label = kind === "director" ? "导演" : kind === "cinematographer" ? "摄影指导" : kind === "gaffer" ? "表演指导" : kind === "screenwriter" ? "编剧" : "影片";
  const data = await generateJson(
    `请分析${label}“${name}”的可用于影视创作的高层工作方法。先确认其公开身份，避免与同名人物混淆。返回字段：identityLabel 字符串（国家/地区、职业、年代等简短辨识）；selfAddress 字符串（项目内自然称呼，如张导、李老师，不超过8字）；summary 字符串；biography 字符串；narrative、camera、performance、colorAndLight、editingAndSound、productionRules 均为字符串数组。参数要具体、可执行，不复刻具体作品，不虚构履历或私人观点。`,
    `oxlyc:style:${kind}:${Date.now()}`,
  );
  return {
    kind,
    name,
    identityLabel: String(data.identityLabel || "").trim(),
    selfAddress: String(data.selfAddress || "").trim().slice(0, 8),
    summary: String(data.summary || "").trim(),
    biography: String(data.biography || "").trim(),
    narrative: strings(data.narrative),
    camera: strings(data.camera),
    performance: strings(data.performance),
    colorAndLight: strings(data.colorAndLight),
    editingAndSound: strings(data.editingAndSound),
    productionRules: strings(data.productionRules),
  };
}

export function registerRoleProfileIpc(): void {
  ipcMain.handle('oxlyc:role-profiles:migrate-text-apis', (_event, payload: { projectId?: unknown; general?: unknown; roles?: unknown }) => {
    const ref = (value: unknown): TextApiRef | null => {
      if (!value || typeof value !== 'object') return null;
      const item = value as Record<string, unknown>;
      return typeof item.vendorKey === 'string' && item.vendorKey && typeof item.modelKey === 'string' && item.modelKey
        ? { vendorKey: item.vendorKey, modelKey: item.modelKey } : null;
    };
    const general = ref(payload?.general);
    if (general) migrateLegacyDefaultTextApi(general);
    const projectId = typeof payload?.projectId === 'string' ? payload.projectId : '';
    if (projectId && payload?.roles && typeof payload.roles === 'object') {
      const roles = payload.roles as Record<string, unknown>;
      for (const role of readProjectRoleProfiles(projectId)) {
        const choice = ref(roles[role.id]);
        if (choice) migrateLegacyRoleTextApi(projectId, role.id, choice);
      }
    }
    return { ok: true };
  });
  ipcMain.handle('oxlyc:role-profiles:text-apis', () => globalTextApiSelection());
  ipcMain.handle('oxlyc:role-profiles:canvas-text-api', (_event, preferred: unknown, direct?: unknown) =>
    canvasTextApiSelection(preferred, direct === true ? 'direct' : 'connected-only'));
  ipcMain.handle('oxlyc:role-profiles:set-default-text-api', (_event, payload: { vendorKey?: unknown; modelKey?: unknown; reasoningEffort?: unknown }) => {
    const vendorKey = typeof payload?.vendorKey === 'string' ? payload.vendorKey : '';
    const modelKey = typeof payload?.modelKey === 'string' ? payload.modelKey : '';
    if (!vendorKey || !modelKey) throw new Error('请选择一个已接入的文本模型');
    if (payload.reasoningEffort !== undefined && typeof payload.reasoningEffort !== 'string') throw new Error('请选择有效的推理档位');
    return applyGlobalBotModel({ vendorKey, modelKey, ...(typeof payload.reasoningEffort === 'string' ? { reasoningEffort: payload.reasoningEffort } : {}) });
  });
  ipcMain.handle('oxlyc:role-profiles:codex-login', () => checkCodexLogin());
  ipcMain.handle('oxlyc:role-profiles:codex-sign-in', () => startCodexSignIn());
  ipcMain.handle("oxlyc:role-profiles:create", async (_event, payload: { projectId?: unknown; name?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    const name = String(payload?.name || "").trim().slice(0, 40);
    if (!projectId || !name) throw new Error("Project and role name are required");
    // 角色创建不依赖大模型生成：LLM 未配置或生成失败时，用默认人格兜底，
    // 确保「创建角色」始终在 oxlyc 注册并把 SOUL 落盘到 Hermes Profile（唯一真身），
    // 不再因「通用 API 尚未配置」导致画布/角色列表里什么都建不出来。
    let department = "自定义剧组角色";
    let description = "影视创作协作";
    let expertise = "围绕当前剧本提供本岗位的专业判断和可执行建议。";
    try {
      const data = await generateJson(
        `为影视项目创建“${name}”剧组角色人格。返回字段：department、description、expertise，均为字符串。expertise 要包含职责边界、思考顺序、判断标准和输出格式；只处理影视创作。`,
        `oxlyc:role:${projectId}:${Date.now()}`,
      );
      department = String(data.department || department);
      description = String(data.description || description);
      expertise = String(data.expertise || expertise);
    } catch {
      // 静默降级：LLM 不可用时仍以默认值创建角色，避免「什么都没建出来」。
    }
    const role = saveCustomRole(projectId, {
      name,
      department,
      description,
      expertise,
    });
    // 新角色同步为独立 Hermes Profile（SOUL/skills/memory/.env）。
    try {
      await ensureRoleProfile(projectId, role);
    } catch {
      // Profile 同步失败不阻断角色创建（Hermes 侧仍可降级）。
    }
    // 新角色也注册为 A2A served agent（幂等）。
    try {
      await configureA2aForRoleProfiles(projectId);
    } catch {
      // A2A 配置失败不阻断角色创建。
    }
    return { ok: true, role, roles: listProjectRoleProfiles(projectId) };
  });
  ipcMain.handle("oxlyc:role-profiles:delete", (_event, payload: { projectId?: unknown; roleId?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    const roleId = String(payload?.roleId || "").trim();
    if (!projectId || !roleId) throw new Error("Project and role are required");
    deleteCustomRole(projectId, roleId);
    // 删除角色时同步删除其 Hermes Profile（不留脏数据）。
    try {
      deleteRoleProfile(roleId);
    } catch {
      // 清理失败不阻断删除主流程。
    }
    return { ok: true, roles: listProjectRoleProfiles(projectId) };
  });
  ipcMain.handle("oxlyc:role-profiles:maintenance", (_event, payload: { projectId?: unknown; scope?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    if (!projectId) throw new Error("Project is required");
    const connectionsOnly = payload.scope === 'connections';
    const roles = readProjectRoleProfiles(projectId).map(({ id, name }) => ({
      id, name, ...readRoleMaintenanceState(projectId, id, connectionsOnly),
      ...(connectionsOnly ? {} : { defaultsAvailable: hasBundledRoleDefaults(id) }),
    }));
    return { ok: true, roles };
  });
  ipcMain.handle("oxlyc:role-profiles:get-api-settings", async (_event, payload: { projectId?: unknown; roleId?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    const roleId = String(payload?.roleId || "").trim();
    if (!projectId || !roleId || !readProjectRoleProfiles(projectId).some(role => role.id === roleId)) throw new Error("Project and role are required");
    const { wikiReadEnabled: _wiki, ...settings } = await readRoleApiSettings(projectId, roleId, true, { strict: true });
    return { ok: true, settings };
  });
  ipcMain.handle("oxlyc:role-profiles:get-settings", async (_event, payload: { projectId?: unknown; roleId?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    const roleId = String(payload?.roleId || "").trim();
    if (!projectId || !roleId) throw new Error("Project and role are required");
    return { ok: true, settings: await readRoleWorkspaceSettings(projectId, roleId), defaultsAvailable: hasBundledRoleDefaults(roleId) };
  });
  ipcMain.handle('oxlyc:role-profiles:restore-defaults', async (_event, payload: { projectId?: unknown; roleId?: unknown }) => {
    const projectId = String(payload?.projectId || '').trim();
    const roleId = String(payload?.roleId || '').trim();
    if (!projectId || !roleId || !readProjectRoleProfiles(projectId).some(role => role.id === roleId)) throw new Error('Project and role are required');
    const restored = restoreBundledRoleDefaults(roleId);
    const directory = projectDirById(projectId);
    const profileHome = directory ? projectBotProfileHome({ dir: directory }, restored.profile) : '';
    let projectBackupPath: string | undefined;
    if (profileHome && fs.existsSync(path.join(profileHome, 'config.yaml'))) {
      try { projectBackupPath = restoreBundledRoleDefaults(roleId, { profileHome }).backupPath; }
      catch (error) { throw new Error(`公共岗位默认已恢复，备份位于 ${restored.backupPath}；当前项目 BOT 岗位恢复未完成：${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
    }
    return { ok: true, ...restored, ...(projectBackupPath ? { projectBackupPath } : {}), settings: readRestoredRoleSettings(projectId, roleId) };
  });
  ipcMain.handle("oxlyc:role-profiles:save-settings", async (_event, payload: {
    projectId?: unknown;
    roleId?: unknown;
    patch?: unknown;
  }) => {
    const projectId = String(payload?.projectId || "").trim();
    const roleId = String(payload?.roleId || "").trim();
    if (!projectId || !roleId) throw new Error("Project and role are required");
    const raw = payload?.patch && typeof payload.patch === "object" ? payload.patch as Record<string, unknown> : {};
    const patch: Partial<Omit<ProjectRoleWorkspaceSettings, "roleId">> = {
      ...(typeof raw.soul === "string" ? { soul: raw.soul } : {}),
      ...(typeof raw.wikiReadEnabled === "boolean" ? { wikiReadEnabled: raw.wikiReadEnabled } : {}),
      ...(Array.isArray(raw.skills) ? { skills: raw.skills } : {}),
      ...(raw.apiMode === "custom" || raw.apiMode === "general" || raw.apiMode === 'catalog' ? { apiMode: raw.apiMode as ProjectRoleWorkspaceSettings['apiMode'] } : {}),
      ...(typeof raw.catalogVendorKey === 'string' ? { catalogVendorKey: raw.catalogVendorKey } : {}),
      ...(typeof raw.catalogModelKey === 'string' ? { catalogModelKey: raw.catalogModelKey } : {}),
      ...(typeof raw.customApiBaseUrl === "string" ? { customApiBaseUrl: raw.customApiBaseUrl } : {}),
      ...(typeof raw.customApiKey === "string" && (raw.customApiKey || raw.customApiKeyUnavailable !== true)
        ? { customApiKey: raw.customApiKey } : {}),
      ...(typeof raw.customApiModel === "string" ? { customApiModel: raw.customApiModel } : {}),
      ...(['anthropic', 'openai-compatible', 'openai-responses', 'codex-login'].includes(String(raw.customApiType)) ? { customApiType: raw.customApiType as RoleApiType } : {}),
    };
    if (hasRoleApiPatch(patch) && (!patch.apiMode || patch.apiMode === 'custom') && (!patch.customApiType || patch.customApiType === 'codex-login')) {
      const previous = await readRoleApiSettings(projectId, roleId, true, { strict: true });
      const requested = { ...previous, ...patch };
      // Persona edits must preserve a dormant historical account choice. Only an
      // explicit API change requires the compatibility mode to be enabled.
      const changed = (['apiMode', 'customApiType', 'customApiModel', 'customApiKey', 'customApiBaseUrl'] as const)
        .some(key => requested[key] !== previous[key]);
      if (requested.apiMode === 'custom' && requested.customApiType === 'codex-login') {
        if (changed) assertNativeTextCompatibility();
        if (isNativeTextBridgeEnabled()) await connectCodexLogin();
      }
    }
    const { saved, apiChanged } = await saveRoleSettingsPatch(projectId, roleId, patch);
    // API 变更仅更新已存在的公共岗位模型。新岗位在首次初始化时读取项目设置。
    let syncWarning: string | undefined;
    try {
      if (patch.soul !== undefined || patch.skills !== undefined) {
        const role = readProjectRoleProfiles(projectId).find((item) => item.id === saved.roleId);
        if (role) await ensureRoleProfile(projectId, role, { throwOnError: true });
      } else if (apiChanged && readProjectRoleProfiles(projectId).some(role => role.id === saved.roleId)) {
        const home = roleProfileHome(saved.roleId);
        if (fs.existsSync(home)) syncApiRuntimeToProfile(resolveRoleSettingsRuntime(saved), home, { honorBotSelection: false });
      }
    } catch (error) {
      syncWarning = error instanceof ProfileSyncError ? error.message : new ProfileSyncError(saved.roleId, '角色配置同步', error).message;
    }
    return { ok: true, settings: saved, ...(syncWarning ? { syncWarning } : {}) };
  });
  ipcMain.handle("oxlyc:role-profiles:list", async (_event, payload: { projectId?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    const roles = listProjectRoleProfiles(projectId);
    // 打开角色列表时把全部角色同步为 Hermes Profile（幂等，失败静默）。
    if (projectId) {
      try {
        for (const role of roles) await ensureRoleProfile(projectId, role);
      } catch {
        // 同步失败不阻断列表返回。
      }
      // 首次供给岗位母版；之后刷新列表只保留 Hermes 中的用户修改。
      try {
        provisionFilmCrewProfiles();
      } catch {
        // 工具包供给失败不阻断列表返回。
      }
      // 首次供给后按用户开关应用协作配置。
      try {
        await configureA2aForRoleProfiles(projectId);
      } catch {
        // 协作配置失败不阻断列表返回。
      }
    }
    return { ok: true, roles };
  });
  ipcMain.handle("oxlyc:style-profiles:generate", (_event, payload: { kind?: unknown; name?: unknown }) => {
    const allowedKinds: GeneratedStyleProfile["kind"][] = ["director", "cinematographer", "gaffer", "screenwriter", "film"];
    const requested = String(payload?.kind || "director") as GeneratedStyleProfile["kind"];
    const kind = allowedKinds.includes(requested) ? requested : "director";
    const name = String(payload?.name || "").trim().slice(0, 80);
    if (!name) throw new Error("Style name is required");
    return generateStyle(kind, name).then((profile) => ({ ok: true, profile }));
  });
  ipcMain.handle("oxlyc:style-profiles:save", (_event, payload: { projectId?: unknown; selection?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    if (!projectId) throw new Error("Project is required");
    saveProjectStyleSelection(projectId, (payload?.selection || {}) as ProjectStyleSelection);
    return { ok: true };
  });
  ipcMain.handle("oxlyc:style-profiles:get", (_event, payload: { projectId?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    if (!projectId) throw new Error("Project is required");
    return { ok: true, selection: readProjectStyleSelection(projectId) };
  });
  ipcMain.handle("oxlyc:style-profiles:delete", (_event, payload: { projectId?: unknown; roleId?: unknown; name?: unknown }) => {
    const projectId = String(payload?.projectId || "").trim();
    const roleId = String(payload?.roleId || "").trim();
    const name = String(payload?.name || "").trim();
    if (!projectId || !roleId || !name) throw new Error("Project, role and profile name are required");
    return { ok: true, selection: deleteProjectStyleProfile(projectId, roleId, name) };
  });
  // 路线 A：返回 Hermes 原生（bundled）skills，按一级分类分组，供前端「原生 skill」
  // 折叠面板展示。只读扫描 Hermes 源码目录，不动任何 Profile。
  ipcMain.handle("oxlyc:role-profiles:native-skills", () => {
    const groups = listHermesBundledSkills();
    return { ok: true, groups, total: countHermesBundledSkills(groups) };
  });
}
