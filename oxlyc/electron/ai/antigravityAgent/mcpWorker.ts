import { spawn } from 'node:child_process';
import type { QoderAgentEntry, QoderAgentLaunchInput, QoderAgentFrame } from '../qoderAgent/workerLaunch';
import { toolAlias } from '../qoderAgent/toolBridge';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { buildAntigravityArgv, type AntigravityLaunch } from './workerLaunch';
import { AntigravityResponseError, safeAntigravityError, type AntigravityStreamFrame } from './responseProtocol';
import { prepareAntigravityMcpWorkspace } from './mcpWorkspace';

/** Native MCP requests stay pending while the shared session manager returns
 * the corresponding tool_calls to Hermes and subsequently delivers its results.
 * Stream text is progress only; only the validated final answer is displayed. */
export async function runAntigravityMcp(entry: QoderAgentEntry, input: QoderAgentLaunchInput,
  emit: (frame: QoderAgentFrame) => void, launch: AntigravityLaunch = spawn,
  prepare = prepareAntigravityMcpWorkspace): Promise<void> {
  if (input.signal?.aborted) throw new Error('已取消');
  const workspace = prepare(input);
  let child: ReturnType<AntigravityLaunch> | undefined;
  try {
    const args = [...buildAntigravityArgv({ model: input.model, schemaFile: workspace.schemaFile, agent: 'oxlyc-model' }),
      '--project', workspace.projectId];
    child = launch(entry.hostExe, args, { cwd: workspace.cwd, env: buildNativeAccountEnv('antigravity'),
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const process = child;
    const exited = new Promise<void>(resolve => process.once('close', () => resolve()));
    const allowed = new Set((input.proposalTools || []).map(tool => toolAlias(tool.function.name)));
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false, buffer = '', stderr = '';
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true; input.signal?.removeEventListener('abort', abort);
          process.stdin?.end();
          if (process.exitCode === null && process.signalCode === null) process.kill();
          if (error) reject(error); else resolve();
        };
        const abort = () => finish(new Error('已取消'));
        input.signal?.addEventListener('abort', abort, { once: true });
        const consume = (line: string) => {
          if (settled || !line.trim()) return;
          try {
            const frame = JSON.parse(line) as AntigravityStreamFrame;
            const step = frame.step_update;
            if (frame.event === 'step_update' && step) {
              if (step.step_type === 'tool' && step.tool_name !== 'finish') {
                const p = step.tool_info?.parameters as { ServerName?: string; ToolName?: string; Uri?: string } | undefined;
                const prefix = input.mcpConfig?.hermesResourcePrefix;
                const scopedResource = p?.ServerName === 'hermes' && (step.tool_name === 'list_resources'
                  || (step.tool_name === 'read_resource' && typeof prefix === 'string' && p.Uri?.startsWith(prefix)));
                const scopedTool = step.tool_name === 'call_mcp_tool' && p?.ServerName === 'hermes' && allowed.has(p.ToolName || '');
                if (!scopedResource && !scopedTool) {
                  throw new AntigravityResponseError('CLI 请求了本轮 Hermes MCP 之外的工具，已停止会话。', 'native_tool_attempt', 422);
                }
                if (step.tool_info?.error) throw safeAntigravityError(step.tool_info.error.message);
                emit({ type: 'progress', activity: 'tool' });
              } else if (typeof step.text_delta === 'string' && step.text_delta.length) emit({ type: 'progress', activity: 'reasoning' });
            }
            if (frame.event !== 'result' || !frame.result) return;
            const result = frame.result;
            if (result.denied_actions?.length) throw new AntigravityResponseError('原生操作未获授权；本轮未完成。', 'permission_denied', 422);
            if (result.status !== 'SUCCESS') throw safeAntigravityError(result.error);
            const output = result.structured_output as { content?: unknown } | undefined;
            if (!output || typeof output.content !== 'string' || !output.content.trim()) {
              throw new AntigravityResponseError('CLI 未返回有效的最终回答。', 'empty_output', 422);
            }
            emit({ type: 'text', text: output.content });
            finish();
          } catch (error) { finish(safeAntigravityError(error)); }
        };
        process.stdout?.setEncoding('utf8'); process.stderr?.setEncoding('utf8');
        process.stdout?.on('data', (chunk: string) => {
          buffer += chunk;
          let index: number;
          while ((index = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, index); buffer = buffer.slice(index + 1); consume(line);
          }
          if (buffer.length > 8 * 1024 * 1024) finish(new Error('Antigravity 返回的数据帧过大'));
        });
        process.stderr?.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
        process.stdin?.on('error', error => finish(safeAntigravityError(error)));
        process.on('error', error => finish(safeAntigravityError(error)));
        process.on('close', code => {
          if (buffer.trim()) consume(buffer);
          finish(safeAntigravityError(stderr || `CLI 未返回完整结果（退出码 ${String(code)}）`));
        });
        if (input.signal?.aborted) abort();
        else process.stdin?.write(JSON.stringify({ event: 'user', message: { content: input.prompt } }) + '\n');
      });
    } finally {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([exited, new Promise<void>(resolve => { timer = setTimeout(resolve, 1000); })]);
      clearTimeout(timer);
    }
  } finally { workspace.cleanup(); }
}
