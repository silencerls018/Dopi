import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { prepareAntigravityMcpWorkspace } from './mcpWorkspace';
import { runAntigravityMcp } from './mcpWorker';

const tools = [{ type: 'function' as const, function: { name: 'read_file' } }];
const input = { prompt: 'request', systemPromptAppend: 'role', model: 'selected-model', proposalTools: tools,
  mcpConfig: { hermesResourcePrefix: 'hermes-context://this-session/',
    mcpServers: { hermes: { url: 'http://127.0.0.1:12345/mcp', headers: { Authorization: 'Bearer local-test' } } } } };
const done = { event: 'result', result: { status: 'SUCCESS', structured_output: { content: 'final answer' } } };
const mcp = (server = 'hermes', tool = 'read_file', state = 'DONE') => ({ event: 'step_update',
  step_update: { step_type: 'tool', state, tool_name: 'call_mcp_tool',
    tool_info: { name: 'call_mcp_tool', parameters: { ServerName: server, ToolName: tool, Arguments: {} } } } });

describe('Antigravity MCP worker isolation and stream contract', () => {
  it('accepts the CLI empty MCP file as no configured servers', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-home-test-'));
    fs.mkdirSync(path.join(home, '.gemini/config'), { recursive: true });
    fs.writeFileSync(path.join(home, '.gemini/config/mcp_config.json'), '');
    const workspace = prepareAntigravityMcpWorkspace(input, home);
    workspace.cleanup();
    fs.rmSync(home, { recursive: true, force: true });
  });
  it('scopes grants to a disposable native project and leaves global configuration untouched', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-home-test-'));
    const config = path.join(home, '.gemini/config');
    fs.mkdirSync(config, { recursive: true });
    const global = JSON.stringify({ mcpServers: { external: { serverUrl: 'https://example.test', headers: { secret: 'retain' } } } });
    fs.writeFileSync(path.join(config, 'mcp_config.json'), global);
    const workspace = prepareAntigravityMcpWorkspace(input, home);
    try {
      const project = JSON.parse(fs.readFileSync(path.join(config, 'projects', workspace.projectId + '.json'), 'utf8'));
      expect(project.permissionGrants.permissionGrants.allow).toEqual(['mcp(hermes/read_file)']);
      expect(project.permissionGrants.permissionGrants.deny).toContain('command(*)');
      expect(project.permissionGrants.permissionGrants.deny).toContain('mcp(external/*)');
      const mcpConfig = fs.readFileSync(path.join(workspace.cwd, '.agents/mcp_config.json'), 'utf8');
      expect(JSON.parse(mcpConfig).mcpServers.hermes.serverUrl).toBe(input.mcpConfig.mcpServers.hermes.url);
      expect(mcpConfig).not.toContain('retain');
      expect(JSON.parse(mcpConfig).mcpServers.external).toEqual({ disabled: true });
      expect(fs.readFileSync(path.join(config, 'mcp_config.json'), 'utf8')).toBe(global);
    } finally {
      workspace.cleanup();
      expect(fs.existsSync(workspace.cwd)).toBe(false);
      expect(fs.existsSync(path.join(config, 'projects', workspace.projectId + '.json'))).toBe(false);
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  async function run(frames: unknown[]) {
    const stdout = new PassThrough(), stderr = new PassThrough(), stdin = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdout, stderr, stdin, exitCode: null as number | null, signalCode: null,
      kill: vi.fn(() => { child.exitCode = 0; child.emit('close', 0); return true; }) });
    stdin.on('data', () => queueMicrotask(() => frames.forEach(frame => stdout.write(JSON.stringify(frame) + '\n'))));
    const emit = vi.fn(), cleanup = vi.fn(), launch = vi.fn(() => child);
    const running = runAntigravityMcp({ hostExe: 'agy', installDir: '/' }, input, emit, launch as never,
      () => ({ cwd: '/isolated', projectId: 'isolated-project', schemaFile: '/isolated/schema.json', cleanup }));
    return { running, emit, cleanup, child, launch };
  }

  it('accepts only scoped MCP steps, buffers progress, and exposes the validated final answer once', async () => {
    const f = await run([{ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'internal metadata' } },
      mcp('hermes', 'read_file', 'ACTIVE'), mcp(), done, done]);
    await f.running;
    expect(f.emit.mock.calls.filter(([frame]) => frame.type === 'text')).toEqual([[{ type: 'text', text: 'final answer' }]]);
    expect(f.child.kill).toHaveBeenCalledTimes(1);
    expect(f.cleanup).toHaveBeenCalledOnce();
    const args = f.launch.mock.calls[0][1] as string[];
    expect(args).toContain('--project');
    expect(args).not.toContain('--dangerously-skip-permissions');
  });

  it.each([mcp('other'), mcp('hermes', 'unoffered'),
    { event: 'step_update', step_update: { step_type: 'tool', tool_name: 'run_command' } }])
    ('rejects foreign/native calls without converting them into Hermes proposals', async frame => {
      const f = await run([frame, done]);
      await expect(f.running).rejects.toMatchObject({ code: 'native_tool_attempt', status: 422 });
      expect(f.emit.mock.calls.some(([frame]) => frame.type === 'text' || frame.type === 'tool_proposal')).toBe(false);
    });

  it('never accepts a success envelope with denied actions', async () => {
    const f = await run([{ ...done, result: { ...done.result, denied_actions: [{ action: 'mcp' }] } }]);
    await expect(f.running).rejects.toMatchObject({ code: 'permission_denied', status: 422 });
    expect(f.emit).not.toHaveBeenCalled();
  });

  const resource = (name: string, server = 'hermes', uri = 'hermes-context://this-session/0') => ({
    event: 'step_update', step_update: { step_type: 'tool', tool_name: name,
      tool_info: { parameters: { ServerName: server, Uri: uri } } } });
  it('permits official discovery and reads only for this Hermes resource store', async () => {
    const f = await run([resource('list_resources'), resource('read_resource'), done]);
    await f.running;
    expect(f.emit.mock.calls.filter(([frame]) => frame.type === 'text')).toHaveLength(1);
  });
  it.each([resource('list_resources', 'foreign'), resource('read_resource', 'hermes', 'file:///C:/private.txt'),
    resource('read_resource', 'hermes', 'hermes-context://other-session/0')])
    ('rejects resources outside the exact session without broadening native permissions', async frame => {
      const f = await run([frame, done]);
      await expect(f.running).rejects.toMatchObject({ code: 'native_tool_attempt', status: 422 });
    });

  it('classifies the native structured error without leaking credentials', async () => {
    const f = await run([{ event: 'result', result: { status: 'ERROR',
      error: { message: 'quota exceeded token=private-token' } } }]);
    await expect(f.running).rejects.toMatchObject({ code: 'rate_limit', status: 429,
      message: expect.not.stringContaining('private-token') });
    expect(f.emit).not.toHaveBeenCalled();
  });
});
