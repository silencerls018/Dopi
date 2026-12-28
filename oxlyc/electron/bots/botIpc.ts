import { ensureBuiltinBotProfiles, prepareFreshBotSkills } from './botProfileStore';
import { registerDesktopBotIpc } from './desktopBotIpc';

/** The official Hermes desktop owns BOT management, sessions and scheduling. */
export function registerBotIpc(): void {
  registerDesktopBotIpc();
}

/** The library can open without a BOT profile. A BOT request must join the
 * installer, or retry a failed warmup before it reads any profile files. */
export function createBotProfileStartup(signal: AbortSignal) {
  let pending: Promise<void> | undefined;
  let ready = false;
  return {
    get pending() { return pending; },
    ensureReady(): Promise<void> {
      if (signal.aborted) return Promise.reject(signal.reason);
      if (ready) return Promise.resolve();
      pending ??= prepareFreshBotSkills(signal).then(() => {
        signal.throwIfAborted();
        ensureBuiltinBotProfiles();
        ready = true;
      }).finally(() => { pending = undefined; });
      return pending;
    },
  };
}
