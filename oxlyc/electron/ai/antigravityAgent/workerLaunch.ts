import { uiText } from '../../i18n/uiText'
// CLI discovery/probing and legacy structured-output driver.
// The production Hermes route uses mcpSessions.ts + mcpWorker.ts.
// Antigravity CLI headless adapter (verified with agy 1.4.2 on 2026-10-20).
// --agent selects a workspace-local primary agent whose only native tool is
// finish. Its Markdown body supplies the role/tool contract as a system prompt.
// --json-schema returns proposals; Hermes alone executes the offered BOT tools.
// No global MCP, permission or credential settings are changed.
// https://www.antigravity.google/docs/subagents
// https://www.antigravity.google/docs/cli/headless/
// History uses stdin to avoid the Windows CreateProcess command-line limit.
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import type { ChatToolCall, ToolSelection } from '../qoderAgent/toolBridge';
import { antigravityToolPrompt, antigravityToolSchema } from './toolProtocol';
import { NativeJsonWorker } from '../nativeJsonWorker';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import type { NativeDecisionWorker } from '../nativeDecisionSessions';
import { antigravityNeedsLogin, antigravityResponseDecoder, safeAntigravityError, type AntigravityStreamFrame } from './responseProtocol';
export { safeAntigravityError } from './responseProtocol';

const DEFAULT_TIMEOUT_MS = 300_000;
const MODEL_AGENT = 'oxlyc-model';
/** The custom primary agent has no filesystem, terminal, MCP or subagent tools. */
const TEXT_ONLY_GUARD = '【系统约束】你是纯文本补全服务。禁止调用任何工具：不得读写或创建文件、不得执行命令、'
  + '不得访问网络或浏览器、不得生成图片。只输出回答正文本身，不要描述你打算做什么。';

export type AntigravityModelOption = { id: string; name: string; description?: string };
export type AntigravityLoginState = {
  installed: boolean; loggedIn: boolean; checkState: 'ready' | 'needs-login' | 'unavailable' | 'error';
  message: string; modelOptions: AntigravityModelOption[];
};
type Child = ChildProcessByStdio<Writable, Readable, Readable>;
type ProbeChild = ChildProcessByStdio<null, Readable, Readable>;
/** 注入以便单测；真机为 spawn。与 codexAgent/rpcClient 的 RpcLaunch 同一手法。 */
export type AntigravityLaunch = typeof spawn;

/** 去掉颜色与控制序列后按 `id<TAB>name` 收；表头与空行自动忽略。 */
export function parseAntigravityModels(output: string): AntigravityModelOption[] {
  const seen = new Set<string>();
  return stripVTControlCharacters(output).split(/\r?\n/).flatMap((line) => {
    const tab = line.indexOf('\t');
    if (tab < 1) return [];
    const id = line.slice(0, tab).trim();
    const name = line.slice(tab + 1).trim();
    if (!/^[\w][\w.:-]{0,99}$/.test(id) || seen.has(id)) return [];
    seen.add(id);
    return [{ id, name: name || id }];
  });
}

export function candidateAntigravityBins(platform: NodeJS.Platform = process.platform, home: string = os.homedir()): string[] {
  const override = String(process.env.AGY_BIN || '').trim();
  if (platform === 'win32') {
    const localAppData = String(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'));
    return [override, path.join(localAppData, 'agy', 'bin', 'agy.exe')].filter(Boolean);
  }
  return [override, path.join(home, '.local', 'bin', 'agy'), '/usr/local/bin/agy', '/opt/homebrew/bin/agy'].filter(Boolean);
}

export function resolveAntigravityBin(platform: NodeJS.Platform = process.platform, home: string = os.homedir()): string {
  for (const candidate of candidateAntigravityBins(platform, home)) {
    if (candidate.includes(path.sep) && existsSync(candidate)) return candidate;
  }
  return platform === 'win32' ? 'agy.exe' : 'agy';
}

/** 与 Codex 同形：裸名要能在 PATH 里落到绝对路径，否则视为未安装（不静默回退）。 */
export function resolveAntigravityAgentEntry(): QoderAgentEntry | null {
  let bin = resolveAntigravityBin();
  if (!path.isAbsolute(bin)) {
    const found = (process.env.PATH || '').split(path.delimiter)
      .map((dir) => path.join(dir, bin)).filter((file) => existsSync(file)).at(0);
    if (!found) return null;
    bin = found;
  }
  return existsSync(bin) ? { hostExe: bin, installDir: path.dirname(bin) } : null;
}

/**
 * 永不传 --effort。实测两类模型都拒：档位内联的（gemini-3.1-pro-high）报「conflicts with --effort」，
 * Claude 类报「--effort is not supported for model」，而 agy 不提供哪个模型支持的查询口子。
 * 它的模型清单本身就把档位做成独立条目（Gemini 3.8 Flash High/Medium/Low），所以选模型即选档位。
 */
export function buildAntigravityArgv(input: { model?: string; schemaFile?: string; agent?: string }): string[] {
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands'];
  if (input.model?.trim()) args.push('--model', input.model.trim());
  if (input.schemaFile) args.push('--json-schema', input.schemaFile);
  if (input.agent) args.push('--agent', input.agent);
  return args;
}

/** Keep metadata probes read-only even when the official CLI checks for updates at startup. */
export function antigravityProbeEnv(): NodeJS.ProcessEnv {
  return { ...buildNativeAccountEnv('antigravity'), AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
}

/**
 * 登录探针兼模型清单：`agy models` 需要鉴权但不产生对话，未登录时非零退出。
 * 与 Qoder 的 --list-models 同一思路，不需要生成对话。
 */
export function checkAntigravityLogin(entry: QoderAgentEntry | null = resolveAntigravityAgentEntry(),
  timeoutMs = 60_000, launch: AntigravityLaunch = spawn): Promise<AntigravityLoginState> {
  if (!entry) {
    return Promise.resolve({ installed: false, loggedIn: false, checkState: 'unavailable',
      message: uiText('antigravityCliAgyWasNotFoundInstallIt'), modelOptions: [] });
  }
  return new Promise((resolve) => {
    let child: ProbeChild;
    try {
      child = launch(entry.hostExe, ['models'], { env: antigravityProbeEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ProbeChild;
    } catch (error) {
      resolve({ installed: true, loggedIn: false, checkState: 'error', message: safeAntigravityError(error).message, modelOptions: [] });
      return;
    }
    let settled = false, out = '', errors = '';
    const finish = (state: AntigravityLoginState) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) child.kill();
      resolve(state);
    };
    const timer = setTimeout(() => finish({ installed: true, loggedIn: false, checkState: 'error',
      message: uiText('antigravitySignInCheckTimedOutCheckYour'), modelOptions: [] }), timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { out = (out + chunk).slice(-256_000); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { errors = (errors + chunk).slice(-4000); });
    child.on('error', (error) => finish({ installed: true, loggedIn: false, checkState: 'error',
      message: safeAntigravityError(error).message, modelOptions: [] }));
    child.on('close', (code) => {
      const modelOptions = parseAntigravityModels(out);
      if (antigravityNeedsLogin(out + errors)) {
        finish({ installed: true, loggedIn: false, checkState: 'needs-login',
          message: uiText('antigravityIsNotSignedInRunAgyIn'), modelOptions: [] });
        return;
      }
      finish(code === 0 && modelOptions.length
        ? { installed: true, loggedIn: true, checkState: 'ready', message: '', modelOptions }
        : { installed: true, loggedIn: false, checkState: 'error',
          message: uiText('couldNotReadAntigravityModelsExitCodeCheck', { value1: String(code) }), modelOptions: [] });
    });
  });
}

/** One-shot callers share the persistent decoder, isolation and cleanup. */
export async function runAntigravityText(entry: QoderAgentEntry, prompt: string, systemPromptAppend: string,
  onText: (text: string) => void, signal: AbortSignal, timeoutMs: number, selection: ToolSelection,
  model?: string, _messages?: Array<{ role: string; content: unknown }>, _reasoningEffort?: string,
  launch: AntigravityLaunch = spawn): Promise<ChatToolCall[] | undefined> {
  if (signal.aborted) throw new Error('已取消');
  const worker = createAntigravityDecisionWorker(entry, systemPromptAppend, selection, model, _reasoningEffort, launch);
  try {
    const result = await worker.run(prompt, selection, onText, signal, timeoutMs ?? DEFAULT_TIMEOUT_MS);
    return result.calls.length ? result.calls : undefined;
  } finally { await worker.close(); }
}

/** agy supports one result per stdin message. The role/tool contract is in the
 * primary agent's system prompt; stdin carries real Hermes continuation data. */
export function createAntigravityDecisionWorker(entry: QoderAgentEntry, system: string, selection: ToolSelection,
  model?: string, _effort?: string, launch: AntigravityLaunch = spawn): NativeDecisionWorker {
  if (selection.required && !selection.tools.length) throw new Error('本次要求调用工具，但 BOT 没有提供工具');
  const structured = selection.tools.length > 0;
  const ordered = { required: false, tools: [...selection.tools].sort((a, b) => a.function.name.localeCompare(b.function.name)) };
  const instructions = [structured ? antigravityToolPrompt(ordered) : TEXT_ONLY_GUARD, system.trim()].filter(Boolean).join('\n\n');
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-agy-'));
  const schemaFile = structured ? path.join(cwd, 'tool-response-schema.json') : undefined;
  const cleanup = () => {
    if (path.dirname(path.resolve(cwd)) !== path.resolve(os.tmpdir()) || !path.basename(cwd).startsWith('oxlyc-agy-')) return;
    try { rmSync(cwd, { recursive: true, force: true }); } catch { /* A closing native process may still hold a file. */ }
  };
  let child: Child;
  try {
    if (schemaFile) writeFileSync(schemaFile, JSON.stringify(antigravityToolSchema(ordered)), { mode: 0o600 });
    const agentDir = path.join(cwd, '.agents', 'agents', MODEL_AGENT);
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(path.join(agentDir, 'agent.md'), [
      '---', 'name: ' + MODEL_AGENT, 'description: Hermes model decision service.',
      'tools:', '  - finish', 'mainAgent: true', 'subagent: false', 'commandExecutionPolicy: off', '---',
      instructions,
    ].join('\n'), { mode: 0o600 });
    child = launch(entry.hostExe, buildAntigravityArgv({ model, schemaFile, agent: MODEL_AGENT }),
      { cwd, env: buildNativeAccountEnv('antigravity'), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as Child;
  } catch (error) { cleanup(); throw safeAntigravityError(error); }
  return new NativeJsonWorker({ label: 'Antigravity', child, cleanup, failure: safeAntigravityError,
    isProgress: raw => {
      const frame = raw as AntigravityStreamFrame, step = frame.step_update;
      return frame.event === 'step_update' && typeof step?.text_delta === 'string' && step.text_delta.length > 0
        && ['agent_response', 'agent_thought', 'thinking', 'reasoning'].includes(step.step_type || '');
    },
    encode: (prompt, current) => {
      const requirement = current.required ? '本轮响应必须提出至少一个所提供的 BOT 工具调用。'
        : '本轮按当前任务需要提出工具调用，完成时可以返回最终回答及空 tool_calls。';
      const content = (structured ? requirement + '\n\n' : '') + prompt;
      return { event: 'user', message: { content } };
    },
    decode: antigravityResponseDecoder });
}
