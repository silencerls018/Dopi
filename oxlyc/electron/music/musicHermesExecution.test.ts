import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
const mocks = vi.hoisted(() => ({ main: vi.fn(), create: vi.fn(), sync: vi.fn(), key: vi.fn() }));
vi.mock('../roles/roleProfileStore', () => ({ resolveGeneralApiRuntime: mocks.main }));
vi.mock('../ai/hermes/runtimeManager', () => ({ hermesRuntimeManager: { createClientForProfile: mocks.create } }));
vi.mock('../ai/hermes/hermesHome', () => ({ hermesProfileHome: () => process.env.MUSIC_PROFILE_TEST!,
  ensureProfileDirs: (home: string) => fs.mkdirSync(home, { recursive: true }) }));
vi.mock('../ai/hermes/roleProfileSync', () => ({ syncApiRuntimeToProfile: mocks.sync, ensureRoleProfileApiKey: mocks.key }));
import { runMusicHermesAnalysis } from './musicHermesExecution';
describe('music Hermes execution', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('uses the real Runs adapter with main settings and an unrelated-context-free profile', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-hermes-'));
    vi.stubEnv('MUSIC_PROFILE_TEST', root);
    const startRun = vi.fn(async () => ({ runId: 'run' }));
    const streamRun = vi.fn(async () => ({ status: 'completed', output: '{"valid":true}' }));
    mocks.create.mockResolvedValue({ startRun, streamRun, stopRun: vi.fn() });
    mocks.main.mockReturnValue({ model: 'first', provider: 'openai', apiKey: 'private', baseUrl: 'https://fixture.invalid' });
    try {
      const signal = new AbortController().signal;
      expect((await runMusicHermesAnalysis('音乐需求', signal, vi.fn())).text).toBe('{"valid":true}');
      mocks.main.mockReturnValue({ model: 'changed', provider: 'openai' });
      await runMusicHermesAnalysis('另一个需求', signal, vi.fn());
      expect(startRun.mock.calls.map(([input]) => input)).toMatchObject([
        { model: 'first', toolMode: 'disabled', conversationHistory: [] }, { model: 'changed', toolMode: 'disabled', conversationHistory: [] },
      ]);
      expect(mocks.create).toHaveBeenCalledWith('music-workbench');
      expect(parse(fs.readFileSync(path.join(root, 'config.yaml'), 'utf8'))).toMatchObject({ toolsets: [], mcp_servers: {},
        plugins: { enabled: [] }, skills: { auto_load: [] }, memory: { memory_enabled: false, user_profile_enabled: false } });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
