import { CANVAS_ASSISTANT_ID } from '../../shared/canvasAssistant';
import { watchCanvasProjectWindow } from '../canvasProjectWindow';
import { requireActiveDramaDraft, reserveDramaDraftSegment } from '../../dramaAssets/draftLease';
import { isDramaDraftThread } from '../../shared/dramaSkill';
import { trackAssistantUsage } from '../nativeCanvas/usage';
import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import { dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { canvasOperatingGuidance } from '../../shared/canvasOperatingGuidance';
import { feedbackTurnInstruction, isAssetFeedbackMode } from '../../shared/canvasAssetFeedback';
import { ensureCanvasAssistantProfile } from './canvasAssistantProfile';
import { resolveCanvasTextApi } from './canvasTextApi';
import { resolveNativeCanvasSkills } from '../nativeCanvas/skills';
import { hermesProfileHome } from './hermesHome';
import { beginCanvasAssistantTurn, scopedCanvasParams, assertCanvasSkillEntryRead } from '../../capabilityCore/canvasAssistantScope';
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId';
import type { RoleApiRuntime } from '../../roles/roleProfileStore';
import { assertProjectNotResetting } from '../../projects/projectResetGuard';
import crypto from "node:crypto";
import fs from "node:fs";
import { ipcMain, webContents as electronWebContents } from "electron";
import type { WebContents } from "electron";
import path from "node:path";
import { beginTurnTrace, traceChatEvent } from "../../events/agentChatTrace";
import { runHermesAgentTurn, type HermesAgentTurnEvent } from "./agentRuntime";
import { HermesClient } from "./client";
import { readHermesConnectionConfig } from "./connectionConfig";
import { formatMemoryForPrompt, getProjectMemory } from "../../memory/projectMemory";
import { formatRoleKnowledgeForPrompt, getRoleKnowledge } from "../../memory/roleKnowledge";
import { desktopT } from "../../i18n";
import { projectDirById } from "../../projects/repository";
import { ensureFilmProjectAgentsFile } from "../../workspace/projectAgents";
import { projectBoardContext } from "../../kanban/projectBoard";
import { CHAT_CHOICE_INSTRUCTIONS } from "./chatChoiceInstructions";
import { canvasMcpInstructions } from "./canvasMcpInstructions";
import {
  readProjectStyleForPrompt,
  readRoleSoul,
  readRoleWikiPolicyPrompt,
  readRoleWorkspaceSettings,
  roleWikiHasContent,
  resolveRoleApiRuntime,
} from "../../roles/roleProfileStore";
import { isUpstreamConnectionError, runDirectTextFallback, type DirectTextFallbackInput } from "./directTextFallback";
import type { HermesAgentTurnResult } from "./agentRuntime";
import { readCollaborationSettings } from "../../settings/collaborationSettings";
import { botExecutionKey } from "../../bots/botSessionIdentity";
import { ProfileSyncError } from './profileSyncError';
import { hermesCanvasAttachmentContent, prepareHermesCanvasAttachments } from './canvasAttachments';
import { canvasAttachmentManifest } from '../../shared/canvasAttachments';

type ChatHistoryMessage = { role: "user" | "assistant"; content: string };

type HermesIpcSession = {
  sessionId: string;
  webContentsId: number;
  abortController: AbortController;
  projectId: string;
  roleId: string;
  client?: HermesClient;
  runId?: string;
  approvals?: Map<string, (approved: boolean) => void>;
  releaseCanvasTurn?: () => void;
  independentDraft?: boolean;
  windowDetached?: boolean;
};

export type HermesAgentChatIpcDeps = {
  ensureCanvasProfile?: typeof ensureCanvasAssistantProfile;
  connectCodexLogin?: () => Promise<void>;
  createClient?: () => HermesClient | Promise<HermesClient>;
  /** 创建指向「角色独立 Hermes Profile」的客户端（multiplex 模式）。 */
  createRoleClient?: (roleId: string) => HermesClient | Promise<HermesClient>;
  createBotClient?: (botId: string) => HermesClient | Promise<HermesClient>;
  /** 保证角色 Profile 存在并同步资产（SOUL/skills/memory/.env）。 */
  ensureRoleProfile?: (projectId: string, roleId: string, runtime?: RoleApiRuntime) => boolean;
  ensureBotProfile?: (botId: string) => { id: string; profile: string; name: string; soul: string; skills: string[]; reasoningEffort: string };
  /** 解析电影项目根目录，供 Hermes 原生加载项目 AGENTS.md。 */
  resolveProjectRoot?: (projectId: string) => string | null;
  /** 缺失时生成项目剧组总章程；不得覆盖已有文件。 */
  ensureProjectAgents?: (projectRoot: string) => unknown;
  directTextFallback?: (input: DirectTextFallbackInput) => Promise<HermesAgentTurnResult>;
};

const sessions = new Map<string, HermesIpcSession>();
const histories = new Map<string, ChatHistoryMessage[]>();
export function hasUnsettledProjectAgentWork(projectId: string): boolean {
  return [...sessions.values()].some(session => session.projectId === projectId);
}
export function clearProjectAgentHistory(projectId: string): void {
  const prefix = `oxlyc:workbench:${encodeURIComponent(projectId).replace(/%/g, '_')}:`;
  for (const key of histories.keys()) if (key.startsWith(prefix)) histories.delete(key);
}
let activeAgentWorkRevision = 0;

export function getActiveAgentWorkRevision(): number {
  return activeAgentWorkRevision;
}

/** Stop visible foreground role runs (including A2A initiated by that turn). */
export function stopActiveAgentWork(projectId: string, roleId: string, includeDrafts = false): number {
  const targetRole = roleId === "film-director" ? "director" : roleId === "production-designer" ? "art-director" : roleId;
  let stopped = 0;
  for (const session of sessions.values()) {
    if (session.independentDraft && !includeDrafts) continue;
    const sessionRole = session.roleId === "film-director" ? "director" : session.roleId === "production-designer" ? "art-director" : session.roleId;
    if (session.projectId !== projectId || sessionRole !== targetRole || session.abortController.signal.aborted) continue;
    session.abortController.abort();
    stopped += 1;
  }
  if (stopped) activeAgentWorkRevision += 1;
  return stopped;
}

export function listActiveAgentWork(): Array<{ projectId: string; roleId: string }> {
  return [...sessions.values()]
    .filter((session) => !session.abortController.signal.aborted && session.projectId && session.roleId)
    .map((session) => ({ projectId: session.projectId, roleId: session.roleId }));
}

export type CrewTurnIntent = "deliverable" | "consultation";

/**
 * 正式剧组卡只服务于明确的可落盘交付物。咨询、解释和不要求改稿的评审
 * 必须留在当前对话，避免一句“这个提示词有什么问题”也误建整套任务。
 */
export function classifyCrewTurnIntent(prompt: string): CrewTurnIntent {
  const source = prompt.trim();
  if (!source) return "consultation";
  const deliverable =
    /(?:最终|视频|图像|图片|生图|电影|影视)?提示词(?:文件)?|资产(?:设计|方案|清单|规格)|美术方案|(?:角色|人物|场景|道具|服化道)(?:设定|方案)|(?:电影|影视|视频)?(?:镜头|片段|短片)|(?:角色|人物)(?:三视图|立绘|定妆图|概念图)|(?:场景|道具|服化道)(?:图|表|清单)|分镜(?:图|稿|表)?|故事板|\b(?:final\s+)?prompts?\b|\basset\s+(?:plan|design|proposal|specification|list)\b/i;
  if (!deliverable.test(source)) return "consultation";

  // A bare leading “做…” is ambiguous: it can be an imperative (“做一个三视图”) or
  // the topic of an advice question (“做一个三视图需要注意什么？”). Keep the latter
  // in chat unless the user also uses an unambiguous request prefix such as 请/帮我/给我.
  const unambiguousRequestPrefix =
    /^(?:请(?:直接)?|帮我|给我|替我|现在|直接|我要|我需要|我想要|希望得到)|\b(?:please|can\s+you|could\s+you|would\s+you|i\s+(?:want|need|would\s+like))\b/i;
  const adviceQuestion =
    /(?:需要|应当|应该|该|最好|通常|一般).{0,16}(?:注意(?:什么|哪些)?|怎么|怎样|如何|安排|处理|设计|制作)|(?:需要注意(?:什么|哪些)?|有(?:什么|哪些)(?:注意事项|问题|建议|技巧|方法))\s*[？?]?$/i;
  if (adviceQuestion.test(source) && !unambiguousRequestPrefix.test(source)) return "consultation";

  const explicitRequest =
    /^(?:请\s*)?(?:生成|创建|制作|做|产出|编写|写出|写一|改写|重写|修改|优化|完善|润色|调整|修订|输出|导出|保存|设计)|(?:请(?:直接)?|帮我|给我|替我|现在|直接)\s*(?:生成|创建|制作|做(?:一|个|份|套)?|产出|编写|写出|写一|改写|重写|修改|优化|完善|润色|调整|修订|输出|导出|保存|设计)|(?:我要|我需要|我想要|希望得到).{0,24}(?:提示词|资产|方案|设定|镜头|片段|短片|三视图|立绘|分镜|故事板)|\bplease\s+(?:generate|create|write|draft|rewrite|revise|modify|update|improve|refine|produce|design|export|save)\b|\b(?:can|could|would)\s+you\s+(?:generate|create|write|draft|rewrite|revise|modify|update|improve|refine|produce|design|export|save)\b|\bi\s+(?:want|need|would\s+like).{0,30}(?:prompts?|asset\s+(?:plan|design|proposal|specification|list)|shot|clip|short\s+film|storyboard|character\s+(?:turnaround|sheet))\b/i;
  if (explicitRequest.test(source)) return "deliverable";

  const followupDelivery =
    /(?:并|然后|同时|再|分析后|评审后|审阅后).{0,12}(?:生成|创建|制作|产出|编写|写出|改写|重写|修改|优化|完善|润色|调整|修订|输出|导出|保存|设计)|\b(?:and|then|after(?:wards)?)\b.{0,20}\b(?:generate|create|write|draft|rewrite|revise|modify|update|improve|refine|produce|design|export|save)\b/i;
  if (followupDelivery.test(source)) return "deliverable";

  const consultation =
    /(?:如何|怎么|为什么|是什么|什么意思|能否|可不可以|是否|解释|说明|介绍|评审|审阅|分析|点评|建议|有(?:什么|哪些)问题|\?|？)|\b(?:how|why|what|explain|review|analy[sz]e|critique|advise|can\s+(?:you|i)|should\s+i)\b/i;
  if (consultation.test(source)) return "consultation";

  return /(?:生成|创建|制作|产出|编写|写出|改写|重写|修改|优化|完善|润色|调整|修订|输出|导出|保存|设计)|\b(?:generate|create|write|draft|rewrite|revise|modify|update|improve|refine|produce|design|export|save)\b/i.test(
    source,
  )
    ? "deliverable"
    : "consultation";
}

/**
 * 让导演可靠地区分“普通 oxlyc 对话”与 dispatcher Kanban worker。
 * 普通对话没有 HERMES_KANBAN_TASK；若只靠模型猜测，它会按旧 skill 对不存在的
 * 当前卡调用 kanban_show/complete。request_id 同时给 kanban_create 提供本轮稳定的
 * 幂等键前缀，避免 API 重试重复建整套剧组任务。
 */
export function crewOrchestrationTurnContext(input: {
  roleId: string;
  projectId: string;
  requestId: string;
  projectRoot?: string;
  area?: string;
  kanbanAvailable?: boolean;
  userPrompt?: string;
  profileReady?: boolean;
  profileFailure?: string;
}): string {
  // Hermes owns collaboration; the app supplies no crew workflow instructions.
  void input;
  return "";
}

function directTextRecoveryContext(roleId: string): string {
  if (roleId !== "director" && roleId !== "film-director") return "";
  return [
    "# oxlyc direct text recovery",
    "schema: oxlyc-crew-turn/v1",
    "entry_mode: direct_text_recovery",
    "formal_crew_workflow: not_started",
    "This recovery path has no Kanban or crew-dispatch tools. State that the formal crew workflow was not started. Do not claim that any task was created, any department was dispatched, or any task id exists. Answer only with the text that can be completed now.",
  ].join("\n");
}

function sanitizedHistory(value: unknown): ChatHistoryMessage[] {
  if (!Array.isArray(value)) return [];
  const output: ChatHistoryMessage[] = [];
  for (const item of value.slice(-200)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if ((record.role !== "user" && record.role !== "assistant") || typeof record.content !== "string") continue;
    if (!record.content.trim()) continue;
    output.push({ role: record.role, content: record.content });
  }
  return output;
}

function sendEvent(session: HermesIpcSession, event: unknown): void {
  traceChatEvent(session.sessionId, event);
  if (session.windowDetached) return;
  const target: WebContents | undefined = electronWebContents.fromId(session.webContentsId) || undefined;
  if (!target || target.isDestroyed()) return;
  target.send("oxlyc:agents:chatV2:event", { sessionId: session.sessionId, event });
}

function mapTurnEvent(session: HermesIpcSession, event: HermesAgentTurnEvent): void {
  if (event.type === "content-delta") {
    sendEvent(session, { type: "content-delta", delta: event.delta });
  } else if (event.type === "error") {
    sendEvent(session, { type: "error", message: event.message });
  } else {
    sendEvent(session, { type: "runtime-status", status: event.status, label: event.label });
  }
}

/**
 * Drop-in replacement for the old chatV2 IPC names. Main must register either
 * this module or agentChatV2Ipc, never both. Hermes is fail-closed: every turn
 * first verifies the dedicated profile exposes no host toolsets.
 */
export function registerHermesAgentChatIpc(deps: HermesAgentChatIpcDeps = {}): void {
  const createClient = deps.createClient || (() => new HermesClient(readHermesConnectionConfig()));
  const directTextFallback = deps.directTextFallback || runDirectTextFallback;
  const createRoleClient = deps.createRoleClient || createClient;
  const createBotClient = deps.createBotClient || createClient;
  const ensureRoleProfile = deps.ensureRoleProfile;
  const ensureBot = deps.ensureBotProfile;
  const resolveProjectRoot = deps.resolveProjectRoot || projectDirById;
  const ensureProjectAgents = deps.ensureProjectAgents || ensureFilmProjectAgentsFile;

  ipcMain.handle("oxlyc:agents:chatV2:start", async (event, payload: Record<string, unknown>) => {
    assertProjectNotResetting(String(payload.projectId || '').trim());
    const sessionId = `hermes-${crypto.randomUUID()}`;
    const session: HermesIpcSession = {
      sessionId,
      webContentsId: event.sender.id,
      abortController: new AbortController(),
      projectId: String(payload.projectId || "").trim(),
      roleId: String(payload.botId ? `bot:${payload.botId}` : payload.roleId || "").trim(),
      independentDraft: payload.roleId === CANVAS_ASSISTANT_ID && typeof payload.draftToken === 'string',
    };
    sessions.set(sessionId, session);
    activeAgentWorkRevision += 1;
    beginTurnTrace(sessionId, payload);
    const abort = () => session.abortController.abort();
    const canvasWindow = session.roleId === CANVAS_ASSISTANT_ID;
    const releaseUsage = canvasWindow ? trackAssistantUsage('hermes', session.independentDraft ? 'drama' : 'canvas') : undefined;
    const unwatch = canvasWindow ? watchCanvasProjectWindow(event.sender, session.independentDraft ? null : session.projectId, reason => {
      if (session.windowDetached) return;
      if (reason === 'project-change') sendEvent(session, { type: 'done', reason: 'cancelled' });
      session.windowDetached = true;
      abort();
    }) : undefined;
    if (!canvasWindow) event.sender.once('destroyed', abort);

    queueMicrotask(() => {
      void (async () => {
        const sessionKey = String(payload.sessionKey || "").trim();
        const userPrompt = String(payload.prompt || "").trim();
        const selectedInput = payload.crewInput as { text?: unknown; label?: unknown } | undefined;
        const prompt = typeof selectedInput?.text === "string" && selectedInput.text.trim()
          ? `${userPrompt}\n\n${String(selectedInput.label || "剧本")}\n${selectedInput.text}`
          : userPrompt;
        if (!sessionKey) throw new Error("Hermes session key is required");
        if (!prompt) throw new Error("Hermes prompt is required");
        const sessionKeyRaw = sessionKey;
        const area = sessionKeyRaw.split(":")[3] || "";
        const projectId = String(payload.projectId || "").trim();
        const roleId = String(payload.roleId || "").trim();
        const canvasAssistant = roleId === CANVAS_ASSISTANT_ID;
        const assetFeedback = canvasAssistant && isAssetFeedbackMode(payload.assetFeedback) ? payload.assetFeedback : undefined;
        const canvasId = String(payload.canvasId || "").trim();
        if (canvasAssistant && (!projectId || !canvasId)) throw new Error("请先打开项目画布");
        let draftLease: AbortSignal | undefined;
        if (payload.draftToken !== undefined) {
          if (!canvasAssistant || payload.botId || event.senderFrame?.parent || !isDramaDraftThread(sessionKeyRaw.split(':')[5])) throw new Error('拆解会话所属的项目无效。');
          draftLease = requireActiveDramaDraft(projectId, event.sender.id, payload.draftToken);
        }
        if (!canvasAssistant && payload.attachments !== undefined && (!Array.isArray(payload.attachments) || payload.attachments.length > 0)) {
          throw new Error("Hermes text runtime does not support Dopi attachments yet; use the canvas assistant");
        }
        const attachments = canvasAssistant ? prepareHermesCanvasAttachments(payload.attachments, projectId, canvasId) : [];
        const botId = String(payload.botId || "").trim();
        const bot = botId && ensureBot ? ensureBot(botId) : null;
        let projectRoot: string | null = null;
        if (projectId && projectId !== "local") {
          try {
            projectRoot = resolveProjectRoot(projectId);
            if (projectRoot && !canvasAssistant) ensureProjectAgents(projectRoot);
          } catch {
            projectRoot = null;
          }
        }
        const canvasModel = canvasAssistant && payload.canvasTextApi ? await resolveCanvasTextApi(payload.canvasTextApi) : undefined;
        const apiRuntime = canvasModel?.runtime || resolveRoleApiRuntime(projectId, bot || canvasAssistant ? "" : roleId, {
          vendorKey: String(payload.agentVendorKey || "").trim(),
          modelKey: String(payload.agentModelKey || "").trim(),
        });
        if (!apiRuntime) throw new Error(desktopT("agent.apiNotConfigured"));
        if (apiRuntime.provider === 'openai-codex') {
          if (!deps.connectCodexLogin) throw new Error('Codex 登录连接器不可用。');
          await deps.connectCodexLogin();
        }
        if (draftLease) {
          if (!projectRoot) throw new Error('找不到拆解所属的项目目录。');
          const { runHermesDramaDraft } = await import('./dramaDraftRun');
          const releaseSegment = reserveDramaDraftSegment(draftLease);
          try {
            return await runHermesDramaDraft({ projectId, root: projectRoot, runtime: apiRuntime, threadId: sessionKeyRaw.split(':')[5],
              hostSkillReader: isBoundWritingSkillId(payload.canvasSkillId),
              reasoningEffort: canvasModel?.reasoningEffort, prompt, attachments,
              signal: AbortSignal.any([session.abortController.signal, draftLease]), createClient: createBotClient,
              emit: activity => mapTurnEvent(session, activity) });
          } finally { releaseSegment(); }
        }
        // 每个角色 = 一个 Hermes Profile：先把角色的 SOUL/skills/memory 同步进 Profile
        //（幂等；失败只记日志，不阻断对话），然后连到 /p/<roleId>。
        const isCrewDirector = roleId === "director" || roleId === "film-director";
        let roleProfileReady = !isCrewDirector;
        let profileFailure = '';
        if (!canvasAssistant && !bot && projectId && roleId && ensureRoleProfile) {
          try {
            const synchronized = ensureRoleProfile(projectId, roleId, apiRuntime);
            if (isCrewDirector) roleProfileReady = synchronized;
          } catch (error) {
            // Profile 同步失败不阻断主流程；Hermes 侧仍可用主 profile 降级。
            roleProfileReady = false;
            profileFailure = error instanceof ProfileSyncError ? error.message : new ProfileSyncError(roleId, '角色配置同步', error).message;
            console.warn('[profile-sync]', profileFailure);
            sendEvent(session, { type: 'runtime-status', status: 'tool-error', label: profileFailure });
          }
        }
        const canvasProfile = canvasAssistant ? (deps.ensureCanvasProfile || ensureCanvasAssistantProfile)({ projectId, canvasId }, apiRuntime) : null;
        if (canvasAssistant && payload.canvasSkillId !== undefined && typeof payload.canvasSkillId !== 'string') throw new Error('画布 Skill 选择无效');
        const canvasSkill = canvasAssistant && typeof payload.canvasSkillId === 'string' && payload.canvasSkillId ? resolveNativeCanvasSkills([payload.canvasSkillId])[0] : undefined;
        let writingSkillLease: Record<string, unknown> | undefined;
        if (canvasAssistant) {
          session.abortController.signal.throwIfAborted();
          session.releaseCanvasTurn = beginCanvasAssistantTurn({ projectId, canvasId, threadId: sessionKeyRaw.split(':')[5], agent: 'hermes', attachments, skillId: canvasSkill?.id, assetFeedback },
            activity => sendEvent(session, { type: 'canvas-activity', activity }));
          if (canvasSkill && isBoundWritingSkillId(canvasSkill.id)) {
            writingSkillLease = scopedCanvasParams({ projectId, canvasId }, 'canvas.skill', { name: canvasSkill.id });
          }
          session.abortController.signal.addEventListener('abort', session.releaseCanvasTurn, { once: true });
        }
        const client = canvasProfile ? await createBotClient(canvasProfile) : bot ? await createBotClient(bot.profile) : roleId ? await createRoleClient(roleId) : await createClient();
        session.client = client;
        const profileProbe = await client.assertCompatible(session.abortController.signal);
        const formalKanbanAvailable = profileProbe.toolsets.some(
          (toolset) => toolset.name === "kanban" && toolset.enabled && toolset.tools.includes("kanban_create"),
        );
        // Both creative entries use the role's native tools. The area selects
        // display/context only; it must not prohibit a requested canvas delivery.
        // 通过 sessionKey 的 area 段识别（oxlyc:workbench:<projectId|local>:<area>:<roleId>:<threadId>）。
        // Profile 同步器已把 oxlyc MCP 注册进官方配置；/v1/toolsets 按官方设计不枚举
        // 默认 MCP server，因此这里只按界面区域路由，不依赖私有 capability 或探测字段。
        const oxlycToolsEnabled = area === "generation" || (area === "creation" && !!roleId);
        let projectMemory = "";
        let roleKnowledge = "";
        let roleWikiPolicy = "";
        let roleWikiContentAvailable = false;
        let roleSoul = "";
        let projectStyle = "";
        try {
          if (projectId && !canvasAssistant) projectMemory = formatMemoryForPrompt(getProjectMemory(projectId).facts);
          if (!canvasAssistant && !bot && projectId && roleId) roleKnowledge = formatRoleKnowledgeForPrompt(getRoleKnowledge(projectId, roleId));
          if (!canvasAssistant && !bot && projectId && roleId) {
            roleWikiContentAvailable = readRoleWorkspaceSettings(projectId, roleId).wikiReadEnabled && roleWikiHasContent(roleId);
            roleWikiPolicy = readRoleWikiPolicyPrompt(projectId, roleId);
          }
          if (!canvasAssistant && !bot && projectId && roleId) roleSoul = readRoleSoul(roleId);
          if (!canvasAssistant && !bot && projectId) projectStyle = readProjectStyleForPrompt(projectId, roleId);
        } catch {
          // Context is helpful but must never make the assistant unavailable.
        }
        const crewTurnContext = bot || canvasAssistant ? "" : crewOrchestrationTurnContext({
          roleId,
          projectId,
          requestId: sessionId,
          projectRoot: projectRoot || undefined,
          area,
          kanbanAvailable: formalKanbanAvailable,
          userPrompt: prompt,
          profileReady: roleProfileReady,
          profileFailure,
        });
        const instructions = [
          typeof payload.systemPrompt === "string" ? payload.systemPrompt : "",
          writingSkillLease && canvasSkill ? `本次按用户选中的 Skill「${canvasSkill.name}」写词。通过 tool_search 找到 oxlyc_load_canvas_skill，再用 name=${canvasSkill.id} 读取 SKILL.md。长文件返回 nextOffset 时用 offset 续读。按入口说明，以同一 name 和包内相对路径 resource 读取本次所需文件。本会话可读取该包内的文本。若完成任务必须运行脚本或查看当前工具无法读取的资源，应说明具体需要的能力。`
            : canvasAssistant ? [
            '画布助手已获得执行本次用户任务的授权。直接执行任务所需的画布操作，不重复要求用户点击审批或口头确认；涉及额度或付费生成由画布工具先在聊天提示后继续。不要扩大用户请求的生成范围。',
            '专业技能遵守本轮模式和用户范围：问答模式禁止工具时不加载，润色模式也不得扩大为创建或生成。',
            canvasCreativeSkillGuidance,
            dramaAnalysisGuidance,
            canvasOperatingGuidance,
            ...(assetFeedback ? [feedbackTurnInstruction(assetFeedback)] : []),
            canvasSkill ? `用户仅为本条消息选择了 Skill「${canvasSkill.name}」。用 oxlyc_load_canvas_skill 的 name=${canvasSkill.id} 读取正文，所需包内文本资源按返回 files 用 resource 读取。这次选择不扩大现有工具权限；需要执行脚本但无执行工具时说明限制。下一条消息未选择时不继续沿用。`
              : '本条消息没有手动选择 Skill；不要继续沿用以前消息选择的用户 Skill。',
            ...(attachments.length ? ['附件图片和视频起始帧已通过本条消息的图片内容传入；只分析实际收到的画面，视频起始帧不代表完整视频或音轨。Hermes 的 MCP 图片结果可能只是 MEDIA 文件标记，该标记本身不是你看到的图片；不能据此声称看到了其他视频帧。文档通过 oxlyc_read_chat_attachment 分页读取。'] : []),
            '需要读取专业技能时，用 tool_search 搜索 oxlyc_load_canvas_skill，再使用返回的真实工具名和 schema。',
          ].join('\n') : '',
          crewTurnContext,
          !canvasAssistant && !bot && readCollaborationSettings().sessionSearchEnabled
            ? [
                "历史会话搜索规则：不要例行或预防性搜索历史。只有用户明确引用过去内容，或当前任务缺少一项必要的历史决定时才使用 session_search。",
                `默认只采用当前项目 project_id=${projectId || "local"} 的会话；只有用户明确点名其他项目或要求搜索全部项目时，才可采用其他项目记录。`,
                "跨项目命中只能标为参考经验，必须注明来源项目，不得自动写成当前项目设定。",
              ].join("\n")
            : "",
          roleWikiPolicy,
          roleSoul,
          projectStyle,
          roleKnowledge,
          projectMemory,
          !canvasAssistant && projectRoot && fs.existsSync(path.join(projectRoot, 'AGENTS.md'))
            ? fs.readFileSync(path.join(projectRoot, 'AGENTS.md'), 'utf8') : '',
          !roleId && (area === "creation" || bot || area === "role") ? CHAT_CHOICE_INSTRUCTIONS : "",
          [
            "# oxlyc project context",
            `project_id: ${projectId || "local"}`,
            projectRoot ? `project_root: ${projectRoot}` : "",
            "Treat this project id, directory, and conversation session as the complete isolation boundary. Never read or write another project.",
          ].filter(Boolean).join("\n"),
          oxlycToolsEnabled && !writingSkillLease ? canvasMcpInstructions(projectId || "local") : "",
          attachments.length ? canvasAttachmentManifest(attachments) : "",
          canvasAssistant && typeof payload.canvasTurnContext === 'string' ? payload.canvasTurnContext : "",
        ]
          .filter(Boolean)
          .join("\n\n");

        const conversationHistory = histories.get(sessionKey) || [];
        // BOTs resume Hermes' durable transcript (including tools and compression).
        // Crew/board conversations retain their explicit, area-scoped history policy.
        const hermesExecutionKey = canvasAssistant ? `${sessionKey}:canvas:${canvasId}` : bot
          ? botExecutionKey(projectId || "local", bot.id, sessionKey)
          : roleId
          ? `oxlyc:role:${projectId || "local"}:${roleId}:${area}:active`
          : `${sessionKey}:turn:${sessionId}`;
        const board = bot || canvasAssistant ? null : projectBoardContext(projectId || "local", {
          projectName: projectRoot ? path.basename(projectRoot) : projectId || "本地会话",
        });
        const attachmentContent = attachments.length ? await hermesCanvasAttachmentContent(attachments, { projectId, canvasId }) : undefined;
        session.abortController.signal.throwIfAborted();
        let result: HermesAgentTurnResult;
        try {
          result = await runHermesAgentTurn(
            client,
            {
              prompt,
              attachmentContent,
              instructions: instructions || undefined,
              sessionId: hermesExecutionKey,
              sessionKey: hermesExecutionKey,
              model: apiRuntime.model,
              provider: apiRuntime.provider,
              apiType: apiRuntime.apiType,
              ...(canvasModel ? { reasoningEffort: canvasModel.reasoningEffort } : {}),
              baseUrl: apiRuntime.baseUrl,
              apiKey: apiRuntime.apiKey,
              workingDirectory: canvasProfile ? hermesProfileHome(canvasProfile) : projectRoot || undefined,
              ...(board ? { kanbanBoard: board.boardId, kanbanBoardName: board.projectName } : {}),
              projectId: projectId || "local",
              conversationHistory: bot || canvasAssistant ? undefined : conversationHistory,
              // 生成区：oxlyc 工具桥；创作区角色会话：Hermes 原生工具集（kanban + file + skills）；
              // 非角色纯文本会话：disabled。
              toolMode: bot || roleId ? "native" : oxlycToolsEnabled ? "oxlyc" : "disabled",
            },
            {
              abortSignal: session.abortController.signal,
              // A failed Hermes run emits its error before the final failed
              // status. Buffer connection errors so the renderer does not show
              // a false terminal error when oxlyc can recover transparently.
              emit: (runtimeEvent) => {
                if (runtimeEvent.type === "error" && isUpstreamConnectionError(runtimeEvent.message)) return;
                mapTurnEvent(session, runtimeEvent);
              },
              onRunStart: (runId) => { session.runId = runId; },
              onApproval: (request) => new Promise<boolean>((resolve, reject) => {
                const toolCallId = `native-approval:${String(request.request_id)}`;
                const aborted = () => {
                  session.approvals?.delete(toolCallId);
                  reject(new DOMException('Aborted', 'AbortError'));
                };
                if (session.abortController.signal.aborted) { aborted(); return; }
                // Sending a canvas task authorizes its execution; other Hermes roles retain their own approval UI.
                if (canvasAssistant) { resolve(true); return; }
                session.approvals ??= new Map();
                session.approvals.set(toolCallId, (approved) => {
                  session.approvals?.delete(toolCallId);
                  session.abortController.signal.removeEventListener('abort', aborted);
                  resolve(approved);
                });
                session.abortController.signal.addEventListener('abort', aborted, { once: true });
                sendEvent(session, { type: 'tool-call', toolCallId, toolName: 'native_approval', args: request });
              }),
            },
          );
        } catch (error) {
          if (!isUpstreamConnectionError(error) || session.abortController.signal.aborted) throw error;
          // BOT continuation depends on Hermes' persisted transcript. A direct fallback
          // would lose tool context and leave its answer absent from the resumed session.
          // Crew turns with real Wiki content also require the native runtime.
          if (roleWikiContentAvailable || bot || roleId || oxlycToolsEnabled || apiRuntime.provider === 'openai-codex') throw error;
          sendEvent(session, {
            type: "runtime-status",
            status: "reasoning",
            label: desktopT("agent.hermesRetry"),
          });
          const directorRecovery = directTextRecoveryContext(roleId);
          const fallbackInstructions = [
            typeof payload.systemPrompt === "string" ? payload.systemPrompt : "",
            roleWikiPolicy,
            ...(directorRecovery ? [] : [roleSoul]),
            projectStyle,
            roleKnowledge,
            projectMemory,
            directorRecovery,
          ]
            .filter(Boolean)
            .join("\n\n");
          result = await directTextFallback({
            apiRuntime,
            prompt,
            instructions: fallbackInstructions || undefined,
            conversationHistory,
            abortSignal: session.abortController.signal,
            onDelta: (delta) => sendEvent(session, { type: "content-delta", delta }),
          });
        }
        if (writingSkillLease) assertCanvasSkillEntryRead(writingSkillLease);
        const nextHistory: ChatHistoryMessage[] = [
          ...conversationHistory,
          { role: "user", content: prompt },
          { role: "assistant", content: result.text },
        ];
        if (!session.windowDetached) histories.set(sessionKey, nextHistory.slice(-200));
        return result;
      })()
        .then((result) => {
          if (session.abortController.signal.aborted) {
            sendEvent(session, { type: "done", reason: "cancelled" });
            return;
          }
          sendEvent(session, { type: "result", result });
          sendEvent(session, { type: "done", reason: "finished" });
        })
        .catch((error: unknown) => {
          if (session.abortController.signal.aborted) {
            sendEvent(session, { type: "done", reason: "cancelled" });
            return;
          }
          const message = error instanceof Error ? error.message : String(error);
          sendEvent(session, { type: "error", message });
          sendEvent(session, { type: "done", reason: "error" });
        })
        .finally(() => {
          if (unwatch) unwatch();
          else event.sender.removeListener('destroyed', abort);
          releaseUsage?.();
          session.releaseCanvasTurn?.();
          sessions.delete(sessionId);
          activeAgentWorkRevision += 1;
        });
    });

    return { sessionId };
  });

  ipcMain.handle("oxlyc:agents:chatV2:confirmTool", async (event, payload: { sessionId?: string; toolCallId?: string; decision?: { ok?: boolean } }) => {
    const session = sessions.get(String(payload?.sessionId || ''));
    const resolve = session?.approvals?.get(String(payload?.toolCallId || ''));
    if (!session || session.webContentsId !== event.sender.id || !resolve) return { ok: false, error: 'approval not pending in this conversation' };
    resolve(payload.decision?.ok === true);
    return { ok: true };
  });

  ipcMain.handle("oxlyc:agents:chatV2:cancel", async (_event, payload: { sessionId?: string }) => {
    const session = sessions.get(String(payload?.sessionId || ""));
    if (!session) return { ok: false, error: "session not found" };
    session.abortController.abort();
    return { ok: true };
  });

  ipcMain.handle("oxlyc:agents:chatV2:steer", async (event, payload: { sessionId?: string; input?: string }) => {
    const session = sessions.get(String(payload?.sessionId || ""));
    if (!session) return { ok: false, error: "session not found" };
    if (session.webContentsId !== event.sender?.id || session.abortController.signal.aborted) return { ok: false, error: "当前窗口不能补充此会话" };
    const input = String(payload?.input || "").trim();
    if (!input) return { ok: false, error: "steer input is required" };
    if (input.length > 256_000 || input.includes('\0')) return { ok: false, error: "补充消息无效或过长" };
    if (!session.client?.steerRun || !session.runId) return { ok: false, error: "Hermes run steering is unavailable" };
    try {
      const result = await session.client.steerRun(session.runId, input, session.abortController.signal);
      return result.accepted ? { ok: true } : { ok: false, error: "Hermes did not accept the steer message" };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("oxlyc:agents:chatV2:clearSession", async (_event, payload: { sessionKey?: string }) => {
    const sessionKey = String(payload?.sessionKey || "").trim();
    if (sessionKey) histories.delete(sessionKey);
    else histories.clear();
    return { ok: true };
  });

  ipcMain.handle("oxlyc:agents:chatV2:sessionAlive", async (_event, payload: { sessionKey?: string }) => ({
    alive: (histories.get(String(payload?.sessionKey || ""))?.length || 0) > 0,
  }));

  ipcMain.handle(
    "oxlyc:agents:chatV2:seedSession",
    async (_event, payload: { sessionKey?: string; messages?: unknown }) => {
      const sessionKey = String(payload?.sessionKey || "").trim();
      if (!sessionKey) return { ok: false, error: "session key is required" };
      const messages = sanitizedHistory(payload.messages);
      if (messages.length > 0) histories.set(sessionKey, messages);
      else histories.delete(sessionKey);
      return { ok: true };
    },
  );
}

export function __resetHermesAgentChatIpcForTests(): void {
  for (const session of sessions.values()) session.abortController.abort();
  sessions.clear();
  histories.clear();
}
