import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const { state } = vi.hoisted(() => ({ state: { root: '' } }));
vi.mock('../ai/hermes/hermesHome', () => ({ hermesRoot: () => state.root, hermesProfileHome: (profile: string) => path.join(state.root, 'profiles', profile) }));
import { DesktopBotProjectScope, ensureDesktopProjectScopePlugin, PROJECT_SCOPE_PLUGIN } from './desktopBotProjectScope';

beforeEach(() => { state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-project-scope-')); });
afterEach(() => { fs.rmSync(state.root, { recursive: true, force: true }); });

it('filters the native all-profile history by each row owner and project', async () => {
  const scope = { id: 'project-a', dir: path.join(state.root, 'a'), storage: '', home: path.join(state.root, 'a/native') };
  const api = vi.fn(async (owner: string, request: { path: string }) => {
    expect(request.path).toContain(`profile=${owner}`);
    return { cwd: request.path.includes('/foreign?') ? path.join(state.root, 'b') : scope.dir };
  });
  const ownership = new DesktopBotProjectScope(api);
  const sessions = [{ id: 'director-chat', profile: 'film-director' }, { id: 'camera-chat', profile: 'cinematographer' },
    { id: 'foreign', profile: 'film-director' }, { id: 'unknown' }, { id: 'bad-owner', profile: '../other-project' }];
  expect(await ownership.filterSessions({ sessions, count: sessions.length }, 'all', scope)).toEqual({ sessions: sessions.slice(0, 2), count: 2 });
  expect(ownership.owns('cinematographer', 'camera-chat', scope.id)).toBe(true);
  expect(ownership.owns('film-director', 'camera-chat', scope.id)).toBe(false);
  expect(api).toHaveBeenCalledTimes(3);
});

it('installs only the app routing plugin and preserves native skills, persona and configuration', () => {
  const home = path.join(state.root, 'profiles/film-director');
  fs.mkdirSync(path.join(home, 'skills/native-original'), { recursive: true });
  const config = 'model: keep-user-model\nplugins:\n  enabled:\n    - native-existing\nskills:\n  auto_load:\n    - native-skill\n    - film-directing\n';
  fs.writeFileSync(path.join(home, 'config.yaml'), config);
  fs.writeFileSync(path.join(home, 'SOUL.md'), 'user persona');
  fs.writeFileSync(path.join(home, 'skills/native-original/SKILL.md'), 'native skill');
  ensureDesktopProjectScopePlugin('film-director');
  ensureDesktopProjectScopePlugin('film-director');
  const updated = fs.readFileSync(path.join(home, 'config.yaml'), 'utf8');
  expect(updated).toContain('model: keep-user-model');
  expect(updated).toContain('- native-existing');
  expect(updated).toContain('- native-skill');
  expect(updated.match(/- oxlyc-project-scope/g)).toHaveLength(1);
  expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('user persona');
  expect(fs.readFileSync(path.join(home, 'skills/native-original/SKILL.md'), 'utf8')).toBe('native skill');
  expect(fs.readdirSync(path.join(home, 'backups/project-scope'))).toHaveLength(1);
  expect(fs.readFileSync(path.join(home, 'plugins', PROJECT_SCOPE_PLUGIN, '__init__.py'), 'utf8')).toContain('def route_project_tool');
  ensureDesktopProjectScopePlugin('unrelated-hermes-profile');
  expect(fs.existsSync(path.join(state.root, 'profiles/unrelated-hermes-profile'))).toBe(false);
});

it('persists native runtime ownership without changing global board selection', async () => {
  const current = path.join(state.root, 'kanban/current');
  fs.mkdirSync(path.dirname(current), { recursive: true });
  fs.writeFileSync(current, 'user-board');
  const api = vi.fn(async () => ({ cwd: path.join(state.root, 'a') }));
  const ownership = new DesktopBotProjectScope(api);
  const a = { id: 'a', dir: path.join(state.root, 'a'), storage: '' };
  const b = { id: 'b', dir: path.join(state.root, 'b'), storage: '' };
  await ownership.assert('film-director', 's', a);
  await expect(ownership.assert('film-director', 's', b)).rejects.toThrow('其他项目');
  expect(api).toHaveBeenCalledOnce();
  expect(fs.readFileSync(current, 'utf8')).toBe('user-board');
  expect(fs.readdirSync(path.join(state.root, 'oxlyc/project-workspaces'))).toHaveLength(1);
});
