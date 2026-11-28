import { setTimeout as delay } from 'node:timers/promises';
import { probeRuntime } from './runtimeProcess';
import { matchesLaunch, type LaunchSpec } from './runtimeLauncher';
import { inspectRuntimeProcess, terminateRuntimeProcess } from './runtimeStopWindows';
import type { RuntimeStopResult } from './runtimeContract';

export async function stopRuntime(spec: LaunchSpec, confirmed: boolean, beforeStop?: () => Promise<void>): Promise<RuntimeStopResult> {
  const base = `http://127.0.0.1:${spec.port}`;
  const check = async () => {
    const stats = await probeRuntime(base);
    if (!stats || !matchesLaunch(spec, stats.argv)) throw new Error('服务已停止或归属发生变化，请重新检测；未停止其他服务');
    const response = await fetch(base + '/queue', { signal: AbortSignal.timeout(5000), redirect: 'error' });
    const queue = await response.json() as { queue_running?: unknown[]; queue_pending?: unknown[] };
    if (!response.ok || !Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending)) throw new Error('无法确认任务状态，暂未停止服务');
    return { running: queue.queue_running.length, queued: queue.queue_pending.length,
      promptIds: [...queue.queue_running, ...queue.queue_pending].flatMap(item => Array.isArray(item) && typeof item[1] === 'string' ? [item[1]] : []) };
  };
  let queue = await check();
  if (!confirmed && (queue.running || queue.queued)) return { stopped: false, running: queue.running, queued: queue.queued };
  await beforeStop?.();
  const identity = await inspectRuntimeProcess(spec);
  queue = await check();
  if (!confirmed && (queue.running || queue.queued)) return { stopped: false, running: queue.running, queued: queue.queued };
  await terminateRuntimeProcess(identity);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (!await probeRuntime(base)) return { stopped: true, promptIds: queue.promptIds };
    await delay(250);
  }
  throw new Error('停止请求已发出，但端口仍在响应，请重新检测');
}
