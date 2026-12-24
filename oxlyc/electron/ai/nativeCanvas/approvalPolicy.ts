import type { NativeCanvasApprovalRequest, NativeCanvasEvent } from '../../shared/nativeCanvas';

/** Canvas writes have separate, scoped host authorizations. A client asking to
 * execute a local command or touch a file has no grant from a canvas message. */
export function createCanvasTaskApproval(
  signal: AbortSignal,
  notify: (event: NativeCanvasEvent) => void,
): (approval: NativeCanvasApprovalRequest) => Promise<boolean> {
  let reported = false;
  return async approval => {
    if (signal.aborted) return false;
    if (!reported) {
      reported = true;
      // Native IDs, commands and executable payloads stay inside the main process.
      notify({ type: 'runtime-status', label: approval.kind === 'file'
        ? '已阻止直接访问本机文件，请使用画布工具' : '已阻止本机命令，请使用画布工具' });
    }
    return false;
  };
}
