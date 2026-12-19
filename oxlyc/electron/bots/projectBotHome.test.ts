import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { app } from 'electron';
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
vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd(), getPreferredSystemLanguages: () => ['zh-CN'], getLocale: () => 'en' } }));
vi.mock('../ai/hermes/runtimeManager', () => ({ resolveManagedHermesLaunch: vi.fn() }));
vi.mock('../roles/roleProfileStore', () => ({ listProjectRoleProfiles: () => [] }));
vi.mock('../ai/hermes/roleProfileSync', () => ({ profileNameForRole: (name: string) => name }));
import { resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager';
import { ensureBotDramaServer, ensureProjectBotHome, mergeBotDefaults, projectBotHome, projectBotProfileHome, projectBotProfiles, seedProjectBotProfile } from './projectBotHome';
import { DRAMA_BOT_MCP_PATH, verifyBotDramaToken } from '../capabilityCore/dramaProjectBridge';
import { oxlycMcpServerName } from '../capabilityCore/hermesMcpRegistration';
import { bindProjectBotCanvas } from './projectBotCanvas';
import { RETIRED_ART_REFERENCES } from '../roles/retiredArtReferences';
import { projectBoardId } from '../kanban/projectBoard';
const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(profile = 'film-director') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-defaults-')); roots.push(root);
  const source = path.join(root, 'global/profiles', profile), home = path.join(root, 'project/profiles', profile);
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'config.yaml'), 'model: original\n');
  return { root, source, home, metadata: path.join(home, 'profile.yaml') };
}

it('sets a native launch language only when missing and keeps explicit language choices', () => {
  const { source, home } = fixture();
  const file = path.join(home, 'config.yaml');
  const seed = () => seedProjectBotProfile(source, home, undefined, undefined, 'zh');
  const config = () => parse(fs.readFileSync(file, 'utf8'));
  seedProjectBotProfile(source, home);
  seed();
  expect(config().display.language).toBe('zh');
  fs.writeFileSync(file, JSON.stringify({ ...config(), display: { language: 'ja' } }));
  fs.writeFileSync(path.join(source, 'config.yaml'), 'model: original\ndisplay:\n  language: fr\n');
  seed();
  expect(config().display.language).toBe('ja');
  const other = path.join(path.dirname(home), 'other');
  seedProjectBotProfile(source, other, undefined, undefined, 'zh');
  expect(parse(fs.readFileSync(path.join(other, 'config.yaml'), 'utf8')).display.language).toBe('fr');
});

it('seeds the native webapp per role and preserves independent project languages across a runtime update', async () => {
  const { root } = fixture();
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  vi.stubEnv('OXLYC_HERMES_PROFILE', 'oxlyc');
  const primary = path.join(root, 'global/profiles/oxlyc');
  fs.mkdirSync(primary, { recursive: true });
  fs.writeFileSync(path.join(primary, 'config.yaml'), 'model: original\n');
  const languages = vi.spyOn(app, 'getPreferredSystemLanguages').mockReturnValue(['zh-HK', 'en']);
  try {
    const launch = { command: '/managed/python', args: ['-m'], pythonPathEntry: '/source/v1' };
    vi.mocked(resolveManagedHermesLaunch).mockReturnValue(launch);
    const scope = (id: string) => ({ id, dir: path.join(root, id), storage: '' });
    const file = (id: string, profile: string) => path.join(projectBotProfileHome(scope(id), profile), 'config.yaml');
    const config = (id: string, profile: string) => parse(fs.readFileSync(file(id, profile), 'utf8'));
    const locales = (id: string) => ['default', 'oxlyc', 'film-director'].map(profile => config(id, profile).display.language);
    await ensureProjectBotHome(scope('first'));
    expect(locales('first')).toEqual(['zh-hant', 'zh-hant', 'zh-hant']);
    for (const [profile, language] of [['default', 'en'], ['film-director', 'ja']]) {
      const changed = config('first', profile);
      changed.display.language = language;
      fs.writeFileSync(file('first', profile), JSON.stringify(changed));
    }
    languages.mockReturnValue(['zh-CN']);
    vi.mocked(resolveManagedHermesLaunch).mockReturnValue({ ...launch, pythonPathEntry: '/source/v2' });
    await ensureProjectBotHome(scope('first'));
    await ensureProjectBotHome(scope('second'));
    expect(locales('first')).toEqual(['en', 'zh', 'ja']);
    expect(locales('second')).toEqual(['zh', 'zh', 'zh']);
    expect(fs.readFileSync(path.join(primary, 'config.yaml'), 'utf8')).toBe('model: original\n');
  } finally {
    languages.mockRestore();
  }
});

it('allocates the project Webapp independently and preserves an existing project listener', () => {
  const { source, home } = fixture();
  const listener = { host: '127.0.0.1', port: 47010, enabled: true };
  fs.writeFileSync(path.join(source, 'config.yaml'), JSON.stringify({ model: 'original', webapp: listener }));
  seedProjectBotProfile(source, home);
  const file = path.join(home, 'config.yaml'), stampFile = path.join(home, '.oxlyc-profile-source.json');
  const config = () => parse(fs.readFileSync(file, 'utf8'));
  expect(config().webapp).toBeUndefined();
  // Previously seeded projects contain their old inherited listener in both the baseline and config.
  const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  stamp['config.yaml'].webapp = listener;
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  fs.writeFileSync(file, JSON.stringify({ ...config(), webapp: listener }));
  seedProjectBotProfile(source, home);
  expect(config().webapp).toBeUndefined();
  const projectListener = { ...listener, port: 47011 };
  fs.writeFileSync(file, JSON.stringify({ ...config(), webapp: projectListener }));
  seedProjectBotProfile(source, home);
  expect(config().webapp).toEqual(projectListener);
});

it.each([
  { cli: ['skills', 'file'], api_server: [], disabled: ['memory', 'session_search'] },
  { cli: '["file","no_mcp"]', api_server: "['wiki']", disabled: "['memory','session_search']" },
  { cli: [], api_server: ['no_mcp'], disabled: 'memory' },
])('respects native recall choices across project startup and template updates (%#)', ({ cli, api_server, disabled }) => {
  const { source, home } = fixture();
  const file = path.join(home, 'config.yaml');
  seedProjectBotProfile(source, home);
  const initial = parse(fs.readFileSync(file, 'utf8'));
  // Both native platforms include recall by default. A generated allowlist
  // here would narrow the remaining Hermes tools.
  expect(initial.platform_toolsets).toBeUndefined();
  expect(initial.memory).toBeUndefined();
  const policy = {
    memory: { memory_enabled: false, user_profile_enabled: false, write_approval: true, memory_char_limit: 8000 },
    platform_toolsets: { cli, api_server }, agent: { disabled_toolsets: disabled },
  };
  const saved = '# user settings\n' + JSON.stringify({ ...initial, ...policy }) + '\n';
  fs.writeFileSync(file, saved);
  const retained = ['state.db', 'state.db-wal', 'memories/MEMORY.md', 'memories/USER.md'].map(name => path.join(home, name));
  for (const name of retained) fs.writeFileSync(name, '保留 ' + name);
  seedProjectBotProfile(source, home);
  expect(fs.readFileSync(file, 'utf8')).toBe(saved);
  fs.writeFileSync(path.join(source, 'config.yaml'), 'model: updated\n');
  seedProjectBotProfile(source, home);
  expect(parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ ...policy, model: 'updated' });
  for (const name of retained) expect(fs.readFileSync(name, 'utf8')).toBe('保留 ' + name);
});

function groupTemplate(profile: string) {
  const { source, root } = fixture(profile);
  const scope = { id: 'group-tools-test', dir: path.join(root, 'project'), storage: '' };
  const home = projectBotProfileHome(scope, profile);
  const server = oxlycMcpServerName(profile);
  const role = [profile === 'storyboard-artist' ? 'vision' : 'kanban', 'skills', 'wiki', server];
  const tools = profile === 'oxlyc' ? ['memory', ...role] : [...role, 'memory'];
  const config = {
    model: 'original', plugins: { enabled: ['oxlyc-project-scope'] },
    agent: { disabled_toolsets: ['terminal'] },
    mcp_servers: { [server]: { enabled: true, url: 'http://127.0.0.1:8888/mcp' } },
    platform_toolsets: { cli: ['file'], api_server: tools },
  };
  const template = path.join(source, 'config.yaml');
  fs.writeFileSync(template, JSON.stringify(config));
  const seed = () => seedProjectBotProfile(source, home, profile, doc => bindProjectBotCanvas(doc, scope.id, profile, 8888, 'test'));
  const file = path.join(home, 'config.yaml');
  const read = () => parse(fs.readFileSync(file, 'utf8'));
  return { scope, home, template, config, seed, file, read };
}

it.each(['oxlyc', 'film-director', 'storyboard-artist'])('restores Hermes group tools to the managed %s project copy only', profile => {
  const { template, config, seed, read } = groupTemplate(profile);
  seed();
  seed();
  const saved = read();
  const [canvas] = Object.keys(saved.mcp_servers);
  expect(saved.platform_toolsets).toEqual({ cli: ['file'],
    api_server: ['hermes-api-server', ...config.platform_toolsets.api_server.map(name => name === oxlycMcpServerName(profile) ? canvas : name)] });
  expect(saved.agent.disabled_toolsets).toEqual(['terminal']);
  expect(fs.readFileSync(template, 'utf8')).toBe(JSON.stringify(config));
});

function bundledGroupTemplate(profile: string) {
  const fixture = groupTemplate(profile);
  const blender = profile === 'blender-u5927-u5e08';
  const receipt = path.join(path.dirname(fixture.template), blender ? 'blender-skills-source.json' : '.oxlyc-bot.json');
  if (blender) fs.copyFileSync(path.resolve('resources/blender-bot/SOURCE.json'), receipt);
  else fs.writeFileSync(receipt, JSON.stringify({ profile, id: profile.replace(/^oxlyc-/, '') }));
  const tools = ['terminal', 'file', 'skills', 'memory', ...(blender ? ['oxlyc', 'kanban', 'wiki'] : ['kanban', 'wiki', 'oxlyc'])];
  const original = JSON.stringify({ model: 'original', platform_toolsets: { api_server: tools } });
  fs.writeFileSync(fixture.template, original);
  return { ...fixture, receipt, tools, original };
}

it.each(['blender-u5927-u5e08', 'oxlyc-bot-jubao', 'oxlyc-bot-jingzai'])('restores bundled %s and its legacy project-only recall suffix without narrowing MCP', profile => {
  const { seed, scope, home, read, file, tools, template, original } = bundledGroupTemplate(profile);
  seed();
  const expected = ['hermes-api-server', 'terminal', 'file', 'skills', 'memory', 'kanban', 'wiki'];
  expect(read().platform_toolsets.api_server).toEqual(expected);
  const stampFile = path.join(home, '.oxlyc-profile-source.json');
  const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  stamp['config.yaml'].platform_toolsets.api_server = tools;
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  const old = read();
  old.platform_toolsets.api_server = [...tools, 'session_search'];
  old.mcp_servers.user_tool = { url: 'http://127.0.0.1:1/user-tool' };
  fs.writeFileSync(file, JSON.stringify(old));
  ensureBotDramaServer(scope, profile, 8888, 'test');
  seed();
  ensureBotDramaServer(scope, profile, 8888, 'test');
  seed();
  const saved = read();
  expect(saved.platform_toolsets.api_server).toEqual([...expected, 'session_search']);
  expect(Object.keys(saved.mcp_servers)).toEqual(expect.arrayContaining([
    'user_tool', expect.stringMatching(/^oxlyc_[0-9a-f]{16}$/), expect.stringMatching(/^drama_[0-9a-f]{14}$/),
  ]));
  expect(fs.readFileSync(template, 'utf8')).toBe(original);
});

it.each(['missing', 'wrong-profile', 'user-server', 'custom', 'native-picker'])('skips an unverified or edited bundled template (%s)', change => {
  const { receipt, original, template, seed, read } = bundledGroupTemplate('oxlyc-bot-jubao');
  const source = JSON.parse(original);
  if (change === 'missing') fs.unlinkSync(receipt);
  if (change === 'wrong-profile') fs.writeFileSync(receipt, JSON.stringify({ id: 'bot-jingzai', profile: 'oxlyc-bot-jingzai' }));
  if (change === 'user-server') source.mcp_servers = { oxlyc: { url: 'http://127.0.0.1:1/user' } };
  if (change === 'custom') source.platform_toolsets.api_server.push('web');
  if (change === 'native-picker') source.known_plugin_toolsets = { api_server: [] };
  fs.writeFileSync(template, JSON.stringify(source));
  seed();
  seed();
  expect(read().platform_toolsets.api_server).toEqual(source.platform_toolsets.api_server);
});

it('upgrades the old stamped template plus project-only recall and drama suffix once and honors later user removal', () => {
  const { scope, home, seed, file, read } = groupTemplate('film-director');
  seed();
  const stampFile = path.join(home, '.oxlyc-profile-source.json');
  const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  const previous = stamp['config.yaml'].platform_toolsets.api_server.slice(1);
  stamp['config.yaml'].platform_toolsets.api_server = previous;
  fs.writeFileSync(stampFile, JSON.stringify(stamp));
  const old = read();
  old.platform_toolsets.api_server = [...previous, 'session_search'];
  fs.writeFileSync(file, JSON.stringify(old));
  ensureBotDramaServer(scope, 'film-director', 8888, 'test');
  const legacy = read().platform_toolsets.api_server;
  expect(legacy.at(-1)).toMatch(/^drama_/);
  seed();
  seed();
  expect(read().platform_toolsets.api_server).toEqual(['hermes-api-server', ...legacy]);
  const custom = read();
  custom.platform_toolsets.api_server = legacy;
  fs.writeFileSync(file, JSON.stringify(custom));
  seed();
  expect(read().platform_toolsets.api_server).toEqual(legacy);
});

it.each(['custom-profile', 'custom-list', 'native-picker', 'other-server', 'opt-out'])('preserves non-template BOT group choices (%s)', choice => {
  const profile = choice === 'custom-profile' ? choice : 'film-director';
  const { template, config, seed, read } = groupTemplate(profile);
  if (choice === 'custom-list') config.platform_toolsets.api_server.push('web');
  if (choice === 'native-picker') Object.assign(config, { known_builtin_toolsets: { api_server: [] } });
  if (choice === 'other-server') config.mcp_servers[oxlycMcpServerName(profile)].url = 'http://127.0.0.1:8888/other';
  if (choice === 'opt-out') config.platform_toolsets.api_server = [];
  fs.writeFileSync(template, JSON.stringify(config));
  seed();
  seed();
  expect(read().platform_toolsets.api_server).not.toContain('hermes-api-server');
});

it.each(['picked', 'custom', 'disabled', 'untracked'])('leaves existing project group choices intact (%s)', choice => {
  const { seed, home, file, read } = groupTemplate('film-director');
  seed();
  const stampFile = path.join(home, '.oxlyc-profile-source.json');
  const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  const tools = stamp['config.yaml'].platform_toolsets.api_server.slice(1);
  stamp['config.yaml'].platform_toolsets.api_server = tools;
  fs.writeFileSync(stampFile, JSON.stringify(choice === 'untracked' ? {} : stamp));
  const saved = read();
  saved.platform_toolsets.api_server = choice === 'custom' ? [...tools, 'file'] : choice === 'disabled' ? [] : tools;
  if (choice === 'picked') saved.known_builtin_toolsets = { api_server: ['terminal', 'file'] };
  fs.writeFileSync(file, JSON.stringify(saved));
  seed();
  seed();
  expect(read().platform_toolsets.api_server).toEqual(saved.platform_toolsets.api_server);
});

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
    expect(server.protocol).toBe('legacy');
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

it.each([null,'shot-blocking-v2','shot-blocking-v3'])('refreshes the saved project BOT tool catalog while preserving existing restrictions (%s)', version => {
  const { root } = fixture(), scope = { id:'saved-project',dir:root,storage:root }, profile='saved-bot';
  const identity = version ? [scope.id,profile,version] : [scope.id,profile];
  const former = 'drama_' + createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0,14);
  const home = projectBotProfileHome(scope,profile), file = path.join(home,'config.yaml');
  fs.mkdirSync(home,{recursive:true});
  fs.writeFileSync(file,JSON.stringify({ mcp_servers:{[former]:{url:'http://127.0.0.1:8080'+DRAMA_BOT_MCP_PATH,enabled:false}},
    agent:{disabled_toolsets:[former]}, platform_toolsets:{cli:['mcp-'+former],api_server:['no_mcp']} }));
  ensureBotDramaServer(scope,profile,8080,'project-token');
  const updated = parse(fs.readFileSync(file,'utf8')), names = Object.keys(updated.mcp_servers);
  expect(names).toHaveLength(1);
  expect(names[0]).not.toBe(former);
  expect(updated.mcp_servers[names[0]].enabled).toBe(false);
  expect(updated.agent.disabled_toolsets).toEqual(names);
  expect(updated.platform_toolsets).toEqual({cli:['mcp-'+names[0]],api_server:['no_mcp']});
});

it('distinguishes the empty root from Dopi while preserving renamed roles and local data', async () => {
  const { root, source } = fixture('oxlyc');
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  vi.stubEnv('OXLYC_HERMES_PROFILE', 'oxlyc');
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue({ command: '/managed/python', args: ['-m'], pythonPathEntry: '/source' });
  const scope = { id: 'duplicate-titles', dir: path.join(root, 'project'), storage: '' };
  const home = projectBotHome(scope), main = projectBotProfileHome(scope, 'oxlyc');
  const metadata = path.join(home, 'profile.yaml');
  const title = (dir: string) => parse(fs.readFileSync(path.join(dir, 'profile.yaml'), 'utf8')).ui_meta['hermes-bots'].title;
  // Existing installations seeded both profiles with the same fallback.
  seedProjectBotProfile(source, home);
  seedProjectBotProfile(source, main);
  expect([title(home), title(main)]).toEqual(['Dopi', 'Dopi']);
  fs.writeFileSync(path.join(main, 'auth.json'), '{}');
  fs.writeFileSync(path.join(home, 'state.db'), 'preserved');
  await ensureProjectBotHome(scope);
  expect([title(home), title(main)]).toEqual(['Hermes（默认）', 'Dopi']);
  expect(fs.readFileSync(path.join(main, 'auth.json'), 'utf8')).toBe('{}');
  expect(fs.readFileSync(path.join(home, 'state.db'), 'utf8')).toBe('preserved');
  // Removing the named role changes the roster but leaves the template in use.
  const marker = path.join(home, 'profiles', '.deleted', 'oxlyc');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '');
  await ensureProjectBotHome(scope);
  expect(title(home)).toBe('Dopi');
  fs.writeFileSync(metadata, 'ui_meta:\n  hermes-bots:\n    title: 我的助理\n    color: blue\n');
  fs.unlinkSync(marker);
  await ensureProjectBotHome(scope);
  expect(parse(fs.readFileSync(metadata, 'utf8')).ui_meta['hermes-bots']).toEqual({ title: '我的助理', color: 'blue' });
  expect(title(main)).toBe('Dopi');
});

it('keeps a shared Memory Wiki menu separate from each native profile’s installation and consent on upgrade', async () => {
  const { root } = fixture('film-director');
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  vi.stubEnv('OXLYC_HERMES_PROFILE', 'oxlyc');
  const primary = path.join(root, 'global/profiles/oxlyc');
  fs.mkdirSync(primary, { recursive: true });
  fs.writeFileSync(path.join(primary, 'config.yaml'), 'model: original\n');
  const scope = { id: 'wiki', dir: path.join(root, 'project'), storage: '' };
  const launch = { command: '/managed/python', args: ['-m'], pythonPathEntry: '/source/v1' };
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue(launch);
  const home = await ensureProjectBotHome(scope);
  const file = (profile: string) => path.join(projectBotProfileHome(scope, profile), 'config.yaml');
  const config = (profile: string) => parse(fs.readFileSync(file(profile), 'utf8'));
  const plugin = 'memory-wiki';
  const menu = path.join(home, 'desktop-plugins', plugin, 'plugin.js');
  const backend = (profile: string) => path.join(projectBotProfileHome(scope, profile), 'plugins', plugin, 'plugin.yaml');
  fs.mkdirSync(path.dirname(menu), { recursive: true });
  fs.writeFileSync(menu, 'shared desktop entry');
  fs.mkdirSync(path.dirname(backend('oxlyc')), { recursive: true });
  fs.writeFileSync(backend('oxlyc'), 'name: memory-wiki\n');
  const main = config('oxlyc'), director = config('film-director');
  main.plugins.enabled.push(plugin);
  director.plugins.disabled = [plugin];
  fs.writeFileSync(file('oxlyc'), JSON.stringify(main));
  fs.writeFileSync(file('film-director'), JSON.stringify(director));

  vi.mocked(resolveManagedHermesLaunch).mockReturnValue({ ...launch, pythonPathEntry: '/source/v2' });
  await ensureProjectBotHome(scope);
  expect(fs.readFileSync(menu, 'utf8')).toBe('shared desktop entry');
  expect(fs.readFileSync(backend('oxlyc'), 'utf8')).toBe('name: memory-wiki\n');
  expect(config('oxlyc').plugins.enabled).toContain(plugin);
  expect(config('film-director').plugins.disabled).toContain(plugin);
  for (const profile of ['default', 'film-director']) {
    expect(config(profile).plugins.enabled).not.toContain(plugin);
    expect(fs.existsSync(backend(profile))).toBe(false);
  }
});

it('refreshes native preparation after an upgrade or a return to a previously prepared directory', async () => {
  const { root } = fixture();
  vi.stubEnv('HERMES_HOME', path.join(root, 'global'));
  const primary = path.join(root, 'global/profiles/oxlyc');
  fs.mkdirSync(primary, { recursive: true });
  fs.writeFileSync(path.join(primary, 'config.yaml'), 'model: original\n');
  const scope = { id: 'upgrade-cache', dir: path.join(root, 'project'), storage: '' };
  const binding = path.join(projectBotHome(scope), 'oxlyc-project.json');
  fs.mkdirSync(path.dirname(binding), { recursive: true });
  fs.writeFileSync(binding, JSON.stringify({ projectId: scope.id, directory: scope.dir, boardId: projectBoardId(scope.id) }));
  const launch = { command: '/managed/python', args: ['-m'], pythonPathEntry: '/source/old' };
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue(launch);
  const execute = (execFile as unknown as Record<symbol, ReturnType<typeof vi.fn>>)[promisify.custom];
  execute.mockClear();
  const home = await ensureProjectBotHome(scope);
  expect(parse(fs.readFileSync(path.join(home, 'profile.yaml'), 'utf8')).ui_meta['hermes-bots'].title).toBe('Hermes（默认）');
  const namedMetadata = path.join(projectBotProfileHome(scope, 'oxlyc'), 'profile.yaml');
  expect(parse(fs.readFileSync(namedMetadata, 'utf8')).ui_meta['hermes-bots'].title).toBe('Dopi');
  for (const profile of ['default', 'oxlyc', 'film-director']) {
    const config = path.join(projectBotProfileHome(scope, profile), 'config.yaml');
    expect(parse(fs.readFileSync(config, 'utf8')).display.language).toBe('zh');
  }
  expect(syncSavedBotModel).toHaveBeenCalledWith(home, { allowUnavailable: true, officialWebapp: true });
  expect(JSON.parse(execute.mock.calls[0][2].env.OXLYC_BOT_PREPARE)).toMatchObject({ repairProjectSessions: true });
  expect(JSON.parse(fs.readFileSync(binding, 'utf8'))).toMatchObject({ sessionWorkspaceVersion: 1 });
  const retained = path.join(home, 'state.db');
  fs.writeFileSync(retained, 'existing native chat');
  await ensureProjectBotHome(scope);
  expect(execute).toHaveBeenCalledTimes(1);
  vi.mocked(resolveManagedHermesLaunch).mockReturnValue({ ...launch, pythonPathEntry: '/source/new' });
  await ensureProjectBotHome(scope);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(JSON.parse(execute.mock.calls[1][2].env.OXLYC_BOT_PREPARE)).toMatchObject({ repairProjectSessions: false });
  const renamed = { ...scope, dir: path.join(root, '分镜 排练') };
  fs.renameSync(scope.dir, renamed.dir);
  await ensureProjectBotHome(renamed);
  fs.renameSync(renamed.dir, scope.dir);
  await ensureProjectBotHome(scope);
  expect(execute).toHaveBeenCalledTimes(4);
  expect(JSON.parse(execute.mock.calls[3][2].env.OXLYC_BOT_PREPARE)).toMatchObject({ previousDirectories: [renamed.dir], repairProjectSessions: false });
  expect(JSON.parse(fs.readFileSync(binding, 'utf8'))).toMatchObject({ directory: scope.dir });

  fs.renameSync(scope.dir, renamed.dir);
  execute.mockRejectedValueOnce(new Error('Preparation interrupted'));
  await expect(ensureProjectBotHome(renamed)).rejects.toThrow('Preparation interrupted');
  fs.renameSync(renamed.dir, scope.dir);
  await ensureProjectBotHome(scope);
  expect(JSON.parse(execute.mock.calls[5][2].env.OXLYC_BOT_PREPARE)).toMatchObject({ previousDirectories: [renamed.dir] });
  expect(JSON.parse(fs.readFileSync(binding, 'utf8'))).not.toHaveProperty('sessionWorkspaceMoves');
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
