import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { NativeMediaProvider, NativeMediaKind } from './contract';
import { buildQoderAgentEnv } from '../qoderAgent/workerLaunch';
import { buildWorkBuddyEnv } from '../workbuddyAgent/workerLaunch';
import { readProxyPrefs } from '../../proxySettings';
import { mediaEntry } from './inventory';
import { readQoderAgentSettings } from '../qoderAgent/service';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import type { NativeParameterValues } from './parameters';

export type MediaLaunchInput = { provider: Exclude<NativeMediaProvider, 'doubao'>; kind: NativeMediaKind; workDir: string; model: string; references: string[]; parameters?: NativeParameterValues };
export function mediaTools(input: Pick<MediaLaunchInput, 'provider' | 'kind' | 'references'>): string[] {
  if (input.provider === 'workbuddy') return input.kind === 'video' ? ['ToolSearch', 'DeferExecuteTool', 'VideoGen', 'TaskOutput'] : ['ToolSearch', 'DeferExecuteTool', 'ImageGen'];
  return input.kind === 'video' ? ['VideoGen', 'VideoGenRetrieve'] : ['ImageGen'];
}
export function buildNativeMediaArgs(input: MediaLaunchInput): string[] {
  const allowed = mediaTools(input);
  if (input.provider === 'antigravity') return ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands'];
  const common = ['--acp', '--tools', allowed.join(','), '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];
  if (input.provider === 'qoder') return [...common, '--allowed-tools', allowed.join(','), '--disable-builtin-skills',
    '--settings', '{"disableAllHooks":true}', '--system-prompt', 'You generate media using only the provided native media tools. Never execute commands, publish, install tools or generate substitutes with code.'];
  const settings: Record<string, unknown> = { disableAllHooks: true, enabledPlugins: {} };
  if (input.model !== 'default') settings[input.kind === 'image' ? (input.references.length ? 'imageToImageModel' : 'textToImageModel')
    : input.references.length ? 'imageToVideoModel' : 'textToVideoModel'] = input.model;
  return [...common, '--verbose', '--allowedTools', allowed.join(','), '--no-session-persistence', '--setting-sources', 'none', '--settings', JSON.stringify(settings)];
}
export async function launchNativeMedia(input: MediaLaunchInput & { signal?: AbortSignal }) {
  const entry = await mediaEntry(input.provider);
  if (input.signal?.aborted) throw new Error('已取消');
  if (!entry) throw new Error('没有找到已配置的原生客户端，请刷新账号检测。');
  let env = { ...process.env };
  const args = buildNativeMediaArgs(input);
  if (entry.runtimeScript) args.unshift(entry.runtimeScript);
  if (input.provider === 'qoder') {
    args.push('--model', readQoderAgentSettings().model);
    const auth = path.join(input.workDir, 'native-auth-type.json');
    fs.writeFileSync(auth, JSON.stringify({ type: 'qodercli' }), { mode: 0o600 });
    env = buildQoderAgentEnv(entry, auth);
  } else if (input.provider === 'workbuddy') {
    const configDir = path.join(input.workDir, 'config'); fs.mkdirSync(configDir, { recursive: true });
    let proxy;
    try { proxy = readProxyPrefs(); } catch { /* Test host can omit proxy preferences. */ }
    env = buildWorkBuddyEnv(configDir, process.env, proxy);
    // Documented per-process feature switches expose the native media tools.
    // Server-side entitlement and the native credit approval still apply.
    env.CODEBUDDY_IMAGE_GEN_ENABLED = input.kind === 'image' ? 'true' : 'false';
    env.CODEBUDDY_IMAGE_EDIT_ENABLED = input.kind === 'image' && input.references.length ? 'true' : 'false';
    env.CODEBUDDY_VIDEO_GEN_ENABLED = input.kind === 'video' ? 'true' : 'false';
  }
  // A login route must never silently consume a separately configured API key.
  for (const name of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY']) delete env[name];
  return spawn(entry.hostExe, args, { env: buildNativeAccountEnv(input.provider, env), cwd: input.workDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}
