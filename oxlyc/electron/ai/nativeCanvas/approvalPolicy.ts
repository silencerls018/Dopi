import type { NativeCanvasApprovalRequest, NativeCanvasEvent } from '../../shared/nativeCanvas';

/** Canvas IPC policy only. Shared native runtimes keep their caller-provided approval callback. */
export function createCanvasTaskApproval(
  signal: AbortSignal,
  notify: (event: NativeCanvasEvent) => void,
): (approval: NativeCanvasApprovalRequest) => Promise<boolean> {
  const reported = new Set<string>();
  return async approval => {
    if (signal.aborted) return false;
    const key = `${approval.kind}:${approval.id}`;
    if (!reported.has(key)) {
      reported.add(key);
      // Native IDs, commands and executable payloads stay inside the main process.
      notify({ type: 'runtime-status', label: approval.kind === 'file'
        ? '正在执行本轮已授权的文件操作' : '正在执行本轮已授权的智能体操作' });
    }
    // A stop triggered while publishing the notice, or in this dispatch microtask, takes precedence.
    await Promise.resolve();
    return !signal.aborted;
  };
}
