import { waitForDesktopStartup } from '../desktopStartupReadiness';
import { waitForPortableRuntimeReady } from '../ai/hermes/portableRuntimeBinding';
import { app } from 'electron';
import fs from 'node:fs';
import { migrateCrewWorkflowSafety } from '../roles/crewWorkflowSafetyMigration';
import { retireLegacyArtReferences } from '../roles/retiredArtReferences';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execHermesPython } from '../ai/hermes/portableRuntimeProcess';
import { verifyBundledRuntimeFile } from '../runtime/nodeRuntime';
import { Document, isMap, isSeq, parseDocument } from 'yaml';
import { hermesActiveProfile, hermesProfileHome } from '../ai/hermes/hermesHome';
import { resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager';
import { ensureProjectScopePlugin } from '../ai/hermes/projectScopePlugin';
import { ensureProviderActivityPlugin } from '../ai/hermes/providerActivityPlugin';
import { ensureRoleWikiPlugin } from '../ai/hermes/roleWikiPlugin';
import { listProjectRoleProfiles } from '../roles/roleProfileStore';
import { profileNameForRole } from '../ai/hermes/roleProfileSync';
import { projectBoardId } from '../kanban/projectBoard';
import { botChatTitle } from './desktopBotRoster';
import type { BotProjectScope } from './desktopBotProjectScope';
import { BLENDER_BOT_PROFILE } from './blenderBot';
import { migrateBotPersona } from './botPersonaMigration';
import { mergeProjectBotEnv, projectBotEnvBaseline } from './projectBotEnv';
import { syncSavedBotModel } from './botModelConfig';
import { ensureProjectBotMemory } from './projectBotMemory';
import { botDramaToken, DRAMA_BOT_MCP_PATH } from '../capabilityCore/dramaProjectBridge';
import { readMcpPort } from '../capabilityCore/lockfile';
import { readToken } from '../capabilityCore/security';

const PROFILE_TITLES: Record<string, string> = {
  oxlyc: 'Dopi', 'film-director': '导演', gaffer: '表演指导', cinematographer: '摄影指导',
  'production-designer': '美术', screenwriter: '编剧', 'storyboard-artist': '分镜师',
  'oxlyc-bot-jubao': '剧宝', 'oxlyc-bot-jingzai': '镜仔', [BLENDER_BOT_PROFILE]: 'Blender大师',
};
const AVATARS = ['avatar.png', 'avatar.jpg', 'avatar.webp'];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const pending = new Map<string, Promise<void>>();
const prepared = new Map<string, string>();
export function invalidateProjectBotHome(home: string): void { prepared.delete(home); }
export const projectBotHome = (scope: Pick<BotProjectScope, 'dir'>) => path.join(scope.dir, '.oxlyc', 'hermes-bots-native');
export const projectBotProfileHome = (scope: Pick<BotProjectScope, 'dir'>, profile: string) => profile === 'default' ? projectBotHome(scope) : path.join(projectBotHome(scope), 'profiles', profile);

function profileTitles(scope: BotProjectScope): Record<string, string> {
  return { ...Object.fromEntries(listProjectRoleProfiles(scope.id).map(role => [profileNameForRole(role.id), role.name])), ...PROFILE_TITLES };
}

// Hermes 0.22 keeps native deletion markers outside the deleted profile tree.
const deletedProfile = (home: string) => path.join(path.dirname(home), '.deleted', path.basename(home));
export function projectBotProfiles(scope: BotProjectScope): string[] {
  return Object.keys(profileTitles(scope)).filter(profile => {
    const source = hermesProfileHome(profile), target = projectBotProfileHome(scope, profile);
    return fs.existsSync(path.join(source, 'config.yaml'))
      && !fs.existsSync(deletedProfile(source)) && !fs.existsSync(deletedProfile(target));
  });
}

function write(file: string, value: string): void {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === value) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(temp, value); fs.renameSync(temp, file); }
  finally { fs.rmSync(temp, { force: true }); }
}

/** Three-way merge: project edits survive, unchanged defaults follow their source.
 * Skills themselves use Hermes' native external_dirs and are never duplicated. */
export function mergeBotDefaults(previous: unknown, local: unknown, next: unknown): unknown {
  if (JSON.stringify(local) === JSON.stringify(previous)) return next;
  if (![previous, local, next].every(value => value && typeof value === 'object' && !Array.isArray(value))) return local;
  const before = previous as Record<string, unknown>, current = local as Record<string, unknown>, after = next as Record<string, unknown>;
  const result = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!(key in after) && JSON.stringify(current[key]) === JSON.stringify(before[key])) delete result[key];
    else if (key in after) result[key] = mergeBotDefaults(before[key], current[key], after[key]);
  }
  return result;
}

export function seedProjectBotProfile(source: string, home: string, title = PROFILE_TITLES[path.basename(source)] || path.basename(source)): void {
  migrateBotPersona(path.basename(source), home);
  if (!fs.existsSync(path.join(source, 'config.yaml'))) throw new Error('岗位配置不存在');
  const stampFile = path.join(home, '.oxlyc-profile-source.json');
  const before = fs.existsSync(stampFile) ? JSON.parse(fs.readFileSync(stampFile, 'utf8')) as Record<string, unknown> : {};
  const stamp: Record<string, unknown> = {};
  let inheritsRuntime = false;
  for (const name of ['config.yaml', 'profile.yaml', '.env', 'SOUL.md', '.oxlyc-bot-model-selection.json']) {
    const sourceFile = path.join(source, name), target = path.join(home, name);
    if (!fs.existsSync(sourceFile) && name !== 'profile.yaml') continue;
    const original = fs.existsSync(sourceFile) ? fs.readFileSync(sourceFile, 'utf8') : '{}';
    if (name.endsWith('.yaml')) {
      const incoming = parseDocument(original);
      if (incoming.errors.length) throw new Error('岗位配置无法解析');
      if (name === 'config.yaml') {
        const external = incoming.getIn(['skills', 'external_dirs']);
        const dirs = isSeq(external) ? external.toJSON() as string[] : [];
        incoming.setIn(['skills', 'external_dirs'], [...new Set([path.join(source, 'skills'), ...dirs])]);
      } else {
        const existing = incoming.getIn(['ui_meta', 'hermes-bots', 'title']);
        const displayName = incoming.get('display_name');
        if (typeof existing !== 'string' || !existing.trim()) incoming.setIn(['ui_meta', 'hermes-bots', 'title'],
          typeof displayName === 'string' && displayName.trim() ? displayName : title);
        // Room transcripts from another install/project must not be copied.
        const ui = incoming.get('ui_meta', true);
        if (ui && typeof ui === 'object' && 'items' in ui) {
          for (const key of (ui.items as Array<{ key: { value?: unknown } }>).map(item => String(item.key.value))) {
            if (key === 'hermes-bots-groups' || key.startsWith('oxlyc-bots-groups-')) incoming.deleteIn(['ui_meta', key]);
          }
        }
      }
      const next = incoming.toJSON();
      const local = fs.existsSync(target) ? parseDocument(fs.readFileSync(target, 'utf8')) : undefined;
      if (local?.errors.length) throw new Error('项目岗位配置无法解析，原文件已保留');
      // The old no-metadata branch wrote the slug but never recorded its default.
      // Supply that exact baseline once; renamed titles and other user edits win.
      const legacyMetadata = name === 'profile.yaml' && !Object.hasOwn(before, name);
      const previous = legacyMetadata ? { ui_meta: { 'hermes-bots': { title: path.basename(source) } } } : before[name];
      const merged = local ? mergeBotDefaults(previous, local.toJSON(), next) : next;
      if (name === 'config.yaml') {
        const model = (merged as Record<string, unknown>).model;
        inheritsRuntime = JSON.stringify(model) === JSON.stringify(next.model);
      }
      if (!local || JSON.stringify(local.toJSON()) !== JSON.stringify(merged)) {
        if (local && legacyMetadata) {
          const backup = path.join(home, 'backups', 'profile-display-names-v1.yaml');
          if (!fs.existsSync(backup)) write(backup, fs.readFileSync(target, 'utf8'));
        }
        write(target, new Document(merged).toString({ lineWidth: 0 }));
      }
      stamp[name] = next;
    } else {
      const local = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : undefined;
      if (name === '.env') {
        write(target, mergeProjectBotEnv(before[name], local, original, inheritsRuntime));
        stamp[name] = projectBotEnvBaseline(original);
      } else {
        if (local === undefined || hash(local) === before[name]) write(target, original);
        stamp[name] = hash(original);
      }
    }
  }
  // Import presentation assets once. A project avatar edit/removal stays local.
  if (!before.avatarSeeded && !AVATARS.some(name => fs.existsSync(path.join(home, 'assets', name)))) {
    const avatar = AVATARS.find(name => fs.existsSync(path.join(source, 'assets', name)));
    if (avatar) {
      fs.mkdirSync(path.join(home, 'assets'), { recursive: true });
      fs.copyFileSync(path.join(source, 'assets', avatar), path.join(home, 'assets', avatar), fs.constants.COPYFILE_EXCL);
    }
  }
  stamp.avatarSeeded = true;
  fs.mkdirSync(path.join(home, 'skills'), { recursive: true });
  fs.mkdirSync(path.join(home, 'memories'), { recursive: true });
  write(stampFile, JSON.stringify(stamp));
  ensureProjectScopePlugin(home);
  ensureProviderActivityPlugin(home);
  // Skills are shared through external_dirs; apply only native per-profile policy here.
  migrateCrewWorkflowSafety(undefined, path.basename(home), home);
  retireLegacyArtReferences(path.basename(source), home);
  ensureProjectBotMemory(home);
  const wikiPlugin = path.join(app.getAppPath(), 'resources', 'hermes-plugins', 'oxlyc-role-wiki');
  if (fs.existsSync(path.join(source, 'plugins', 'oxlyc-role-wiki'))) {
    ensureRoleWikiPlugin(home, wikiPlugin);
    if (path.basename(path.dirname(source)).toLowerCase() === 'profiles') {
      const root = path.join(path.dirname(path.dirname(source)), 'wiki', 'roles', path.basename(source));
      write(path.join(home, '.oxlyc-shared-wiki.json'), JSON.stringify({ root }));
    }
  }
}

/** Hermes multiplexes named MCP servers; derive a distinct name for every project profile. */
export function ensureBotDramaServer(scope: BotProjectScope, profile: string, port = readMcpPort(), secret = readToken()): void {
  if (!port || !secret) return;
  const file = path.join(projectBotProfileHome(scope, profile), 'config.yaml');
  if (!fs.existsSync(file)) return;
  const doc = parseDocument(fs.readFileSync(file, 'utf8'));
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) return;
  const configured = doc.get('mcp_servers', true);
  if (configured && !isMap(configured) && doc.get('mcp_servers') !== null) return;
  if (configured && doc.get('mcp_servers') === null) doc.set('mcp_servers', {});
  const name = 'drama_' + hash(JSON.stringify([scope.id, profile])).slice(0, 14);
  const url = 'http://127.0.0.1:' + port + DRAMA_BOT_MCP_PATH;
  const authorization = 'Bearer ' + botDramaToken(scope.id, secret);
  const key = ['mcp_servers', name];
  const settings = doc.toJS() || {};
  const servers = Object.entries(settings.mcp_servers || {}) as [string, { enabled?: unknown; url?: string }][];
  const others = servers.filter(([server, config]) => server !== name && config
    && !['false', '0', 'no', 'off'].includes(String(config.enabled).toLowerCase())).map(([server]) => server);
  let changed = false;
  // A native profile clone includes the source's signed server and allowlists. Rekey it
  // before discovery so a copied BOT cannot expose its source project's analyses.
  for (const [server, config] of servers) {
    if (server === name || !/^drama_[a-f0-9]{14}$/.test(server) || !/^http:\/\/127\.0\.0\.1:\d+\/mcp\/project-drama$/.test(config?.url || '')) continue;
    if (!doc.hasIn(key)) doc.setIn(key, doc.getIn(['mcp_servers', server], true));
    doc.deleteIn(['mcp_servers', server]);
    for (const listKey of [['toolsets'], ['agent', 'disabled_toolsets'], ...Object.keys(settings.platform_toolsets || {}).map(platform => ['platform_toolsets', platform])]) {
      const list = doc.getIn(listKey);
      if (!isSeq(list)) continue;
      (list.toJSON() as unknown[]).forEach((item, index) => {
        if (item === server || item === 'mcp-' + server) list.set(index, item === server ? name : 'mcp-' + name);
      });
    }
    changed = true;
  }
  if (doc.getIn([...key, 'url']) !== url || doc.getIn([...key, 'headers', 'Authorization']) !== authorization) {
    doc.setIn([...key, 'url'], url);
    doc.setIn([...key, 'headers', 'Authorization'], authorization);
    doc.setIn([...key, 'timeout'], 120);
    changed = true;
  }
  // Hermes auto-discovers MCP servers when using default toolsets. Extend just
  // the existing desktop/API allowlists; creating a new list would drop its defaults.
  for (const key of [['platform_toolsets', 'cli'], ['platform_toolsets', 'api_server']]) {
    const list = doc.getIn(key);
    if (!isSeq(list)) continue;
    const options = list.toJSON() as unknown[];
    // Native platform lists with no named MCP server implicitly enable every
    // configured server. Adding a first name there would hide the existing tools.
    const includesServer = (server: string) => options.includes(server) || options.includes('mcp-' + server);
    if (others.some(includesServer) && !options.includes('no_mcp') && !includesServer(name)) {
      doc.addIn(key, name);
      changed = true;
    }
  }
  if (changed) write(file, doc.toString({ lineWidth: 0 }));
}

async function prepare(scope: BotProjectScope): Promise<void> {
  const root = projectBotHome(scope);
  fs.mkdirSync(root, { recursive: true });
  const scopeFile = path.join(root, 'oxlyc-project.json');
  const binding = { projectId: scope.id, directory: scope.dir, boardId: projectBoardId(scope.id) };
  if (fs.existsSync(scopeFile)) {
    const current = JSON.parse(fs.readFileSync(scopeFile, 'utf8')) as typeof binding;
    if (current.projectId !== scope.id || path.resolve(current.directory) !== path.resolve(scope.dir)) throw new Error('BOT 数据目录已属于其他项目');
  }
  write(scopeFile, JSON.stringify(binding));
  const profiles = projectBotProfiles(scope), titles = profileTitles(scope);
  // A private default profile is part of Hermes' normal install layout.
  seedProjectBotProfile(hermesProfileHome(hermesActiveProfile()), root);
  ensureBotDramaServer(scope, 'default');
  for (const profile of profiles) seedProjectBotProfile(hermesProfileHome(profile), projectBotProfileHome(scope, profile), titles[profile]);
  // Native user-created BOTs are not in the managed role roster. Enable native
  // recall and telemetry before background DMs can start their model requests.
  const namedProfiles = path.join(root, 'profiles');
  if (fs.existsSync(namedProfiles)) for (const entry of fs.readdirSync(namedProfiles, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(entry.name)) {
      const home = path.join(namedProfiles, entry.name);
      ensureBotDramaServer(scope, entry.name);
      ensureProviderActivityPlugin(home);
      ensureProjectBotMemory(home);
    }
  }
  // A newer global selection also overrides project-local defaults. No session files are touched.
  syncSavedBotModel(root, { allowUnavailable: true });
  for (const profile of profiles) syncSavedBotModel(projectBotProfileHome(scope, profile), { allowUnavailable: true });
  const launch = resolveManagedHermesLaunch();
  if (!launch || launch.args[0] !== '-m') throw new Error('Hermes 原生项目 BOT 需要受管理的 Python 运行时');
  // External Python cannot read Electron's virtual ASAR filesystem.
  const script = path.join(app.getAppPath(), 'resources', 'hermes-native-bots', 'prepare_home.py')
    .replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  verifyBundledRuntimeFile(script);
  const { stdout } = await execHermesPython(launch.command, [script], {
    cwd: launch.cwd, windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, HERMES_HOME: root, PYTHONPATH: [launch.pythonPathEntry, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
      OXLYC_BOT_PREPARE: JSON.stringify({ root, directory: scope.dir, title: botChatTitle(scope.id),
        profiles: [{ name: 'default', source: hermesProfileHome(hermesActiveProfile()) }, ...profiles.map(name => ({ name, source: hermesProfileHome(name) }))] }) },
  });
  const result = JSON.parse(stdout) as { ok?: boolean };
  if (!result.ok) throw new Error('原生 BOT 会话迁移未完成，原聊天已保留');
}

export async function ensureProjectBotHome(scope: BotProjectScope): Promise<string> {
  await waitForDesktopStartup();
  await waitForPortableRuntimeReady();
  const home = projectBotHome(scope);
  const titles = profileTitles(scope);
  const sources = [...new Set([...projectBotProfiles(scope), hermesActiveProfile()])];
  const runtime = resolveManagedHermesLaunch();
  const signature = JSON.stringify([titles, runtime?.command, runtime?.pythonPathEntry, readMcpPort(), hash(readToken() || '')]) + sources.flatMap(profile => ['config.yaml', 'profile.yaml', '.env', 'SOUL.md', '.oxlyc-bot-model-selection.json', ...AVATARS.map(name => `assets/${name}`)].map(name => {
    const file = path.join(hermesProfileHome(profile), name);
    if (!fs.existsSync(file)) return `${profile}/${name}:missing`;
    const stat = fs.statSync(file);
    return `${profile}/${name}:${stat.mtimeMs}:${stat.size}`;
  })).join('|');
  if (prepared.get(home) === signature && fs.existsSync(path.join(home, 'oxlyc-project.json'))) return home;
  let job = pending.get(home);
  if (!job) {
    job = prepare(scope).then(() => { prepared.set(home, signature); }).finally(() => pending.delete(home));
    pending.set(home, job);
  }
  await job;
  return home;
}
