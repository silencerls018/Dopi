import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stringify } from 'yaml';
import { runHermesAgentTurn, type HermesAgentTurnEvent } from '../ai/hermes/agentRuntime';
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager';
import { hermesProfileHome, ensureProfileDirs } from '../ai/hermes/hermesHome';
import { ensureRoleProfileApiKey, syncApiRuntimeToProfile } from '../ai/hermes/roleProfileSync';
import { resolveGeneralApiRuntime } from '../roles/roleProfileStore';
import { MUSIC_ANALYSIS_INSTRUCTIONS } from './musicNativeExecution';

/** Dedicated task context through the existing Hermes Runs client and shared gateway. */
export async function runMusicHermesAnalysis(prompt: string, signal: AbortSignal, emit: (event: HermesAgentTurnEvent) => void) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 256_000) throw new Error('音乐分析请求无效');
  signal.throwIfAborted();
  const runtime = resolveGeneralApiRuntime();
  if (!runtime) throw new Error('请先在 Hermes 主设置中配置模型');
  const profile = 'music-workbench';
  const home = hermesProfileHome(profile);
  ensureProfileDirs(home);
  const config = stringify({ toolsets: [], platform_toolsets: { api_server: [], cli: [] }, platforms: { api_server: { enabled: false } },
    plugins: { enabled: [] }, mcp_servers: {}, skills: { auto_load: [] }, memory: { memory_enabled: false, user_profile_enabled: false } });
  const file = path.join(home, 'config.yaml');
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, config, { mode: 0o600 }); fs.renameSync(temporary, file);
  fs.writeFileSync(path.join(home, 'SOUL.md'), MUSIC_ANALYSIS_INSTRUCTIONS, { mode: 0o600 });
  ensureRoleProfileApiKey(profile);
  syncApiRuntimeToProfile(runtime, home);
  const client = await hermesRuntimeManager.createClientForProfile(profile);
  signal.throwIfAborted();
  const id = randomUUID();
  const result = await runHermesAgentTurn(client, { prompt, instructions: MUSIC_ANALYSIS_INSTRUCTIONS,
    sessionId: id, sessionKey: `oxlyc:music:${id}`, toolMode: 'disabled', ...runtime,
    workingDirectory: home, conversationHistory: [] }, { emit, abortSignal: signal });
  return { ...result, model: runtime.model };
}
