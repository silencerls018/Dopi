/** A deadline for silence, not total task duration. Progress only updates a
 * timestamp; streaming tokens do not allocate a new timer on every chunk. */
export function inactivityTimer(timeoutMs: number, onTimeout: () => void) {
  let lastProgress = performance.now();
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const check = () => {
    if (stopped) return;
    const remaining = timeoutMs - (performance.now() - lastProgress);
    if (remaining > 0) timer = setTimeout(check, remaining);
    else { stopped = true; onTimeout(); }
  };
  if (timeoutMs > 0) timer = setTimeout(check, timeoutMs);
  return {
    progress: () => { if (!stopped) lastProgress = performance.now(); },
    clear: () => { stopped = true; clearTimeout(timer); },
  };
}
