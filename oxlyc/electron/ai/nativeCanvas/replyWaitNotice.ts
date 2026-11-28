import { inactivityTimer } from '../inactivityTimer';

/** A quiet native turn may still be queued, generating, or reconnecting. */
export function replyWaitNotice(agent: string, status: (label: string) => void, delayMs = 120_000) {
  let waiting = false, cleared = false;
  const arm = () => inactivityTimer(delayMs, () => {
    waiting = true;
    status(`仍在等待 ${agent} 回复，你可以随时停止本轮`);
  });
  let timer = arm();
  return {
    progress() {
      if (cleared) return;
      if (waiting) {
        waiting = false;
        timer = arm();
        status(`${agent} 正在继续处理`);
      } else timer.progress();
    },
    clear() { cleared = true; timer.clear(); },
  };
}
