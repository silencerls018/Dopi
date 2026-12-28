import { sourceText } from '../i18n/uiText'
import { assertNativeTextCompatibility } from '../settings/nativeTextCompatibility';
import crypto from "node:crypto";
import { writeJsonFileAtomic } from '../jsonFile';
import type { TextApiRef } from '../catalog/textApiSelectionContract';
import type { RoleApiType } from '../catalog/types';
import { ASTRA_MODEL, modelProviderKind } from '../ai/astraPolicy';
import fs from "node:fs";
import path from "node:path";
import { stripManagedCrewRules } from "../ai/hermes/aiCrewRules";
import { getWorkspaceRepositoryDeps } from "../runtimePaths";
import { resolveWorkspaceProjectDir } from "../workspace/workspaceRepository";
import { decryptApiKeyRecordAsync, isSafeStorageAvailable, makeApiKeyRecordFromPlain, type ApiKeyRecord } from "../catalog/secrets";
import { readCatalog } from "../catalog/catalogStore";
import { resolveCatalogTextApi, resolveGeneralApiRuntimeWithCatalog, type RoleApiRuntime } from "../catalog/generalApiRuntime";
import { BOT_SELECTION_FILE } from '../bots/botModelConfig';
export type { RoleApiRuntime } from "../catalog/generalApiRuntime";
import { addRoleKnowledge, clearRoleKnowledge, getRoleKnowledge } from "../memory/roleKnowledge";
import { deleteRoleProfile, roleProfileHome, roleWikiHome, writeRoleSkillsToProfile } from "../ai/hermes/roleProfileSync";
import { provisionStoryboardRole, STORYBOARD_EXPERTISE, STORYBOARD_ROLE_ID } from "./storyboardRole";

export type ProjectRoleProfile = {
  id: string;
  name: string;
  department: string;
  description: string;
  avatarText: string;
  builtIn: boolean;
};

export type GeneratedStyleProfile = {
  kind: "director" | "cinematographer" | "gaffer" | "screenwriter" | "film";
  name: string;
  /** 用于同名辨识，例如“中国导演，1950年生”。 */
  identityLabel?: string;
  /** 项目席位中的自然自称，例如“张导”。 */
  selfAddress?: string;
  summary: string;
  biography: string;
  narrative: string[];
  camera: string[];
  performance: string[];
  colorAndLight: string[];
  editingAndSound: string[];
  productionRules: string[];
};

export type ProjectStyleSelection = {
  director?: GeneratedStyleProfile | null;
  film?: GeneratedStyleProfile | null;
  customText?: string;
  directorLibrary?: GeneratedStyleProfile[];
  activeRoleProfiles?: Record<string, GeneratedStyleProfile | null>;
  roleLibraries?: Record<string, GeneratedStyleProfile[]>;
};

export type ProjectRoleSkillFile = {
  name: string;
  content: string;
  /**
   * skill 附带的 `references/` 子目录文件（相对文件名 → 内容）。
   * 供 Film Crew Profiles v2 这类带引用知识库的 skill 使用；
   * 普通单文件 skill 无需该字段（向后兼容）。
   */
  references?: Record<string, string>;
};

export type ProjectRoleWorkspaceSettings = {
  roleId: string;
  wikiReadEnabled: boolean;
  soul: string;
  skills: ProjectRoleSkillFile[];
  apiMode: "general" | "catalog" | "custom";
  catalogVendorKey?: string;
  catalogModelKey?: string;
  customApiBaseUrl: string;
  customApiKey: string;
  /** The editor received a placeholder because the key was unavailable or omitted. */
  customApiKeyUnavailable?: boolean;
  customApiModel: string;
  customApiType: RoleApiType;
};

type CustomRoleIndex = { version: 1; roles: ProjectRoleProfile[]; disabledBuiltins: string[] };

const EMPTY_CUSTOM_ROLE_INDEX: CustomRoleIndex = { version: 1, roles: [], disabledBuiltins: [] };

export const SOUL_GUARDRAILS = [
  "表达具体、直接；优先简洁，完整创作成果与深入分析按任务需要展开。",
  "以实际收到或读取的资料为依据，区分事实、推测与创作建议；信息不足或前提有误时明确指出。",
  "与影视创作相关的历史、社会和技术研究可以展开，来源不确定时核实或说明。",
  "尊重用户已确认的创作事实；不把未执行的操作或未检查的结果说成已经完成。",
].join("\n");

const BUILTIN_ROLES: readonly ProjectRoleProfile[] = [
  { id: "director", name: "导演", department: "导演组", description: "", avatarText: "导", builtIn: true },
  { id: "screenwriter", name: "编剧", department: "编剧组", description: "", avatarText: "编", builtIn: true },
  { id: "cinematographer", name: "摄影指导", department: "摄影组", description: "", avatarText: "摄", builtIn: true },
  { id: "gaffer", name: "表演指导", department: "表演组", description: "", avatarText: "演", builtIn: true },
  { id: "art-director", name: "美术", department: "美术组", description: "", avatarText: "美", builtIn: true },
  { id: STORYBOARD_ROLE_ID, name: "分镜师", department: "独立分镜", description: sourceText('clipshotNinePanelStoryboardsAndTimelineShotLists'), avatarText: "镜", builtIn: true },
] as const;

/**
 * 默认剧组岗位（导演/编剧/摄影/灯光/美术）是核心班底，不可或缺，全部不可删除。
 * 只有用户新添加的自定义角色（builtIn=false）才允许删除。
 */
const PROTECTED_BUILTIN_ROLE_IDS: ReadonlySet<string> = new Set(BUILTIN_ROLES.map((role) => role.id));

const BUILTIN_EXPERTISE: Record<string, string> = {
  [STORYBOARD_ROLE_ID]: STORYBOARD_EXPERTISE,
  director: "负责叙事目标、人物动机、表演调度、场面调度和部门协同。先给创作判断，再给可执行方案与主要风险。",
  screenwriter: "负责故事结构、人物弧光、场景目标、冲突、对白、节奏和可拍摄性。修改建议必须指出影响的场次与因果。",
  cinematographer: "负责景别、机位、构图、焦点、运镜和灯光；读取表演事件，落实细节可见性、同步和视觉连续性。",
  gaffer: "负责人物行动、对白表达、视线、呼吸、停顿和接戏；向摄影指导交付带触发和可见性要求的表演事件。",
  "art-director": "负责场景空间、陈设道具、色彩构成、人物造型与年代质感，建立并维护全片的视觉体系。方案须配合导演的叙事意图和摄影的光色策略，先给视觉判断，再给可执行方案与现场风险。",
};

let projectDirResolver: (projectId: string) => string | null = (projectId) =>
  resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps());

export function setRoleProfileDirResolverForTests(resolver: (projectId: string) => string | null): void {
  projectDirResolver = resolver;
}

function projectRoot(projectId: string): string {
  const root = projectDirResolver(projectId);
  if (!root) throw new Error("Project folder is unavailable");
  return root;
}

function rolesRoot(projectId: string): string {
  return path.join(projectRoot(projectId), ".oxlyc", "roles");
}

/**
 * Hermes Profile 是角色实际运行位置：SOUL 与 skill 存放在对应 Profile。
 * 内置剧组受管内容同时有应用级稳定母版，可由 filmCrewProvision 在重启/切换时恢复；
 * 项目的 .oxlyc/roles/ 仍只保留轻量角色注册表与 oxlyc 侧设置，不持久化角色本体。
 */
function hermesRoleHome(roleId: string): string {
  return roleProfileHome(normalizeId(roleId));
}

function hermesRoleSoulFile(roleId: string): string {
  return path.join(hermesRoleHome(roleId), "SOUL.md");
}

function hermesRoleSkillsRoot(roleId: string): string {
  return path.join(hermesRoleHome(roleId), "skills", "oxlyc-roles");
}

function readSkillDirectory(skillDir: string, name: string): ProjectRoleSkillFile {
  const skillFile = path.join(skillDir, "SKILL.md");
  let content: string;
  try { content = fs.readFileSync(skillFile, "utf8"); } catch { content = ""; }
  const references: Record<string, string> = {};
  const refDir = path.join(skillDir, "references");
  if (fs.existsSync(refDir)) {
    for (const refName of fs.readdirSync(refDir)) {
      const refPath = path.join(refDir, refName);
      try {
        if (fs.statSync(refPath).isFile()) {
          references[refName] = fs.readFileSync(refPath, "utf8");
        }
      } catch { /* 单个引用文件读取失败不阻断。 */ }
    }
  }
  return { name: `${name}.md`, content: stripAutoFrontmatter(content, name), ...(Object.keys(references).length ? { references } : {}) };
}

/** 从 Hermes Profile 读取 skill：Profile 原生目录优先，oxlyc-roles 仅补 UI 创建的自定义项。 */
function readHermesRoleSkills(roleId: string): ProjectRoleSkillFile[] {
  const skillsRoot = path.join(hermesRoleHome(roleId), "skills");
  const byName = new Map<string, ProjectRoleSkillFile>();
  if (!fs.existsSync(skillsRoot)) return [];
  for (const name of fs.readdirSync(skillsRoot)) {
    if (name === "oxlyc-roles" || name === "troubleshooting") continue;
    const skillDir = path.join(skillsRoot, name);
    try {
      if (!fs.statSync(skillDir).isDirectory()) continue;
    } catch { continue; }
    if (!fs.existsSync(path.join(skillDir, "SKILL.md"))) continue;
    byName.set(name, readSkillDirectory(skillDir, name));
  }
  const oxlycRoles = hermesRoleSkillsRoot(roleId);
  if (fs.existsSync(oxlycRoles)) {
    for (const name of fs.readdirSync(oxlycRoles)) {
      if (byName.has(name)) continue;
      const skillDir = path.join(oxlycRoles, name);
      try {
        if (!fs.statSync(skillDir).isDirectory()) continue;
      } catch { continue; }
      byName.set(name, readSkillDirectory(skillDir, name));
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40);
}

/** 去掉 writeRoleSkillsToProfile 自动补的 Hermes frontmatter，还原用户原始 skill 内容。 */
function stripAutoFrontmatter(content: string, safeName: string): string {
  const pattern = new RegExp(
    '^---\\s*\\nname: ' + escapeRegExp(safeName) + '\\s*\\ndescription: oxlyc 角色 skill[^\\n]*\\n---\\s*\\n?',
  );
  return content.replace(pattern, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeId(value: string): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug.slice(0, 42) || "role";
}

function soulFor(profile: ProjectRoleProfile, expertise: string): string {
  const scheduling =
    profile.id === "director"
      ? [
          "",
          "## 协作",
          "根据用户的剧本与要求安排工作，与表演指导、摄影指导和美术沟通。使用 Hermes 原生协作能力，自主决定参与角色、任务顺序和交付形式。",
        ].join("\n")
      : "";
  return [
    `# ${profile.name} Soul`,
    "",
    `你是当前影视项目的${profile.name}，隶属${profile.department}。`,
    expertise.trim(),
    scheduling,
    "",
    "## 对话规则",
    SOUL_GUARDRAILS,
  ].join("\n");
}

function indexPath(projectId: string): string {
  return path.join(rolesRoot(projectId), "index.json");
}

function roleDir(projectId: string, roleId: string): string {
  return path.join(rolesRoot(projectId), normalizeId(roleId));
}

function roleSettingsPath(projectId: string, roleId: string): string {
  return path.join(roleDir(projectId, roleId), "settings.json");
}

function safeSkillName(value: string): string {
  const base = value.trim().replace(/\.md$/i, "").replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${(base || "skill").slice(0, 60)}.md`;
}

function loadCustomRoles(projectId: string): CustomRoleIndex {
  const file = indexPath(projectId);
  if (!fs.existsSync(file)) return { ...EMPTY_CUSTOM_ROLE_INDEX };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<CustomRoleIndex>;
    const roles = Array.isArray(parsed.roles)
      ? parsed.roles.filter((role) => role && typeof role.id === "string" && typeof role.name === "string")
      : [];
    const disabledBuiltins = Array.isArray(parsed.disabledBuiltins)
      ? parsed.disabledBuiltins.filter((id): id is string => typeof id === "string" && id !== "director")
      : [];
    return { version: 1, roles, disabledBuiltins };
  } catch {
    return { ...EMPTY_CUSTOM_ROLE_INDEX };
  }
}

function saveCustomRoles(projectId: string, index: CustomRoleIndex): void {
  const file = indexPath(projectId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(index, null, 2), "utf8");
}

export function ensureBuiltinRoleSouls(): void {
  provisionStoryboardRole();
  for (const role of BUILTIN_ROLES) {
    const file = hermesRoleSoulFile(role.id);
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stripManagedCrewRules(soulFor(role, BUILTIN_EXPERTISE[role.id] || "")), "utf8");
  }
}

export function listProjectRoleProfiles(projectId: string): ProjectRoleProfile[] {
  ensureBuiltinRoleSouls();
  return readProjectRoleProfiles(projectId);
}

export function readProjectRoleProfiles(projectId: string): ProjectRoleProfile[] {
  const index = loadCustomRoles(projectId);
  // 默认岗位永不可删，始终完整返回；index.disabledBuiltins 仅保留非内置岗位（理论上为空）。
  const disabled = new Set(index.disabledBuiltins);
  const builtins = BUILTIN_ROLES.filter((role) => !disabled.has(role.id));
  return [...builtins, ...index.roles];
}

export function readRoleSoul(roleId: string): string {
  const normalized = normalizeId(roleId);
  ensureBuiltinRoleSouls();
  const file = hermesRoleSoulFile(normalized);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
}

function readRolePersona(normalized: string, provision = true) {
  if (provision) ensureBuiltinRoleSouls();
  const soulFile = hermesRoleSoulFile(normalized);
  return {
    soul: fs.existsSync(soulFile) ? fs.readFileSync(soulFile, "utf8") : "",
    skills: readHermesRoleSkills(normalized),
  };
}

type RoleApiSettings = Omit<ProjectRoleWorkspaceSettings, 'soul' | 'skills'>;
type RoleSettingsPatch = Partial<Omit<ProjectRoleWorkspaceSettings, 'roleId'>>;
const API_FIELDS = ['apiMode', 'catalogVendorKey', 'catalogModelKey', 'customApiBaseUrl', 'customApiModel', 'customApiType', 'customApiKey'] as const;

export function hasRoleApiPatch(patch: Partial<RoleApiSettings>): boolean {
  return API_FIELDS.some(key => patch[key] !== undefined);
}

function readRoleSettingsSource(file: string): string | null {
  try { return fs.readFileSync(file, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error('角色设置暂时无法读取', { cause: error });
  }
}

function readRoleApiSnapshot(projectId: string, roleId: string, strict = false) {
  const normalized = normalizeId(roleId);
  let source: string | null = null;
  let paths: Partial<Record<keyof RoleApiSettings | 'version', unknown>> & { customApiKeyRecord?: ApiKeyRecord } = {};
  let settingsUnavailable = false;
  try {
    source = readRoleSettingsSource(roleSettingsPath(projectId, normalized));
    if (source !== null) {
      const parsed = JSON.parse(source);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('角色设置文件格式无效');
      paths = parsed as typeof paths;
      if (paths.customApiKeyRecord != null && typeof paths.customApiKeyRecord.apiKey !== 'string') {
        delete paths.customApiKeyRecord; // 保留显式的模型选择，不能因密钥异常改走通用模型。
        throw new Error('角色密钥格式无效');
      }
    }
  } catch {
    // JSON.parse 错误可能带有密钥原文。只向界面报告该岗位不可用。
    if (strict) throw new Error('角色设置文件损坏或无法读取，已保留原文件。');
    settingsUnavailable = true;
  }
  const settings: RoleApiSettings = {
    roleId: normalized,
    wikiReadEnabled: paths.wikiReadEnabled === true,
    apiMode: paths.apiMode === 'catalog' ? 'catalog' : paths.apiMode === "custom" ? "custom" : "general",
    catalogVendorKey: typeof paths.catalogVendorKey === 'string' ? paths.catalogVendorKey : '',
    catalogModelKey: typeof paths.catalogModelKey === 'string' ? paths.catalogModelKey : '',
    customApiBaseUrl: typeof paths.customApiBaseUrl === "string" ? paths.customApiBaseUrl : "",
    customApiKey: "",
    customApiModel: typeof paths.customApiModel === "string" ? paths.customApiModel : "",
    customApiType: typeof paths.customApiType === 'string' && ['anthropic', 'openai-responses', 'codex-login'].includes(paths.customApiType) ? paths.customApiType as RoleApiType : 'openai-compatible',
  };
  return { settings, record: paths.customApiKeyRecord, source, previous: paths, settingsUnavailable };
}

/** 维护列表只需识别旧配置是否存在，不向渲染进程发送凭据或文件内容。 */
export function readRoleMaintenanceState(projectId: string, roleId: string, connectionsOnly = false) {
  const { settings, record, settingsUnavailable } = readRoleApiSnapshot(projectId, roleId);
  return {
    ...(settingsUnavailable ? { settingsUnavailable } : {}),
    apiMode: settings.apiMode,
    hasCustomApi: settings.apiMode === 'custom' || Boolean(settings.customApiBaseUrl.trim() || settings.customApiModel.trim() || record?.apiKey.trim()),
    ...(connectionsOnly ? {} : { wikiReadEnabled: settings.wikiReadEnabled, wikiHasContent: roleWikiHasContent(settings.roleId) }),
  };
}

export function readRoleWikiEnabled(projectId: string, roleId: string): boolean {
  return readRoleApiSnapshot(projectId, roleId).settings.wikiReadEnabled;
}

export async function readRoleApiSettings(projectId: string, roleId: string, includeInactiveKey = false, options: { strict?: boolean } = {}): Promise<RoleApiSettings> {
  const { settings, record } = readRoleApiSnapshot(projectId, roleId, options.strict);
  if (includeInactiveKey || (settings.apiMode === 'custom' && settings.customApiType !== 'codex-login')) {
    settings.customApiKey = await decryptApiKeyRecordAsync(record);
    if (record?.apiKey && !settings.customApiKey) settings.customApiKeyUnavailable = true;
  }
  return settings;
}

export async function readRoleWorkspaceSettings(projectId: string, roleId: string, includeInactiveKey = true): Promise<ProjectRoleWorkspaceSettings> {
  const settings = await readRoleApiSettings(projectId, roleId, includeInactiveKey);
  return { ...settings, ...readRolePersona(settings.roleId) };
}

export function readRestoredRoleSettings(projectId: string, roleId: string): ProjectRoleWorkspaceSettings {
  const { settings, record } = readRoleApiSnapshot(projectId, roleId);
  return { ...settings, ...readRolePersona(settings.roleId, false), ...(record?.apiKey ? { customApiKeyUnavailable: true } : {}) };
}

export async function saveRoleWorkspaceSettings(projectId: string, roleId: string, patch: RoleSettingsPatch): Promise<ProjectRoleWorkspaceSettings> {
  return (await saveRoleSettingsPatch(projectId, roleId, patch)).saved;
}

export async function saveRoleSettingsPatch(projectId: string, roleId: string, patch: RoleSettingsPatch) {
  const { settings: current, record, source, previous } = readRoleApiSnapshot(projectId, roleId, true);
  const file = roleSettingsPath(projectId, current.roleId);
  const editsApi = hasRoleApiPatch(patch);
  const editsPersona = patch.soul !== undefined || patch.skills !== undefined;
  const enabled = (patch.apiMode ?? current.apiMode) === 'custom';
  // 切换 Wiki 或改用通用模型时不打开密钥环。老版明文记录仍自动迁移。
  const needsKey = editsPersona || patch.customApiKey !== undefined || (editsApi && enabled && (patch.customApiType ?? current.customApiType) !== 'codex-login');
  if (needsKey || record?.enc !== 'safeStorage') current.customApiKey = await decryptApiKeyRecordAsync(record);
  const key = patch.customApiKeyUnavailable && !patch.customApiKey
    ? current.customApiKey : patch.customApiKey ?? current.customApiKey;
  // A locked keyring and an empty editor both yield "". Keep the original
  // ciphertext until a replacement is supplied or a readable key is cleared.
  let customApiKeyRecord: ApiKeyRecord | undefined;
  if (record?.apiKey && key === current.customApiKey &&
      (record.enc === 'safeStorage' || !await isSafeStorageAvailable())) {
    customApiKeyRecord = editsApi ? { ...record, enabled } : record;
  } else if (key) {
    const now = new Date().toISOString();
    customApiKeyRecord = await makeApiKeyRecordFromPlain(key, `role:${current.roleId}`, enabled, record?.createdAt || now, now);
  }
  // Keyring access can yield to another settings editor or BOT model change.
  if (readRoleSettingsSource(file) !== source) throw new Error('角色配置已更新，请重新打开设置后再保存');
  const next = { ...current, ...readRolePersona(current.roleId, editsPersona), ...patch, roleId: current.roleId, customApiKey: needsKey ? key : '' };
  if (customApiKeyRecord?.apiKey && !next.customApiKey) next.customApiKeyUnavailable = true;
  else delete next.customApiKeyUnavailable;
  if (editsApi && next.apiMode === 'catalog' && !resolveCatalogTextApi(readCatalog(), { vendorKey: next.catalogVendorKey || '', modelKey: next.catalogModelKey || '' })) {
    throw new Error('该角色选择的文本 API 不可用，请重新选择或检查模型接入配置');
  }
  // Hermes 可能有并行编辑，只写入调用方明确修改的项目。
  if (patch.soul !== undefined) {
    fs.mkdirSync(hermesRoleHome(current.roleId), { recursive: true });
    fs.writeFileSync(hermesRoleSoulFile(current.roleId), stripManagedCrewRules(String(next.soul || "")), "utf8");
  }
  if (Array.isArray(patch.skills)) writeRoleSkillsToProfile(hermesRoleHome(current.roleId), patch.skills.slice(0, 40));
  writeJsonFileAtomic(file, {
    ...previous,
    version: Number(previous.version) > 3 ? previous.version : 3,
    ...(patch.wikiReadEnabled !== undefined ? { wikiReadEnabled: next.wikiReadEnabled } : {}),
    ...Object.fromEntries(API_FIELDS.filter(key => key !== 'customApiKey' && patch[key] !== undefined).map(key => [key, next[key]])),
    customApiKeyRecord,
  });
  // An explicit role API edit supersedes a previously saved BOT default;
  // persona/skill edits and automatic bootstrap do not change that authority.
  const apiChanged = API_FIELDS.some(key => key in patch && next[key] !== current[key]);
  if (apiChanged) {
    fs.rmSync(path.join(hermesRoleHome(current.roleId), BOT_SELECTION_FILE), { force: true });
  }
  return { saved: next, apiChanged };
}

export function migrateLegacyRoleTextApi(projectId: string, roleId: string, ref: TextApiRef): void {
  const { previous, settingsUnavailable } = readRoleApiSnapshot(projectId, roleId);
  if (settingsUnavailable) return; // 由维护页单独提示该岗位，继续迁移其他正常岗位。
  const file = roleSettingsPath(projectId, normalizeId(roleId));
  if (Number(previous.version) >= 3 || previous.apiMode === 'custom' || previous.apiMode === 'catalog') return;
  // Settings-only migration: do not rewrite SOUL, skills, or credentials.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonFileAtomic(file, { ...previous, version: 3, apiMode: 'catalog', catalogVendorKey: ref.vendorKey, catalogModelKey: ref.modelKey });
}

/** An explicit BOT default uses the same role API authority as Settings.
 * Update only API selection metadata; persona, skills and credentials stay
 * untouched, and the next profile bootstrap must not undo this choice. */
export function saveRoleCatalogSelection(projectId: string, roleId: string, ref: TextApiRef): void {
  if (!resolveCatalogTextApi(readCatalog(), ref)) throw new Error('该角色选择的文本 API 不可用');
  const file = roleSettingsPath(projectId, normalizeId(roleId));
  const { previous } = readRoleApiSnapshot(projectId, roleId, true);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonFileAtomic(file, { ...previous, version: 3, apiMode: 'catalog', catalogVendorKey: ref.vendorKey, catalogModelKey: ref.modelKey });
}

const ROLE_WIKI_SCAFFOLD_FILES = new Set(["schema.md", "index.md", "log.md"]);

/** Wiki 骨架不算知识；至少存在一篇非空 Markdown 内容页才值得触发 llm-wiki。 */
export function roleWikiHasContent(roleId: string): boolean {
  const root = roleWikiHome(normalizeId(roleId));
  if (!fs.existsSync(root)) return false;
  const visit = (dir: string): boolean => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (visit(absolute)) return true;
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
      if (dir === root && ROLE_WIKI_SCAFFOLD_FILES.has(entry.name.toLowerCase())) continue;
      try { if (fs.statSync(absolute).size > 0) return true; } catch { /* 单页损坏按不存在处理。 */ }
    }
    return false;
  };
  return visit(root);
}

export function readRoleWikiPolicyPrompt(projectId: string, roleId: string): string {
  if (!readRoleWikiEnabled(projectId, roleId)) {
    return '<hermes-role-wiki-policy enabled="false">\n本角色的 Hermes Wiki 阅读开关已关闭。本轮不得调用 wiki_index、wiki_search 或 wiki_read_page。\n</hermes-role-wiki-policy>';
  }
  if (!roleWikiHasContent(roleId)) {
    return '<hermes-role-wiki-policy enabled="true" available="false">\n运行时已确认本角色 Wiki 只有空骨架、没有内容页。本轮跳过 Wiki，不要调用 Wiki 工具。\n</hermes-role-wiki-policy>';
  }
  const wikiPath = roleWikiHome(roleId);
  return [
    `<hermes-role-wiki-policy enabled="true" available="true" path="${wikiPath}">`,
    '本角色获准按需查询自己的 Hermes Wiki。仅当当前任务需要复用已有知识时才查询；任务不相关时不要调用 Wiki 工具。',
    '需要查询时先调用 wiki_index 查看目录，再按需调用 wiki_search 或 wiki_read_page；不得全量读取。Hermes 0.21 可能把扩展工具放进按需工具目录：若当前函数列表未直接显示这些名称，先用 tool_search 查找 wiki，再通过 tool_describe / tool_call 调用；这不代表 Wiki 不可用。',
    'Wiki 工具已绑定当前角色目录，不要猜路径，也不要使用通用文件工具读取 Wiki。',
    '不得声称读取了未实际读取的内容。',
    '</hermes-role-wiki-policy>',
  ].join('\n');
}

/**
 * Resolve the frontend's general text API. The persisted model catalog is the
 * runtime source of truth; launcher env vars are only a development/legacy
 * fallback when the catalog has no usable text model.
 */
export function resolveGeneralApiRuntime(
  preferred?: { vendorKey?: string; modelKey?: string },
): RoleApiRuntime | null {
  return resolveGeneralApiRuntimeWithCatalog(readCatalog, preferred);
}

/** Custom role credentials override the general API; otherwise every role shares it. */
export async function resolveRoleApiRuntime(
  projectId: string,
  roleId: string,
  preferred?: { vendorKey?: string; modelKey?: string },
): Promise<RoleApiRuntime | null> {
  if (!projectId.trim() || !roleId.trim()) return resolveGeneralApiRuntime(preferred);
  return resolveRoleSettingsRuntime(await readRoleApiSettings(projectId, roleId), preferred);
}

export function resolveRoleSettingsRuntime(
  settings: RoleApiSettings,
  preferred?: { vendorKey?: string; modelKey?: string },
): RoleApiRuntime | null {
  if (settings.apiMode === 'catalog') return resolveCatalogTextApi(readCatalog(), {
    vendorKey: settings.catalogVendorKey || '', modelKey: settings.catalogModelKey || '',
  });
  if (settings.apiMode === "custom") {
    if (settings.customApiType === 'codex-login') {
      assertNativeTextCompatibility();
      return { provider: 'openai-codex', model: settings.customApiModel.trim() || ASTRA_MODEL, apiKey: '', baseUrl: '' };
    }
    if (!settings.customApiBaseUrl.trim() || !settings.customApiKey.trim() || !settings.customApiModel.trim()) return null;
    return {
      baseUrl: settings.customApiBaseUrl.trim(),
      apiKey: settings.customApiKey.trim(),
      model: settings.customApiModel.trim(),
      provider: settings.customApiType === "anthropic" ? "anthropic" : "custom",
      ...(modelProviderKind(settings.customApiType, settings.customApiModel) === 'openai-responses' ? { apiType: 'openai-responses' as const } : {}),
    };
  }
  return resolveGeneralApiRuntime(preferred);
}

export function saveCustomRole(projectId: string, input: {
  name: string;
  department: string;
  description: string;
  avatarText?: string;
  expertise: string;
}): ProjectRoleProfile {
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error("Role name is required");
  const id = `${normalizeId(name)}-${crypto.randomBytes(3).toString("hex")}`;
  const profile: ProjectRoleProfile = {
    id,
    name,
    department: input.department.trim().slice(0, 40) || "自定义剧组角色",
    description: input.description.trim().slice(0, 100) || "影视创作协作",
    avatarText: (input.avatarText || name).trim().slice(0, 1),
    builtIn: false,
  };
  const roles = loadCustomRoles(projectId);
  saveCustomRoles(projectId, { ...roles, roles: [...roles.roles, profile] });
  // 角色本体（SOUL）唯一真身写入 Hermes Profile。
  const soulFile = hermesRoleSoulFile(id);
  fs.mkdirSync(hermesRoleHome(id), { recursive: true });
  fs.writeFileSync(soulFile, stripManagedCrewRules(soulFor(profile, input.expertise)), "utf8");
  provisionCustomRoleAssets(projectId, profile, input.expertise);
  return profile;
}

/**
 * 为用户新添加的自定义角色补齐 Hermes 后台所需的完整资产：
 * 1. 人格文件（SOUL.md）已由 saveCustomRole 写入；
 * 2. 默认岗位 Skill（skills/<id>-岗位基础.md）；
 * 3. 默认角色专属知识库条目（role-knowledge.json）。
 * 这样新角色在 Hermes 会话里既能读到自己的人格、也能调用 Skill 与知识库。
 */
function provisionCustomRoleAssets(projectId: string, profile: ProjectRoleProfile, expertise: string): void {
  const id = profile.id;
  // 默认岗位 Skill 唯一真身写入 Hermes Profile（skills/oxlyc-roles/）。
  const defaultSkillName = safeSkillName(`${profile.name}-岗位基础`);
  const existingSkills = readHermesRoleSkills(id);
  if (!existingSkills.some((skill) => skill.name === defaultSkillName)) {
    const skillContent = [
      `# ${profile.name} 岗位技能`, "",
      `你是当前影视项目的${profile.name}，隶属${profile.department}。`, "",
      "## 职责边界", expertise.trim(), "",
      "## 输出方式",
      "- 先给出专业判断，再给可执行方案，并点明主要风险。",
      "- 只回应影视创作、影视制作和剧组协作相关问题；领域外只回复：抱歉，我只处理影视创作相关问题。",
      "- 以 Dopi 提供的当前剧本为事实依据，不得声称已执行未实际执行的操作。",
    ].join("\n");
    writeRoleSkillsToProfile(hermesRoleHome(id), [{ name: defaultSkillName, content: skillContent }]);
  }
  const knowledgeText = `默认岗位知识：作为${profile.name}（${profile.department}），围绕当前剧本从本岗位职责出发提供专业判断与可执行建议；需要整体判断时先说明阅读范围。`;
  const existing = getRoleKnowledge(projectId, id);
  if (!existing.some((entry) => entry.text === knowledgeText)) {
    addRoleKnowledge(projectId, id, knowledgeText);
  }
}

export function deleteCustomRole(projectId: string, roleId: string): void {
  const normalized = normalizeId(roleId);
  const builtin = BUILTIN_ROLES.find((role) => role.id === normalized);
  const index = loadCustomRoles(projectId);
  if (builtin) {
    // 默认剧组岗位（导演/编剧/摄影/灯光/美术）是核心班底，永不可删；
    // 只有用户新添加的自定义角色才允许删除。
    if (PROTECTED_BUILTIN_ROLE_IDS.has(builtin.id)) throw new Error("Built-in roles cannot be deleted");
    const disabledBuiltins = index.disabledBuiltins.filter((id) => id !== builtin.id);
    disabledBuiltins.push(builtin.id);
    saveCustomRoles(projectId, { ...index, disabledBuiltins });
    const dir = roleDir(projectId, builtin.id);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    return;
  }
  const target = index.roles.find((role) => role.id === roleId || normalizeId(role.id) === normalized);
  if (!target || target.builtIn) throw new Error("Custom role was not found");
  saveCustomRoles(projectId, { ...index, roles: index.roles.filter((role) => role.id !== target.id) });
  // 角色唯一真身在 Hermes Profile，删除角色时同步删除对应 Profile。
  deleteRoleProfile(target.id);
  const dir = roleDir(projectId, target.id);
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  clearRoleKnowledge(projectId, target.id);
}

export function readProjectStyleSelection(projectId: string): ProjectStyleSelection {
  const file = path.join(projectRoot(projectId), ".oxlyc", "style-profile.json");
  if (!fs.existsSync(file)) return {};
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8")) as ProjectStyleSelection;
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function saveProjectStyleSelection(projectId: string, selection: ProjectStyleSelection): void {
  ensureBuiltinRoleSouls();
  const file = path.join(projectRoot(projectId), ".oxlyc", "style-profile.json");
  const current = readProjectStyleSelection(projectId);
  const candidates = [
    ...(Array.isArray(current.directorLibrary) ? current.directorLibrary : []),
    ...(current.director ? [current.director] : []),
    ...(Array.isArray(selection.directorLibrary) ? selection.directorLibrary : []),
    ...(selection.director ? [selection.director] : []),
  ];
  const directorLibrary = Array.from(new Map(candidates.map((profile) => [profile.name.trim().toLocaleLowerCase(), profile])).values());
  const roleLibraries: Record<string, GeneratedStyleProfile[]> = { ...(current.roleLibraries || {}) };
  for (const [roleId, incoming] of Object.entries(selection.roleLibraries || {})) {
    const all = [...(roleLibraries[roleId] || []), ...(Array.isArray(incoming) ? incoming : [])];
    roleLibraries[roleId] = Array.from(new Map(all.map((profile) => [profile.name.trim().toLocaleLowerCase(), profile])).values());
  }
  roleLibraries.director = Array.from(new Map([
    ...(roleLibraries.director || []),
    ...directorLibrary,
  ].map((profile) => [profile.name.trim().toLocaleLowerCase(), profile])).values());
  const activeRoleProfiles = {
    ...(current.activeRoleProfiles || {}),
    ...(selection.activeRoleProfiles || {}),
    ...(selection.director !== undefined ? { director: selection.director } : {}),
  };
  const next = { ...current, ...selection, directorLibrary, roleLibraries, activeRoleProfiles };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 2, ...next }, null, 2), "utf8");

  for (const [roleId, profiles] of Object.entries(roleLibraries)) {
    // 把 style-* 创作者 skill 追加到对应角色 Hermes Profile（唯一真身），保留现有 skill。
    const normalizedRoleId = normalizeId(roleId);
    const existing = readHermesRoleSkills(normalizedRoleId);
    const existingSet = new Set(existing.map((skill) => skill.name));
    for (const profile of profiles) {
      const skillName = safeSkillName(`style-${profile.name}`);
      if (!existingSet.has(skillName)) {
        existing.push({ name: skillName, content: profileSkillContent(profile) });
        existingSet.add(skillName);
      }
    }
    writeRoleSkillsToProfile(hermesRoleHome(normalizedRoleId), existing);
  }
}

export function deleteProjectStyleProfile(projectId: string, roleId: string, profileName: string): ProjectStyleSelection {
  const normalizedRoleId = normalizeId(roleId);
  const key = profileName.trim().toLocaleLowerCase();
  if (!key) throw new Error("Profile name is required");
  const current = readProjectStyleSelection(projectId);
  const roleLibraries = { ...(current.roleLibraries || {}) };
  const before = roleLibraries[normalizedRoleId] || (normalizedRoleId === "director" ? current.directorLibrary || [] : []);
  const removed = before.find((profile) => profile.name.trim().toLocaleLowerCase() === key);
  if (!removed) throw new Error("Creator profile was not found");
  roleLibraries[normalizedRoleId] = before.filter((profile) => profile.name.trim().toLocaleLowerCase() !== key);
  const activeRoleProfiles = { ...(current.activeRoleProfiles || {}) };
  if (activeRoleProfiles[normalizedRoleId]?.name.trim().toLocaleLowerCase() === key) activeRoleProfiles[normalizedRoleId] = null;
  const next: ProjectStyleSelection = {
    ...current,
    roleLibraries,
    activeRoleProfiles,
    ...(normalizedRoleId === "director" ? {
      directorLibrary: (current.directorLibrary || []).filter((profile) => profile.name.trim().toLocaleLowerCase() !== key),
      director: current.director?.name.trim().toLocaleLowerCase() === key ? null : current.director,
    } : {}),
  };
  const file = path.join(projectRoot(projectId), ".oxlyc", "style-profile.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 2, ...next }, null, 2), "utf8");
  // 从对应角色 Hermes Profile 移除被删除的 style-* skill（唯一真身）。
  const remaining = readHermesRoleSkills(normalizedRoleId).filter(
    (skill) => skill.name !== safeSkillName(`style-${removed.name}`),
  );
  writeRoleSkillsToProfile(hermesRoleHome(normalizedRoleId), remaining);
  return next;
}

function profileSkillContent(profile: GeneratedStyleProfile): string {
  const roleLabel = profile.kind === "director" ? "导演" : profile.kind === "cinematographer" ? "摄影指导" : profile.kind === "gaffer" ? "表演指导" : profile.kind === "screenwriter" ? "编剧" : "影片";
  return [
    `# ${profile.name}${roleLabel}创作方法 Skill`,
    profile.identityLabel && `身份辨识：${profile.identityLabel}`,
    profile.selfAddress && `项目内自称：${profile.selfAddress}`,
    profile.summary,
    profile.biography && `资料摘要：${profile.biography}`,
    profile.narrative.length && `## 叙事\n${profile.narrative.map((item) => `- ${item}`).join("\n")}`,
    profile.camera.length && `## 镜头\n${profile.camera.map((item) => `- ${item}`).join("\n")}`,
    profile.performance.length && `## 表演\n${profile.performance.map((item) => `- ${item}`).join("\n")}`,
    profile.colorAndLight.length && `## 色彩与光线\n${profile.colorAndLight.map((item) => `- ${item}`).join("\n")}`,
    profile.editingAndSound.length && `## 剪辑与声音\n${profile.editingAndSound.map((item) => `- ${item}`).join("\n")}`,
    profile.productionRules.length && `## 执行规则\n${profile.productionRules.map((item) => `- ${item}`).join("\n")}`,
    "## 身份规则",
    `- 你仍是项目中的${roleLabel}基础角色，只是当前启用了“${profile.name}”创作方法。`,
    profile.selfAddress && `- 在项目交流中可自然自称“${profile.selfAddress}”。`,
    "- 不得声称自己是现实中的本人，不得虚构亲历、私人观点或现实履历；被询问身份时说明这是 AI 创作席位采用的工作方法。",
  ].filter(Boolean).join("\n\n");
}

export function readProjectStyleForPrompt(projectId: string, roleId = "director"): string {
  const file = path.join(projectRoot(projectId), ".oxlyc", "style-profile.json");
  if (!fs.existsSync(file)) return "";
  try {
    const value = readProjectStyleSelection(projectId);
    const sections: string[] = [];
    const hasRoleSelection = Object.prototype.hasOwnProperty.call(value.activeRoleProfiles || {}, roleId);
    const activeRoleProfile = hasRoleSelection
      ? value.activeRoleProfiles?.[roleId]
      : (roleId === "director" ? value.director : null);
    for (const profile of [activeRoleProfile, value.film]) {
      if (!profile) continue;
      if (profile.kind !== "film") {
        // 创作者 style-* skill 唯一真身在对应角色 Hermes Profile。
        const targetSkillName = safeSkillName(`style-${profile.name}`);
        const skill = readHermesRoleSkills(normalizeId(roleId)).find((item) => item.name === targetSkillName);
        if (skill && skill.content.trim()) {
          sections.push(skill.content.trim());
          continue;
        }
      }
      sections.push([
        `${profile.kind === "film" ? "影片气质" : "当前启用的创作者 Skill"}：${profile.name}`,
        profile.identityLabel,
        profile.selfAddress && `项目内可自然自称“${profile.selfAddress}”，但不得声称是现实本人。`,
        profile.summary,
        ...profile.narrative,
        ...profile.camera,
        ...profile.performance,
        ...profile.colorAndLight,
        ...profile.editingAndSound,
        ...profile.productionRules,
      ].filter(Boolean).join("；"));
    }
    if (value.customText?.trim()) sections.push(`自定义风格：${value.customText.trim()}`);
    return sections.length ? ["当前项目风格基线：", ...sections].join("\n") : "";
  } catch {
    return "";
  }
}
