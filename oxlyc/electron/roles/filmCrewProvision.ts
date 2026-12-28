// Film Crew Profiles v2 → Hermes 原生岗位。
// 只供给专业人格、创作资料和原生工具接入，协作流程由 Hermes 与岗位自己决定。
// 内置剧组岗位完成一次旧规则迁移后，不再覆盖其人格、技能与工具配置。
// 旧派工插件停用但保留历史文件；原程序强制的 dispatcher 配置只迁移一次。
// UI 历史角色 ID 只作 Profile 名称兼容，不建立第二份角色。
import { app } from "electron";
import { stripManagedCrewRules } from "../ai/hermes/aiCrewRules";
import { retireLegacyCrewDispatcherConfig } from "../ai/hermes/crewDispatcherConfig";
import { releaseNativeSkillOwnership } from '../ai/hermes/nativeSkillOwnership';
import { ensureProjectScopePlugin } from '../ai/hermes/projectScopePlugin';
import { migrateCreativeWorkflowDefaults } from './creativeWorkflowMigration';
import { migrateCreativeOnlyWorkflowDefaults, migrateShotContinuityDefaults } from './creativeOnlyWorkflowMigration';
import { migrateCrewWorkflowSafety } from './crewWorkflowSafetyMigration';
import { retireLegacyArtReferences } from './retiredArtReferences';
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";

import { hermesActiveProfile, hermesProfileHome, hermesRoot } from "../ai/hermes/hermesHome";
import { migrateProfileModelConfig } from '../ai/hermes/modelRuntimeConfig';
import { disableProfilePlugin, ensureProfilePluginEnabled, migrateLegacySkillAutoLoad, ROLE_API_SERVER_TOOLSETS } from "../ai/hermes/roleProfileConfig";
import {
  copyDirectorApiRuntimeToCrewProfiles,
  profileNameForRole,
  pruneCollidingOxlycRoleSkills,
} from "../ai/hermes/roleProfileSync";
import { ensureRoleWikiPlugin, ROLE_WIKI_PLUGIN_ID, ensureProjectBoardPlugin, PROJECT_BOARD_PLUGIN_ID } from "../ai/hermes/roleWikiPlugin";
import type { ProjectRoleSkillFile } from "./roleProfileStore";

/** 工具包资源目录（随包走 resources/**，dev 与打包版同一条路径，见 demoAssetSeed）。 */
export function filmCrewProfilesSourceDir(): string {
  return path.join(app.getAppPath(), "resources", "film-crew-profiles-v2", "profiles");
}

/**
 * 供给选项（主要供测试注入）。
 * @param sourceDir 工具包 profiles 目录；缺省用随包资源目录。
 * @param homeDir   Hermes home 目录；缺省用 os.homedir()。
 */
export type FilmCrewProvisionOptions = {
  sourceDir?: string;
  homeDir?: string;
};

/** 工具包岗位目录名（与 resources/film-crew-profiles-v2/profiles/ 下的目录一一对应）。 */
const FILM_CREW_DEPTS = [
  "film-director",
  "screenwriter",
  "cinematographer",
  "gaffer",
  "production-designer",
] as const;

/**
 * Hermes 官方的 agent-managed procedural-memory skill。
 * 非导演 Profile 独立持有同名副本；导演仅使用受管的 film-directing。
 * 核心岗位 skill 保持工具包权威且不交给 Curator。
 */
export const ROLE_WORKFLOW_LEARNING_SKILL = "role-workflow-learning";

/**
 * 工具包部门目录名 → 内置角色 roleId（与 roleProfileStore 内置角色注册表一致）。
 * 供给最终落到 profileNameForRole(roleId) 对应的 Hermes Profile。
 * 这样 UI 设置页（readHermesRoleSkills(roleId)）能读到工具包 skill；
 * 若直接用工具包目录名（film-director / production-designer），
 * 导演/美术在 UI 里将读不到（Issue #73 反馈）。
 */
const FILM_CREW_ROLE_MAP: Record<string, string> = {
  "film-director": "film-director",
  screenwriter: "screenwriter",
  cinematographer: "cinematographer",
  gaffer: "gaffer",
  "production-designer": "production-designer",
};

/**
 * 读取工具包某部门的 skill 树（SKILL.md + references/），转成 ProjectRoleSkillFile[]，
 * **原样读取、不改内容**。
 */
export function readToolkitSkills(deptDir: string): ProjectRoleSkillFile[] {
  const skillsDir = path.join(deptDir, "skills");
  if (!fs.existsSync(skillsDir)) return [];
  const result: ProjectRoleSkillFile[] = [];
  for (const skillName of fs.readdirSync(skillsDir)) {
    const skillDir = path.join(skillsDir, skillName);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(skillDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    const skillMd = path.join(skillDir, "SKILL.md");
    if (!fs.existsSync(skillMd)) continue;
    const references: Record<string, string> = {};
    const refDir = path.join(skillDir, "references");
    if (fs.existsSync(refDir)) {
      for (const refName of fs.readdirSync(refDir)) {
        const refPath = path.join(refDir, refName);
        try {
          if (fs.statSync(refPath).isFile()) references[refName] = fs.readFileSync(refPath, "utf8");
        } catch { /* 单个引用文件读取失败不阻断。 */ }
      }
    }
    result.push({
      name: `${skillName}.md`,
      content: fs.readFileSync(skillMd, "utf8"),
      ...(Object.keys(references).length ? { references } : {}),
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 读取工具包的原生 `skills.auto_load`；旧包的 `always_load` 只作迁移兼容。
 * Hermes 通过 auto_load 将技能正文加入该岗位的会话上下文。
 */
export function readToolkitAlwaysLoad(deptDir: string): string[] {
  const configPath = path.join(deptDir, "config.yaml");
  if (!fs.existsSync(configPath)) return [];
  try {
    const config = parse(fs.readFileSync(configPath, "utf8"));
    const names = config?.skills?.auto_load ?? config?.skills?.always_load;
    return Array.isArray(names)
      ? names.filter((name): name is string => typeof name === "string").map(name => name.trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

/**
 * 读取工具包某部门 config.yaml 顶层的 `toolsets` 列表（例如 `[kanban, file]`）。
 *
 * 这是 Hermes 启用 Kanban 编排的**正确**开关：`tools/kanban_tools.py` 的 check_fn
 * 通过 `cfg.get("toolsets", [])`（顶层 `toolsets` 键）判断当前 profile 是否开启 kanban 工具集。
 * 工具包每个部门的 config.yaml 都自带自己的顶层 toolsets；供给时额外加入只读 wiki。
 * 注意：顶层开关只负责通过 kanban 工具自身的 check_fn；API Server 会话还必须在
 * `platform_toolsets.api_server` 中包含 `kanban`，否则工具集会在进入 registry 前被过滤。
 */
function readToolkitToolsets(deptDir: string): string[] {
  const configPath = path.join(deptDir, "config.yaml");
  if (!fs.existsSync(configPath)) return [];
  try {
    const text = fs.readFileSync(configPath, "utf8");
    const match = text.match(/^\s*toolsets:\s*$/m);
    if (!match) return [];
    const rest = text.slice(match.index!);
    const names: string[] = [];
    for (const line of rest.split("\n").slice(1)) {
      if (/^\s*-\s*\S/.test(line)) {
        names.push(line.trim().replace(/^-\s*/, "").trim());
      } else {
        break;
      }
    }
    return names.filter(Boolean);
  } catch {
    return [];
  }
}

/** 读取工具包某部门 config.yaml 的 `kanban:` 块原文（导演编排所需）。 */
function readToolkitKanbanBlock(deptDir: string): string | null {
  const configPath = path.join(deptDir, "config.yaml");
  if (!fs.existsSync(configPath)) return null;
  try {
    const text = fs.readFileSync(configPath, "utf8");
    const match = text.match(/^kanban:[\s\S]*$/m);
    if (!match) return null;
    // 截到下一个顶层键（非缩进的 `\S` 行）为止。
    const lines = match[0].split("\n");
    const out: string[] = [];
    for (const line of lines) {
      if (out.length && /^\S/.test(line) && line.trim()) break;
      out.push(line);
    }
    return out.join("\n");
  } catch {
    return null;
  }
}

type YamlEntry = {
  key: string | null;
  lines: string[];
};

const MANAGED_CONFIG_KEYS = new Set(["toolsets", "platform_toolsets", "skills", "kanban"]);

function normalizeYaml(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/**
 * 把 YAML 按指定缩进层级切成 mapping entry。这里只解析供给器拥有的四个简单配置块，
 * 不尝试把完整 YAML 反序列化；entry 以外的注释和未知配置仍按原文保留。
 */
function splitYamlEntries(text: string, indent: number): YamlEntry[] {
  const entries: YamlEntry[] = [];
  const header = new RegExp(`^${" ".repeat(indent)}([A-Za-z_][A-Za-z0-9_-]*):(?:\\s*(.*))?$`);
  let current: YamlEntry | null = null;
  for (const line of normalizeYaml(text).split("\n")) {
    const match = header.exec(line);
    if (match) {
      if (current) entries.push(current);
      current = { key: match[1], lines: [line] };
      continue;
    }
    if (!current) current = { key: null, lines: [] };
    current.lines.push(line);
  }
  if (current) entries.push(current);
  return entries;
}

function headerValue(entry: YamlEntry): string {
  const line = entry.lines[0] || "";
  const separator = line.indexOf(":");
  return separator >= 0 ? line.slice(separator + 1).trim() : "";
}

function yamlValueIdentity(value: string): string {
  return value.trim().replace(/^(["'])(.*)\1$/, "$2");
}

function uniqueYamlValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    const identity = yamlValueIdentity(value);
    if (!value || !identity || seen.has(identity)) continue;
    seen.add(identity);
    out.push(value);
  }
  return out;
}

function listValues(entry: YamlEntry, itemIndent: number): string[] {
  const values: string[] = [];
  const inline = headerValue(entry);
  const inlineMatch = /^\[(.*)\]$/.exec(inline);
  if (inlineMatch && inlineMatch[1].trim()) {
    values.push(...inlineMatch[1].split(",").map((value) => value.trim()));
  }
  const item = new RegExp(`^${" ".repeat(itemIndent)}-\\s*(.+?)\\s*$`);
  for (const line of entry.lines.slice(1)) {
    const match = item.exec(line);
    if (match) values.push(match[1]);
  }
  return values;
}

function mergeTopLevelListBlock(key: string, blocks: readonly YamlEntry[], additions: readonly string[]): string[] {
  const values = uniqueYamlValues([...blocks.flatMap((block) => listValues(block, 2)), ...additions]);
  return values.length ? [`${key}:`, ...values.map((value) => `  - ${value}`)] : [`${key}: []`];
}

/** 合并一个顶层 mapping，并把指定的二级 list 字段去重合并。 */
function mergeTopLevelMappingBlock(
  key: string,
  blocks: readonly YamlEntry[],
  listFields: ReadonlySet<string>,
  listAdditions: ReadonlyMap<string, readonly string[]>,
  replaceListFields: ReadonlySet<string> = new Set(),
  listRemovals: ReadonlyMap<string, readonly string[]> = new Map(),
): string[] {
  const children = blocks.flatMap((block) => splitYamlEntries(block.lines.slice(1).join("\n"), 2));
  const order: string[] = [];
  const latest = new Map<string, YamlEntry>();
  const lists = new Map<string, string[]>();
  const seenLists = new Set<string>();
  const comments: string[] = [];

  for (const child of children) {
    if (!child.key) {
      for (const line of child.lines) {
        if (line.trim() && !comments.includes(line)) comments.push(line);
      }
      continue;
    }
    if (!order.includes(child.key)) order.push(child.key);
    if (listFields.has(child.key)) {
      seenLists.add(child.key);
      if (!replaceListFields.has(child.key)) {
        lists.set(child.key, [...(lists.get(child.key) || []), ...listValues(child, 4)]);
      }
    } else {
      // 同名冲突采用最后一份（与常见 YAML loader 的 last-value 语义一致）。
      latest.set(child.key, child);
    }
  }

  for (const [field, additions] of listAdditions) {
    if (!order.includes(field)) order.push(field);
    lists.set(field, [...(lists.get(field) || []), ...additions]);
  }

  const out = [`${key}:`, ...comments];
  for (const childKey of order) {
    if (listFields.has(childKey)) {
      const removed = new Set(
        (listRemovals.get(childKey) || []).map((value) => yamlValueIdentity(value)),
      );
      const values = uniqueYamlValues(lists.get(childKey) || [])
        .filter((value) => !removed.has(yamlValueIdentity(value)));
      if (!values.length && !seenLists.has(childKey) && !listAdditions.has(childKey)) continue;
      if (!values.length) out.push(`  ${childKey}: []`);
      else out.push(`  ${childKey}:`, ...values.map((value) => `    - ${value}`));
      continue;
    }
    const child = latest.get(childKey);
    if (child) out.push(...child.lines);
  }
  while (out.length > 1 && !out[out.length - 1].trim()) out.pop();
  return out.length > 1 ? out : [`${key}: {}`];
}

/**
 * 把四个受管顶层块一次规范化为唯一实例。现有 A2A 项只保留，不在这里决定开关；
 * 项目打开后由 configureA2aForRoleProfiles 按用户设置统一启用或移除。
 */
function mergeProfileConfig(
  text: string,
  toolkitToolsets: readonly string[],
  alwaysLoad: readonly string[],
  kanbanBlock: string | null,
  workerCliToolsets?: readonly string[],
  alwaysLoadRemovals: readonly string[] = [],
): string {
  const entries = splitYamlEntries(text, 0);
  const blocksFor = (key: string) => entries.filter((entry) => entry.key === key);
  const canonical = new Map<string, string[]>();

  canonical.set("toolsets", mergeTopLevelListBlock("toolsets", blocksFor("toolsets"), toolkitToolsets));
  const managedPlatformKeys = new Set(["api_server"]);
  const platformDefaults = new Map<string, readonly string[]>([["api_server", ROLE_API_SERVER_TOOLSETS]]);
  if (workerCliToolsets) {
    managedPlatformKeys.add("cli");
    platformDefaults.set("cli", workerCliToolsets);
  }
  canonical.set(
    "platform_toolsets",
    mergeTopLevelMappingBlock(
      "platform_toolsets",
      blocksFor("platform_toolsets"),
      managedPlatformKeys,
      platformDefaults,
      workerCliToolsets ? new Set(["cli"]) : new Set(),
    ),
  );
  canonical.set(
    "skills",
    mergeTopLevelMappingBlock(
      "skills",
      blocksFor("skills"),
      new Set(["always_load", "auto_load", "external_dirs"]),
      new Map([["auto_load", [
        ...blocksFor("skills").flatMap(block => splitYamlEntries(block.lines.slice(1).join("\n"), 2))
          .filter(entry => entry.key === "always_load").flatMap(entry => listValues(entry, 4)),
        ...alwaysLoad,
      ]]]),
      new Set(),
      new Map([["always_load", alwaysLoadRemovals], ["auto_load", alwaysLoadRemovals]]),
    ),
  );

  const toolkitKanban = kanbanBlock
    ? splitYamlEntries(kanbanBlock, 0).filter((entry) => entry.key === "kanban")
    : [];
  const existingKanban = blocksFor("kanban");
  if (existingKanban.length || toolkitKanban.length) {
    canonical.set(
      "kanban",
      mergeTopLevelMappingBlock("kanban", [...existingKanban, ...toolkitKanban], new Set(), new Map()),
    );
  }

  const emitted = new Set<string>();
  const output: string[] = [];
  for (const entry of entries) {
    if (!entry.key || !MANAGED_CONFIG_KEYS.has(entry.key)) {
      output.push(...entry.lines);
      continue;
    }
    if (emitted.has(entry.key)) continue;
    emitted.add(entry.key);
    const replacement = canonical.get(entry.key);
    if (replacement) output.push(...replacement);
  }
  for (const key of ["toolsets", "platform_toolsets", "skills", "kanban"]) {
    if (!emitted.has(key) && canonical.has(key)) output.push(...canonical.get(key)!);
  }

  const merged = output.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return merged ? migrateLegacySkillAutoLoad(`${merged}\n`) : "";
}

/**
 * 读取/初始化目标 Profile 的 config.yaml。
 */
function readOrInitProfileConfig(profileHome: string): string {
  const configPath = path.join(profileHome, "config.yaml");
  if (fs.existsSync(configPath)) return fs.readFileSync(configPath, "utf8");
  return "";
}

let atomicSequence = 0;

function temporarySibling(target: string, purpose: "stage" | "backup"): string {
  atomicSequence += 1;
  return path.join(
    path.dirname(target),
    `.oxlyc-${purpose}-${path.basename(target)}-${process.pid}-${atomicSequence}`,
  );
}

/** 同卷暂存 + rename；失败时尽力恢复旧文件。 */
function atomicWrite(target: string, content: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const stage = temporarySibling(target, "stage");
  const backup = temporarySibling(target, "backup");
  let backedUp = false;
  try {
    fs.writeFileSync(stage, content, "utf8");
    if (fs.existsSync(target)) {
      fs.renameSync(target, backup);
      backedUp = true;
    }
    fs.renameSync(stage, target);
    if (backedUp) fs.rmSync(backup, { force: true });
  } catch (error) {
    if (backedUp && !fs.existsSync(target) && fs.existsSync(backup)) {
      try { fs.renameSync(backup, target); } catch { /* 保留 backup 供人工恢复。 */ }
    }
    throw error;
  } finally {
    try { fs.rmSync(stage, { force: true }); } catch { /* best effort */ }
    if (fs.existsSync(target)) {
      try { fs.rmSync(backup, { force: true }); } catch { /* best effort */ }
    }
  }
}

function seedRoleWorkflowLearningSkill(sourceDir: string, profileHome: string): boolean {
  const source = path.join(path.dirname(sourceDir), ROLE_WORKFLOW_LEARNING_SKILL, "SKILL.md");
  if (!fs.existsSync(source)) return false;
  const target = path.join(profileHome, "skills", ROLE_WORKFLOW_LEARNING_SKILL, "SKILL.md");
  // Agent-managed skill 是角色成长真身：只在首次供给时建立，之后绝不从资源包覆盖。
  if (!fs.existsSync(target)) atomicWrite(target, fs.readFileSync(source, "utf8"));
  return fs.existsSync(target);
}

/**
 * 等价于官方 `hermes curator adopt <skill>` 的本地 Profile 标记。
 * `created_by: agent` 在 Hermes 官方实现中是 Curator 管理授权，不是作者署名。
 */
function adoptRoleWorkflowLearningSkill(profileHome: string): void {
  const usagePath = path.join(profileHome, "skills", ".usage.json");
  let usage: Record<string, Record<string, unknown>> = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(usagePath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) usage = parsed;
  } catch {
    usage = {};
  }
  const current = usage[ROLE_WORKFLOW_LEARNING_SKILL];
  if (current?.created_by === "agent") return;
  usage[ROLE_WORKFLOW_LEARNING_SKILL] = {
    use_count: 0,
    view_count: 0,
    last_used_at: null,
    last_viewed_at: null,
    patch_count: 0,
    patch_generation: 0,
    last_reused_patch_generation: 0,
    last_patched_at: null,
    created_at: new Date().toISOString(),
    state: "active",
    pinned: false,
    archived_at: null,
    ...(current || {}),
    created_by: "agent",
  };
  atomicWrite(usagePath, `${JSON.stringify(usage, null, 2)}\n`);
}

function copyDirSync(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

/**
 * 只镜像源工具包当前拥有的顶层 skill 目录。每个受管目录先完整复制到同卷暂存目录，
 * 再以 rename 交换；这样旧 references/ 和旧文件会随旧目录一起移除，旁边的用户 skill 不受影响。
 */
export function mirrorManagedSkillDirectories(sourceSkills: string, targetSkills: string): void {
  fs.mkdirSync(targetSkills, { recursive: true });
  for (const entry of fs.readdirSync(sourceSkills, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const source = path.join(sourceSkills, entry.name);
    if (!fs.existsSync(path.join(source, "SKILL.md"))) continue;
    const target = path.join(targetSkills, entry.name);
    const stage = temporarySibling(target, "stage");
    const backup = temporarySibling(target, "backup");
    let backedUp = false;
    try {
      copyDirSync(source, stage);
      if (fs.existsSync(target)) {
        fs.renameSync(target, backup);
        backedUp = true;
      }
      fs.renameSync(stage, target);
      if (backedUp) fs.rmSync(backup, { recursive: true, force: true });
    } catch (error) {
      if (backedUp && !fs.existsSync(target) && fs.existsSync(backup)) {
        try { fs.renameSync(backup, target); } catch { /* 保留 backup 供人工恢复。 */ }
      }
      throw error;
    } finally {
      try { fs.rmSync(stage, { recursive: true, force: true }); } catch { /* best effort */ }
      if (fs.existsSync(target)) {
        try { fs.rmSync(backup, { recursive: true, force: true }); } catch { /* best effort */ }
      }
    }
  }
}

/** Remove director skills superseded by the single SWS 08 directing skill. */
function pruneRetiredCreativeSkills(profileHome: string, dept: string): void {
  const skillsRoot = path.resolve(profileHome, "skills");
  const names = dept === "film-director" ? ["acting-direction", "tig-blocking-map", ROLE_WORKFLOW_LEARNING_SKILL]
    : dept === "gaffer" ? ["film-lighting", ROLE_WORKFLOW_LEARNING_SKILL] : [ROLE_WORKFLOW_LEARNING_SKILL];
  for (const name of names) {
    const target = path.resolve(skillsRoot, name);
    if (path.dirname(target) !== skillsRoot || !fs.existsSync(target)) continue;
    if (fs.lstatSync(target).isSymbolicLink()) continue;
    const archive = path.join(profileHome, "retired-skills", `${name}-${Date.now()}`);
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    fs.renameSync(target, archive);
  }
}

/**
 * 把工具包某部门的内容供给到对应 Profile：
 *  - SOUL.md：只供给工具包人格；任务规则放在岗位 skill 与 Kanban 工具中。
 *  - skills/：镜像替换工具包拥有的 skill 目录（SKILL.md + references/），保留其它用户 skill。
 *  - config.yaml：供给原生工具集和 skills.auto_load；协作编排由 Hermes 管理。
 */
function retireLegacyDispatcherSettings(home: string): void {
  const marker = path.join(home, '.oxlyc-native-dispatcher-v1');
  if (fs.existsSync(marker)) return;
  const file = path.join(home, 'config.yaml');
  if (fs.existsSync(file)) {
    const before = fs.readFileSync(file, 'utf8');
    const after = retireLegacyCrewDispatcherConfig(before);
    if (after !== before) {
      const backup = path.join(home, 'retired-workflow', 'config.before-native-dispatcher.yaml');
      if (!fs.existsSync(backup)) atomicWrite(backup, before);
      atomicWrite(file, after);
    }
  }
  atomicWrite(marker, 'Native dispatcher settings are user controlled.\n');
}

function retireLegacySkillLoading(home: string): void {
  const marker = path.join(home, '.oxlyc-native-skill-loading-v1');
  if (fs.existsSync(marker)) return;
  const file = path.join(home, 'config.yaml');
  if (fs.existsSync(file)) {
    const before = fs.readFileSync(file, 'utf8');
    const after = migrateLegacySkillAutoLoad(before);
    if (after !== before) {
      const backup = path.join(home, 'retired-workflow', 'config.before-native-skill-loading.yaml');
      if (!fs.existsSync(backup)) atomicWrite(backup, before);
      atomicWrite(file, after);
    }
  }
  atomicWrite(marker, 'Skill loading uses Hermes native skills.auto_load.\n');
}

/** Yield only between complete departments. Each migration and directory swap
 * remains synchronous and uses the same path as an explicit settings refresh. */
function* provisionDepartments(options: FilmCrewProvisionOptions): Generator<void, number> {
  const sourceDir = options.sourceDir || filmCrewProfilesSourceDir();
  const homeDir = options.homeDir;
  if (!fs.existsSync(sourceDir)) return 0;
  const mainHome = hermesProfileHome(hermesActiveProfile(), homeDir);
  releaseNativeSkillOwnership(mainHome);
  const profilesRoot = path.join(hermesRoot(homeDir), 'profiles');
  if (fs.existsSync(profilesRoot)) {
    for (const profile of fs.readdirSync(profilesRoot, { withFileTypes: true })) {
      if (profile.isDirectory() && !profile.isSymbolicLink()) releaseNativeSkillOwnership(path.join(profilesRoot, profile.name));
    }
  }
  retireLegacyDispatcherSettings(mainHome);
  ensureProjectBoardPlugin(mainHome);
  if (hermesActiveProfile() === 'oxlyc' && fs.existsSync(path.join(mainHome, 'config.yaml'))) ensureProjectScopePlugin(mainHome);
  let count = 0;
  for (const deptName of FILM_CREW_DEPTS) {
    yield;
    try {
      const deptDir = path.join(sourceDir, deptName);
      if (!fs.existsSync(deptDir)) continue;
      const roleId = FILM_CREW_ROLE_MAP[deptName] ?? deptName;
      const profile = profileNameForRole(roleId);
      const home = hermesProfileHome(profile, homeDir);
      fs.mkdirSync(home, { recursive: true });
      releaseNativeSkillOwnership(home);
      retireLegacyDispatcherSettings(home);
      const wikiPluginInstalled = ensureRoleWikiPlugin(home);
      ensureProjectBoardPlugin(home);
      const nativeMarker = path.join(home, ".oxlyc-native-crew-workflow-v1");
      // Migrate app-owned defaults once, then leave the native role's skills,
      // persona and tool configuration under the user's control.
      const existingScreenwriting = deptName === 'screenwriter' && fs.existsSync(path.join(home, 'skills', 'screenwriting', 'SKILL.md'));
      if (fs.existsSync(nativeMarker) || existingScreenwriting) {
        migrateCreativeWorkflowDefaults(sourceDir, profile, home);
        migrateCreativeOnlyWorkflowDefaults(sourceDir, profile, home);
        migrateCreativeOnlyWorkflowDefaults(sourceDir, profile, home, 'prompt-template-v2');
        migrateShotContinuityDefaults(sourceDir, profile, home);
        migrateCrewWorkflowSafety(sourceDir, profile, home);
        retireLegacyArtReferences(profile, home);
        retireLegacySkillLoading(home);
        ensureProjectScopePlugin(home);
        if (!fs.existsSync(nativeMarker)) atomicWrite(nativeMarker, "Hermes owns the crew workflow.\n");
        count += 1;
        continue;
      }

      // 1) SOUL：仅保留岗位人格，清除旧版嵌入的流程规则。
      // Preserve retired reference contents before the first full skill mirror.
      retireLegacyArtReferences(profile, home);
      const soulPath = path.join(deptDir, "SOUL.md");
      if (fs.existsSync(soulPath) && !(deptName === 'screenwriter' && fs.existsSync(path.join(home, 'SOUL.md')))) {
        const toolkitSoul = fs.readFileSync(soulPath, "utf8");
        if (toolkitSoul.trim()) atomicWrite(path.join(home, "SOUL.md"), stripManagedCrewRules(toolkitSoul));
      }

      // 2) skills：只镜像受管 skill 目录。目录级交换会清掉同一 skill 里的旧 references，
      //    但绝不清空整个 Profile skills/（用户 skill 与 Hermes 原生外链都不受影响）。
      const sourceSkills = path.join(deptDir, "skills");
      if (fs.existsSync(sourceSkills)) {
        mirrorManagedSkillDirectories(sourceSkills, path.join(home, "skills"));
      }
      if (["film-director", "cinematographer", "gaffer"].includes(deptName)) {
        pruneRetiredCreativeSkills(home, deptName);
      } else if (seedRoleWorkflowLearningSkill(sourceDir, home)) {
        adoptRoleWorkflowLearningSkill(home);
      }
      pruneCollidingOxlycRoleSkills(home);

      // 3) config.yaml：顶层 toolsets 携带工具包的 [kanban, file]（启用 Kanban 的正确开关）、
      //    platform_toolsets.api_server 补齐 kanban + skills + 只读 wiki，合并原生 auto_load。
      //    四个受管顶层块在一次合并中去重；A2A 原样保留，由后续设置层统一处理。
      const kanbanBlock = readToolkitKanbanBlock(deptDir);
      const alwaysLoad = readToolkitAlwaysLoad(deptDir);
      // 视频剧组只常驻本岗位的产出技能；独立技能仍可显式调用。
      // 编剧不参与本次视频流水线调整，保留其原有常驻配置。
      if (deptName === "screenwriter") alwaysLoad.push(ROLE_WORKFLOW_LEARNING_SKILL);
      const toolkitToolsets = [...new Set([...readToolkitToolsets(deptDir), "wiki"])];
      const workerCliToolsets = undefined;
      let config = migrateProfileModelConfig(mergeProfileConfig(
        readOrInitProfileConfig(home),
        toolkitToolsets,
        alwaysLoad,
        kanbanBlock,
        workerCliToolsets,
        deptName === "screenwriter" ? [] : [ROLE_WORKFLOW_LEARNING_SKILL, ...(deptName === "gaffer" ? ["film-lighting"] : []), ...(deptName === "film-director" ? ["acting-direction", "tig-blocking-map"] : []), ...(deptName === "production-designer" ? ["crimson-stage-editorial"] : [])],
      ));
      if (wikiPluginInstalled) config = ensureProfilePluginEnabled(config, ROLE_WIKI_PLUGIN_ID);
      config = disableProfilePlugin(config, PROJECT_BOARD_PLUGIN_ID);
      if (config.trim()) atomicWrite(path.join(home, "config.yaml"), config);
      ensureProjectScopePlugin(home);
      retireLegacySkillLoading(home);
      atomicWrite(nativeMarker, "Hermes owns the crew workflow.\n");
      migrateCreativeWorkflowDefaults(sourceDir, profile, home);
      migrateCreativeOnlyWorkflowDefaults(sourceDir, profile, home);
      migrateCreativeOnlyWorkflowDefaults(sourceDir, profile, home, 'prompt-template-v2');
      migrateShotContinuityDefaults(sourceDir, profile, home);
      migrateCrewWorkflowSafety(sourceDir, profile, home);
      retireLegacyArtReferences(profile, home);

      count += 1;
    } catch {
      // 单个部门供给失败不阻断其它部门（幂等，下次可重试）。
    }
  }
  try {
    copyDirectorApiRuntimeToCrewProfiles(homeDir);
  } catch {
    // 密钥补齐失败不阻断供给。
  }
  return count;
}

export function provisionFilmCrewProfiles(options: FilmCrewProvisionOptions = {}): number {
  const departments = provisionDepartments(options);
  let step = departments.next();
  while (!step.done) step = departments.next();
  return step.value;
}

export async function provisionStartupCrewProfiles(signal: AbortSignal, options: FilmCrewProvisionOptions = {}): Promise<boolean> {
  signal.throwIfAborted();
  const departments = provisionDepartments(options);
  let step = departments.next();
  while (!step.done) {
    await new Promise<void>(resolve => setImmediate(resolve));
    signal.throwIfAborted();
    step = departments.next();
  }
  return step.value === FILM_CREW_DEPTS.length;
}
