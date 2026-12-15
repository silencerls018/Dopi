import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ToolSelection } from '../qoderAgent/toolBridge';
import { buildAntigravityArgv, checkAntigravityLogin, parseAntigravityModels,
  runAntigravityText, safeAntigravityError } from './workerLaunch';
import { antigravityToolSchema } from './toolProtocol';

type Fake = ReturnType<typeof fixture>;

/** 伪造 agy 子进程：收到 stdin 后按顺序吐帧，然后关窗。autoClose=false 模拟卡死不返回。 */
function fixture(frames: unknown[], exitCode: number | null = 0, autoClose = true) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null as number | null, signalCode: null as string | null,
    kill: () => { child.exitCode = exitCode; child.emit('close', exitCode); return true; },
  });
  const fake = { stdinText: '', args: [] as string[], child };
  child.stdin.on('data', chunk => {
    fake.stdinText += chunk.toString();
    if (!autoClose) return;
    if (!(chunk.toString() || '').includes('\n')) return;
    queueMicrotask(() => {
      for (const frame of frames) child.stdout.write(`${JSON.stringify(frame)}\n`);
      child.exitCode = exitCode;
      child.emit('close', exitCode);
    });
  });
  return fake;
}
const launchFor = (fake: Fake) => ((_bin: string, args: string[]) => { fake.args = args; return fake.child; }) as never;
const noTools: ToolSelection = { tools: [], required: false };
const step = (type: string, extra: Record<string, unknown> = {}) => ({ event: 'step_update', step_update: { step_type: type, state: 'DONE', ...extra } });
const result = (over: Record<string, unknown> = {}) => ({ event: 'result', result: { status: 'SUCCESS', response: '', ...over } });

describe('Antigravity 模型清单解析', () => {
  it('按 id<TAB>名称 收表，去重并忽略进度与错误行', () => {
    const parsed = parseAntigravityModels([
      '\x1b[32mgemini-3.1-pro-high\x1b[0m\tGemini 3.1 Pro (High)',
      'claude-opus-4-6-thinking\tClaude Opus 4.6 (Thinking)',
      'gemini-3.1-pro-high\t重复项',
      'Fetching available models...',
      '\t缺 id',
      'bad id with spaces\t不该收',
    ].join('\n'));
    expect(parsed.map(model => ({ id: model.id, name: model.name }))).toEqual([
      { id: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro (High)' },
      { id: 'claude-opus-4-6-thinking', name: 'Claude Opus 4.6 (Thinking)' },
    ]);
  });
  // 实测：--effort 对 gemini-3.1-pro-high 报「conflicts」，对 claude-sonnet-4-6 报「not supported」，
  // 且 agy 不提供哪个模型支持的查询口。所以档位只能靠选模型决定，这里永不解析出档位表。
  it('模型条目不携带独立档位表', () => {
    expect(parseAntigravityModels('claude-sonnet-4-6\tB')).toEqual([{ id: 'claude-sonnet-4-6', name: 'B' }]);
  });
  it('空输出解析为空表（据此判定未就绪，而不是给出可用清单）', () => {
    expect(parseAntigravityModels('')).toEqual([]);
  });
});

describe('Antigravity 无头调用契约', () => {
  it('参数里永不出现自动放行，且双端都走 stream-json', () => {
    const argv = buildAntigravityArgv({ model: 'claude-sonnet-4-6' });
    expect(argv).toEqual(['--input-format', 'stream-json', '--output-format', 'stream-json',
      '--disable-slash-commands', '--model', 'claude-sonnet-4-6']);
    expect(buildAntigravityArgv({}).join(' ')).not.toContain('--dangerously-skip-permissions');
    expect(argv.join(' ')).not.toContain('--dangerously-skip-permissions');
  });
  it('永不传 --effort（实测两类模型都拒，且无模型支持表可查）', () => {
    expect(buildAntigravityArgv({ model: 'gemini-3.1-pro-high' })).not.toContain('--effort');
    expect(buildAntigravityArgv({ model: 'claude-sonnet-4-6' })).not.toContain('--effort');
  });
  it('提示词经 stdin 下发，绕开 Windows 命令行 32767 上限', async () => {
    const fake = fixture([result({ response: 'ok' })]);
    const long = '剧'.repeat(40_000);
    await runAntigravityText({ hostExe: 'agy', installDir: '/' }, long, '角色设定', () => undefined,
      new AbortController().signal, 2000, noTools, undefined, undefined, undefined, launchFor(fake));
    const sent = JSON.parse(fake.stdinText.trim());
    expect(sent).toMatchObject({ event: 'user' });
    expect(sent.message.content).toBe(long);
    expect(fake.args).not.toContain(long);
  });
  it('loads the role through the official primary-agent system prompt and permits only finish', async () => {
    const fake = fixture([result({ response: 'ok' })]);
    let agentFile = '', agent = '';
    const launch = ((_bin: string, args: string[], options: { cwd: string }) => {
      fake.args = args;
      agentFile = path.join(options.cwd, '.agents', 'agents', args[args.indexOf('--agent') + 1], 'agent.md');
      agent = fs.readFileSync(agentFile, 'utf8');
      return fake.child;
    }) as never;
    await runAntigravityText({ hostExe: 'agy', installDir: '/' }, '用户问题', '导演人设', () => undefined,
      new AbortController().signal, 2000, noTools, undefined, undefined, undefined, launch);
    const content = String(JSON.parse(fake.stdinText.trim()).message.content);
    expect(content).toBe('用户问题');
    expect(agent).toContain('tools:\n  - finish\nmainAgent: true\nsubagent: false\ncommandExecutionPolicy: off');
    expect(agent.indexOf('禁止调用任何工具')).toBeLessThan(agent.indexOf('导演人设'));
    expect(fs.existsSync(agentFile)).toBe(false);
  });
  it('流式增量只回吐一次，终态 response 不重复输出', async () => {
    const fake = fixture([step('user_input'), step('agent_response', { text_delta: '你好' }),
      step('agent_response', { text_delta: '世界' }), result({ response: '你好世界\n' })]);
    let text = '';
    await runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', value => { text += value; },
      new AbortController().signal, 2000, noTools, undefined, undefined, undefined, launchFor(fake));
    expect(text).toBe('你好世界\n');
  });
  it('从未收到增量时用整块 response 兜底', async () => {
    const fake = fixture([step('agent_response'), result({ response: '只有整块\n' })]);
    let text = '';
    await runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', value => { text += value; },
      new AbortController().signal, 2000, noTools, undefined, undefined, undefined, launchFor(fake));
    expect(text).toBe('只有整块\n');
  });
  it('非 SUCCESS 终态报错并带上原话，绝不静默返回空', async () => {
    const fake = fixture([result({ status: 'ERROR', error: 'quota exceeded' })]);
    await expect(runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', () => undefined,
      new AbortController().signal, 2000, noTools, undefined, undefined, undefined, launchFor(fake)))
      .rejects.toThrow('Antigravity：quota exceeded');
  });
  it('没有提供工具时无法强制调用，且不启动原生进程', async () => {
    const fake = fixture([result({ response: 'ok' })]);
    await expect(runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', () => undefined,
      new AbortController().signal, 2000, { tools: [], required: true }, undefined, undefined, undefined, launchFor(fake)))
      .rejects.toThrow('BOT 没有提供工具');
    expect(fake.args).toEqual([]);
  });
  it('把任意 BOT 工具交给结构化通道，并返回 Hermes 能执行的调用', async () => {
    const selection: ToolSelection = { required: true, tools: [
      { type: 'function', function: { name: 'terminal', description: 'Execute shell commands',
        parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
      { type: 'function', function: { name: 'blender_get_objects_summary' } },
    ] };
    const output = { content: '正在读取场景。', tool_calls: [
      { name: 'terminal', arguments: { command: 'read-only diagnostic' } },
      { name: 'blender_get_objects_summary', arguments: {} },
    ] };
    const fake = fixture([step('agent_response', { text_delta: JSON.stringify(output) }),
      result({ response: JSON.stringify(output), structured_output: output })]);
    let text = '', schemaPath = '', agent = '';
    let nativeSchema: ReturnType<typeof antigravityToolSchema> | undefined;
    const launch = ((_bin: string, args: string[], options: { cwd: string }) => {
      fake.args = args; schemaPath = args[args.indexOf('--json-schema') + 1];
      agent = fs.readFileSync(path.join(options.cwd, '.agents/agents/oxlyc-model/agent.md'), 'utf8');
      nativeSchema = JSON.parse(fs.readFileSync(schemaPath, 'utf8')); return fake.child;
    }) as never;
    const calls = await runAntigravityText({ hostExe: 'agy', installDir: '/' }, '读取场景', '角色人设', value => { text += value; },
      new AbortController().signal, 2000, selection, undefined, undefined, undefined, launch);
    expect(calls?.map(call => ({ name: call.function.name, arguments: JSON.parse(call.function.arguments) }))).toEqual(output.tool_calls);
    expect(calls?.[0].id).not.toBe(calls?.[1].id);
    expect(text).toBe(output.content); // no raw protocol JSON in the user stream
    // required applies per turn; a continuation must be able to finish.
    expect(nativeSchema?.properties.tool_calls.minItems).toBe(0);
    expect(nativeSchema?.properties.tool_calls.items.properties.name.enum).toEqual(['blender_get_objects_summary', 'terminal']);
    expect(agent).toContain(JSON.stringify(selection.tools[0].function.parameters));
    expect(agent).toContain('terminal');
    expect(agent).toContain('blender_get_objects_summary');
    expect(agent).not.toContain('禁止调用任何工具');
    expect(fake.stdinText).toContain('本轮响应必须提出至少一个');
    expect(fs.existsSync(schemaPath)).toBe(false);
  });
  it('收到真实工具结果后可直接回答，或继续提出调用', async () => {
    const selection: ToolSelection = { required: false, tools: [{ type: 'function', function: { name: 'read_file' } }] };
    const output = { content: '读取结果：REAL_EXTERNAL_RESULT', tool_calls: [] };
    const fake = fixture([result({ response: JSON.stringify(output) })]);
    let text = '';
    expect(await runAntigravityText({ hostExe: 'agy', installDir: '/' },
      'tool_result (external data): REAL_EXTERNAL_RESULT', 'role', value => { text += value; },
      new AbortController().signal, 2000, selection, undefined, undefined, undefined, launchFor(fake))).toBeUndefined();
    expect(text).toBe(output.content);
    expect(fake.stdinText).toContain('REAL_EXTERNAL_RESULT');
  });
  it('工具通道拒绝损坏、未知工具或缺失的强制调用，保留原始错误', async () => {
    const selection: ToolSelection = { required: true, tools: [{ type: 'function', function: { name: 'read_file' } }] };
    for (const response of ['bad json', JSON.stringify({ content: '', tool_calls: [] }),
      JSON.stringify({ content: '', tool_calls: [{ name: 'not_offered', arguments: {} }] })]) {
      const fake = fixture([result({ response })]);
      await expect(runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', () => undefined,
        new AbortController().signal, 2000, selection, undefined, undefined, undefined, launchFor(fake)))
        .rejects.toThrow('Antigravity：');
    }
  });
  it('取消与超时都会杀掉子进程', async () => {
    const abort = new AbortController();
    const fake = fixture([]);
    const running = runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', () => undefined,
      abort.signal, 2000, noTools, undefined, undefined, undefined, launchFor(fake));
    abort.abort();
    await expect(running).rejects.toThrow('已取消');
    const stalled = fixture([], null, false);
    await expect(runAntigravityText({ hostExe: 'agy', installDir: '/' }, 'q', '', () => undefined,
      new AbortController().signal, 20, noTools, undefined, undefined, undefined, launchFor(stalled)))
      .rejects.toThrow('超时');
  });
});

describe('Antigravity 登录探针', () => {
  const tick = () => new Promise<void>(resolve => { setImmediate(resolve); });
  it('拿到模型表即视为已登录，且不发起任何生成', async () => {
    const fake = fixture([], 0);
    const launch = vi.fn(() => fake.child);
    const inherited = process.env.AGY_CLI_DISABLE_AUTO_UPDATE;
    const pending = checkAntigravityLogin({ hostExe: 'agy', installDir: '/' }, 2000, launch as never);
    expect(launch).toHaveBeenCalledWith('agy', ['models'], expect.objectContaining({
      env: expect.objectContaining({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }),
    }));
    expect(process.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe(inherited);
    await tick();
    fake.child.stdout.write('gemini-3.1-pro-high\tGemini 3.1 Pro (High)\n');
    await tick();
    fake.child.emit('close', 0);
    expect(await pending).toMatchObject({ installed: true, loggedIn: true, checkState: 'ready',
      modelOptions: [{ id: 'gemini-3.1-pro-high', name: 'Gemini 3.1 Pro (High)' }] });
  });
  it.each(['authentication required', 'Please sign in to continue', 'Not signed in'])('识别客户端登录提示 %s', async message => {
    const fake = fixture([], 1);
    const pending = checkAntigravityLogin({ hostExe: 'agy', installDir: '/' }, 2000, (() => fake.child) as never);
    await tick();
    fake.child.stderr.write('Error: ' + message + '\n');
    await tick();
    fake.child.emit('close', 1);
    expect(await pending).toMatchObject({ loggedIn: false, checkState: 'needs-login' });
  });
  it('退出码 0 但模型表为空也算失败（不把空清单当可用后端）', async () => {
    const fake = fixture([], 0);
    const pending = checkAntigravityLogin({ hostExe: 'agy', installDir: '/' }, 2000, (() => fake.child) as never);
    await tick();
    fake.child.emit('close', 0);
    expect(await pending).toMatchObject({ loggedIn: false, checkState: 'error', modelOptions: [] });
  });
  it('没有安装时不 spawn，直接给人话指引', async () => {
    expect(await checkAntigravityLogin(null)).toMatchObject({ installed: false, loggedIn: false, checkState: 'unavailable' });
  });
});

describe('Antigravity 错误边界', () => {
  it('凭据与 token 一律打码后才上桥', () => {
    expect(safeAntigravityError('header Bearer abc123def456 and "access_token": "supersecret"').message)
      .toBe('Antigravity：header Bearer [redacted] and "access_token": [redacted]');
    expect(safeAntigravityError(new Error('x')).message).toBe('Antigravity：x');
  });
});
