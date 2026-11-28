import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { syncSavedBotModel } from './botModelConfig';
const readiness = vi.hoisted(() => ({ desktop: vi.fn(async () => {}), portable: vi.fn(async () => {}) }));
vi.mock('../desktopStartupReadiness', () => ({ waitForDesktopStartup: readiness.desktop }));
vi.mock('../ai/hermes/portableRuntimeBinding', async original => ({ ...(await original<typeof import('../ai/hermes/portableRuntimeBinding')>()), waitForPortableRuntimeReady: readiness.portable }));
vi.mock('./botModelConfig', () => ({ syncSavedBotModel: vi.fn(() => false) }));
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return { ...actual, execFile: Object.assign(vi.fn(), { [promisify.custom]: vi.fn(async () => ({ stdout: '{"ok":true}' })) }) };
});
vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }));
vi.mock('../ai/hermes/runtimeManager', () => ({ resolveManagedHermesLaunch: vi.fn() }));
vi.mock('../roles/roleProfileStore', () => ({ listProjectRoleProfiles: () => [] }));
vi.mock('../ai/hermes/roleProfileSync', () => ({ profileNameForRole: (name: string) => name }));
import { resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager';
import { ensureBotDramaServer, ensureProjectBotHome, mergeBotDefaults, projectBotHome, projectBotProfileHome, projectBotProfiles, seedProjectBotProfile } from './projectBotHome';
import { DRAMA_BOT_MCP_PATH, verifyBotDramaToken } from '../capabilityCore/dramaProjectBridge';
import { RETIRED_ART_REFERENCES } from '../roles/retiredArtReferences';
const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(profile = 'film-director') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-defaults-')); roots.push(root);
  const source = path.join(root, 'global/profiles', profile), home = path.join(root, 'project/profiles', profile);
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'config.yaml'), 'model: original\n');
  return { root, source, home, metadata: path.join(home, 'profile.yaml') };
}

it('retires project-local art references without replacing customized skills or history', () => {
  const { source, home } = fixture('production-designer');
  const skill = path.join(home, 'skills/production-design');
  fs.mkdirSync(path.join(skill, 'references'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '# Customized current duties');
  fs.writeFileSync(path.join(home, 'state.db'), 'keep project history');
  for (const name of RETIRED_ART_REFERENCES) fs.writeFileSync(path.join(skill, 'references', name), `legacy ${name}`);
  seedProjectBotProfile(source, home);
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8')).toBe('# Customized current duties');
  expect(fs.readFileSync(path.join(home, 'state.db'), 'utf8')).toBe('keep project history');
  const backup = path.join(home, 'backups/retired-art-references-v1');
  const versions = fs.readdirSync(backup);
  expect(versions).toHaveLength(1);
  for (const name of RETIRED_ART_REFERENCES) {
    expect(fs.existsSync(path.join(skill, 'references', name))).toBe(false);
    expect(fs.readFileSync(path.join(backup, versions[0], 'skills/production-design/references', name), 'utf8')).toBe(`legacy ${name}`);
  }
});

it('binds each BOT profile to its project and preserves implicit MCP access and disabled platforms', () => {
  const { root } = fixture();
  const scope = { id: 'scope-project', dir: root, storage: root };
  const config = { mcp_servers: { original: { url: 'http://original' }, inactive: { enabled: false } },
    toolsets: ['web'], platform_toolsets: { cli: ['original', 'terminal'], api_server: ['no_mcp'] } };
  const registered = new Set<string>();
  for (const profile of ['default', 'custom-profile']) {
    const home = projectBotProfileHome(scope, profile), file = path.join(home, 'config.yaml');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config));
    ensureBotDramaServer(scope, profile, 8080, 'project-token');
    const saved = fs.readFileSync(file, 'utf8'), updated = parse(saved);
    const name = Object.keys(updated.mcp_servers).find(key => key.startsWith('drama_'))!;
    const server = updated.mcp_servers[name];
    expect(server.url).toBe('http://127.0.0.1:8080' + DRAMA_BOT_MCP_PATH);
    expect(verifyBotDramaToken(server.headers.Authorization.slice(7), 'project-token')).toBe(scope.id);
    expect(updated.toolsets).toEqual(config.toolsets);
    expect(updated.platform_toolsets).toEqual({ cli: [...config.platform_toolsets.cli, name], api_server: ['no_mcp'] });
    ensureBotDramaServer(scope, profile, 8080, 'project-token');
    expect(fs.readFileSync(file, 'utf8')).toBe(saved);
    registered.add(name);
  }
  expect(registered.size).toBe(2);
  const imported = { ...scope, id: 'different-project', dir: path.join(root, 'imported') };
  const copiedHome = projectBotProfileHome(imported, 'clone'), copiedConfig = path.join(copiedHome, 'config.yaml');
  fs.mkdirSync(copiedHome, { recursive: true });
  fs.copyFileSync(path.join(projectBotProfileHome(scope, 'default'), 'config.yaml'), copiedConfig);
  ensureBotDramaServer(imported, 'clone', 8080, 'project-token');
  const copy = parse(fs.readFileSync(copiedConfig, 'utf8'));
  const [name] = Object.keys(copy.mcp_servers).filter(key => key.startsWith('drama_'));
  expect(Object.keys(copy.mcp_servers)).toEqual(['original', 'inactive', name]);
  expect(copy.platform_toolsets.cli).toEqual(['original', 'terminal', name]);
  expect(verifyBotDramaToken(copy.mcp_servers[name].headers.Authorization.slice(7), 'project-token')).toBe(imported.id);
});

it('refreshes native preparation after an upgrade even when project configuration has not changed', async () => {
  const { root } = fixture();
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  const primary = path.join(root, 'global/profiles/oxlyc');
  fs.mkdirSync(primary, { recursive: true });
  fs.writeFileSync(path.join(primary, 'config.yaml'), 'model: original\n');
  const scope = { id: 'upgrade-cache', dir: path.join(root, 'project'), storage: '' };
  const launch = { command: '/managed/python', args: ['-m'], pythonPathEntry: '/source/old' };
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue(launch);
  const execute = (execFile as unknown as Record<symbol, ReturnType<typeof vi.fn>>)[promisify.custom];
  execute.mockClear();
  const home = await ensureProjectBotHome(scope);
  expect(syncSavedBotModel).toHaveBeenCalledWith(home, { allowUnavailable: true });
  const retained = path.join(home, 'state.db');
  fs.writeFileSync(retained, 'existing native chat');
  await ensureProjectBotHome(scope);
  expect(execute).toHaveBeenCalledTimes(1);
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue({ ...launch, pythonPathEntry: '/source/new' });
  await ensureProjectBotHome(scope);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(fs.readFileSync(retained, 'utf8')).toBe('existing native chat');
});

it.each([
  ['film-director', '导演'], ['gaffer', '表演指导'], ['cinematographer', '摄影指导'],
  ['production-designer', '美术'], ['screenwriter', '编剧'], ['storyboard-artist', '分镜师'],
  ['oxlyc-bot-jubao', '剧宝'], ['oxlyc-bot-jingzai', '镜仔'], ['blender-u5927-u5e08', 'Blender大师'],
])('initializes %s with its display name even without source metadata', (profile, title) => {
  const { source, home, metadata } = fixture(profile);
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(metadata, 'utf8')).ui_meta['hermes-bots'].title).toBe(title);
  expect(fs.existsSync(path.join(source, 'profile.yaml'))).toBe(false);
});

it('repairs legacy slugs once, backs up metadata and preserves project state and later renames', () => {
  const { source, home, metadata } = fixture();
  fs.mkdirSync(home, { recursive: true });
  const legacy = 'ui_meta:\n  hermes-bots:\n    title: film-director\n    color: purple\n';
  fs.writeFileSync(metadata, legacy);
  fs.writeFileSync(path.join(home, 'state.db'), 'existing project history');
  fs.writeFileSync(path.join(home, 'config.yaml'), 'model: project-choice\n');
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(metadata, 'utf8')).ui_meta['hermes-bots']).toEqual({ title: '导演', color: 'purple' });
  expect(fs.readFileSync(path.join(home, 'backups/profile-display-names-v1.yaml'), 'utf8')).toBe(legacy);
  expect(fs.readFileSync(path.join(home, 'state.db'), 'utf8')).toBe('existing project history');
  expect(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model).toBe('project-choice');
  // Even a deliberate rename back to the internal id is kept after migration.
  fs.writeFileSync(metadata, legacy);
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(metadata, 'utf8')).toBe(legacy);
});

it.each(['我的导演', 'My Director'])('preserves the existing project name %s', title => {
  const { source, home, metadata } = fixture();
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(metadata, JSON.stringify({ ui_meta: { 'hermes-bots': { title } } }));
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(metadata, 'utf8')).ui_meta['hermes-bots'].title).toBe(title);
});

it('uses native source titles or display names and retains avatar metadata', () => {
  const { source, home, metadata } = fixture();
  fs.writeFileSync(path.join(source, 'profile.yaml'), 'display_name: 张导\nui_meta:\n  hermes-bots:\n    shape: blobatar\n');
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(metadata, 'utf8')).ui_meta['hermes-bots']).toEqual({ shape: 'blobatar', title: '张导' });
  fs.writeFileSync(path.join(source, 'profile.yaml'), 'ui_meta:\n  hermes-bots:\n    title: 用户的导演\n');
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(metadata, 'utf8')).ui_meta['hermes-bots'].title).toBe('用户的导演');
});

it('seeds the native avatar once without overwriting another format or undoing removal', () => {
  const { source, home } = fixture('blender-u5927-u5e08');
  fs.mkdirSync(path.join(source, 'assets'));
  fs.writeFileSync(path.join(source, 'assets/avatar.png'), 'source avatar');
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(home, 'assets/avatar.png'), 'utf8')).toBe('source avatar');
  fs.unlinkSync(path.join(home, 'assets/avatar.png'));
  seedProjectBotProfile(source, home);
  expect(fs.existsSync(path.join(home, 'assets/avatar.png'))).toBe(false);
  const other = path.join(home, '../other');
  fs.mkdirSync(path.join(other, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(other, 'assets/avatar.webp'), 'custom avatar');
  seedProjectBotProfile(source, other);
  expect(fs.readdirSync(path.join(other, 'assets'))).toEqual(['avatar.webp']);
  expect(fs.readFileSync(path.join(other, 'assets/avatar.webp'), 'utf8')).toBe('custom avatar');
});

it('loads Blender in each project while honoring project and source native deletions', () => {
  const profile = 'blender-u5927-u5e08';
  const { root, source } = fixture(profile);
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  const a = { id: 'a', dir: path.join(root, 'a'), storage: '' }, b = { ...a, id: 'b', dir: path.join(root, 'b') };
  expect(projectBotProfiles(a)).toContain(profile);
  const deleted = path.join(projectBotHome(a), 'profiles/.deleted');
  fs.mkdirSync(deleted, { recursive: true });
  fs.writeFileSync(path.join(deleted, profile), '');
  expect(projectBotProfiles(a)).not.toContain(profile);
  expect(projectBotProfiles(b)).toContain(profile);
  fs.mkdirSync(path.join(source, '../.deleted'));
  fs.writeFileSync(path.join(source, '../.deleted', profile), '');
  expect(projectBotProfiles(b)).not.toContain(profile);
});
it('uses a separate native install per project', () => {
  expect(projectBotHome({ dir: '/projects/a' })).not.toBe(projectBotHome({ dir: '/projects/b' }));
});
it('follows source changes while preserving project choices and added settings', () => {
  expect(mergeBotDefaults({ model: 'old', providers: { base: { url: 'old' } } },
    { model: 'user', providers: { base: { url: 'old' }, extra: { url: 'user' } } },
    { model: 'new', providers: { base: { url: 'new' } } })).toEqual({ model: 'user', providers: { base: { url: 'new' }, extra: { url: 'user' } } });
});
it('reuses skills through native external_dirs without copying native state or changing source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-home-')); roots.push(root);
  const source = path.join(root, 'source'), home = path.join(root, 'project/profiles/film-director');
  fs.mkdirSync(path.join(source, 'skills/film-directing'), { recursive: true });
  fs.writeFileSync(path.join(source, 'config.yaml'), 'model: original\nskills:\n  auto_load: [film-directing]\n');
  fs.writeFileSync(path.join(source, 'SOUL.md'), 'original soul');
  fs.writeFileSync(path.join(source, 'state.db'), 'global history should not copy');
  fs.writeFileSync(path.join(source, 'skills/film-directing/SKILL.md'), 'user skill');
  const before = fs.readFileSync(path.join(source, 'config.yaml'), 'utf8');
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).skills.external_dirs).toEqual([path.join(source, 'skills')]);
  expect(fs.readdirSync(path.join(home, 'skills'))).toEqual([]);
  expect(fs.existsSync(path.join(home, 'state.db'))).toBe(false);
  expect(parse(fs.readFileSync(path.join(home, 'profile.yaml'), 'utf8')).ui_meta).toHaveProperty('hermes-bots');
  expect(fs.readFileSync(path.join(source, 'config.yaml'), 'utf8')).toBe(before);
  fs.writeFileSync(path.join(home, 'SOUL.md'), 'project user edit');
  fs.writeFileSync(path.join(source, 'SOUL.md'), 'updated source soul');
  const config = parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8'));
  config.model = 'project user model';
  fs.writeFileSync(path.join(home, 'config.yaml'), JSON.stringify(config));
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('project user edit');
  expect(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model).toBe('project user model');
});

it('repairs a missing inherited provider key in legacy env files with staged BOT credentials', () => {
  const { source, home } = fixture();
  fs.writeFileSync(path.join(source, 'config.yaml'), 'model:\n  provider: deepseek\n  default: deepseek-flash\n  base_url: https://api.deepseek.com/v1\n');
  const incoming = 'OPENAI_API_KEY=source-key\nDEEPSEEK_API_KEY=source-key\n';
  fs.writeFileSync(path.join(source, '.env'), incoming);
  seedProjectBotProfile(source, home);
  const stampFile = path.join(home, '.oxlyc-profile-source.json');
  const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  stamp['.env'] = createHash('sha256').update(incoming).digest('hex');
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  const local = '# local settings\nOPENAI_API_KEY=old-key\nOXLYC_BOT_TEST_API_KEY=staged-key\n';
  fs.writeFileSync(path.join(home, '.env'), local);
  fs.writeFileSync(path.join(home, 'state.db'), 'keep chats');
  fs.writeFileSync(path.join(home, 'memories/MEMORY.md'), 'keep memories');
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toBe(local + 'DEEPSEEK_API_KEY=source-key\n');
  expect(fs.readFileSync(stampFile, 'utf8')).not.toContain('source-key');
  expect(fs.readFileSync(stampFile, 'utf8')).not.toContain('staged-key');
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toBe(local + 'DEEPSEEK_API_KEY=source-key\n');
  expect(fs.readFileSync(path.join(home, 'state.db'), 'utf8')).toBe('keep chats');
  expect(fs.readFileSync(path.join(home, 'memories/MEMORY.md'), 'utf8')).toBe('keep memories');
});

it('refreshes inherited credentials individually while preserving local keys and removals', () => {
  const { source, home } = fixture();
  fs.writeFileSync(path.join(source, '.env'), 'DEEPSEEK_API_KEY=old-key\nLOCAL_API_KEY=original\nREMOVED_API_KEY=original\nRETIRED_API_KEY=original\n');
  seedProjectBotProfile(source, home);
  fs.writeFileSync(path.join(home, '.env'), 'DEEPSEEK_API_KEY=old-key\nLOCAL_API_KEY=user-choice\nRETIRED_API_KEY=original\nOXLYC_BOT_TEST_API_KEY=staged-key\n');
  fs.writeFileSync(path.join(source, '.env'), 'DEEPSEEK_API_KEY=rotated-key\nLOCAL_API_KEY=new-default\nREMOVED_API_KEY=new-default\n');
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toBe('DEEPSEEK_API_KEY=rotated-key\nLOCAL_API_KEY=user-choice\nOXLYC_BOT_TEST_API_KEY=staged-key\n');
});

it('does not import source credentials into a project that chose another model endpoint', () => {
  const { source, home } = fixture();
  fs.writeFileSync(path.join(source, '.env'), 'OPENAI_API_KEY=source-key\n');
  seedProjectBotProfile(source, home);
  const local = 'OPENAI_API_KEY=local-key\nOXLYC_BOT_TEST_API_KEY=staged-key\n';
  fs.writeFileSync(path.join(home, '.env'), local);
  fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  provider: custom\n  default: local-model\n  base_url: https://local.example/v1\n');
  fs.writeFileSync(path.join(source, '.env'), 'OPENAI_API_KEY=new-source-key\nDEEPSEEK_API_KEY=new-source-key\n');
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toBe(local);
});

it('waits for runtime admission before resolving Python or reading preparation cache inputs', async () => {
  const { root } = fixture();
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  fs.mkdirSync(path.join(root, 'global/profiles/oxlyc'), { recursive: true });
  fs.writeFileSync(path.join(root, 'global/profiles/oxlyc/config.yaml'), 'model: original\n');
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue({ command: '/managed/python', args: ['-m'], pythonPathEntry: '/source/admitted' });
  let release!: () => void;
  readiness.portable.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  vi.mocked(resolveManagedHermesLaunch).mockClear();
  const prepare = ensureProjectBotHome({ id: 'waiting-runtime', dir: path.join(root, 'project'), storage: '' });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  expect(resolveManagedHermesLaunch).not.toHaveBeenCalled();
  // A failed admission remains a first-use error, with no Python process or profile writes.
  readiness.desktop.mockRejectedValueOnce(new Error('Signed out'));
  await expect(ensureProjectBotHome({ id: 'signed-out', dir: path.join(root, 'other'), storage: '' })).rejects.toThrow('Signed out');
  release();
  await prepare;
  expect(resolveManagedHermesLaunch).toHaveBeenCalled();
});
