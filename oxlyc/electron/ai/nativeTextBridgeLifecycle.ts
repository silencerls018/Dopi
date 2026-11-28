import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility';
import { startQoderAgentBackendAtBoot, suspendQoderAgentBackend } from './qoderAgent/service';
import { startWorkBuddyAgentBackendAtBoot, suspendWorkBuddyAgentBackend } from './workbuddyAgent/service';
import { startCodexAgentBackendAtBoot, suspendCodexAgentBackend } from './codexAgent/service';
import { startAntigravityAgentBackendAtBoot, suspendAntigravityAgentBackend } from './antigravityAgent/service';
import { startDoubaoAgentBackendAtBoot, suspendDoubaoAgentBackend } from './doubaoAgent/service';

const backends = [
  { name: 'Qoder', start: startQoderAgentBackendAtBoot, stop: suspendQoderAgentBackend },
  { name: 'WorkBuddy', start: startWorkBuddyAgentBackendAtBoot, stop: suspendWorkBuddyAgentBackend },
  { name: 'Codex', start: startCodexAgentBackendAtBoot, stop: suspendCodexAgentBackend },
  { name: 'Antigravity', start: startAntigravityAgentBackendAtBoot, stop: suspendAntigravityAgentBackend },
  { name: 'Doubao', start: startDoubaoAgentBackendAtBoot, stop: suspendDoubaoAgentBackend },
];

/** Only restores previously enabled accounts after an explicit global opt-in. */
export async function startEnabledNativeTextBridges(): Promise<string[]> {
  if (!isNativeTextBridgeEnabled()) return [];
  const warnings: string[] = [];
  let next = 0;
  // Preserve the startup scheduler's limit: account probes must not crowd out the canvas.
  await Promise.all(Array.from({ length: 2 }, async () => {
    while (isNativeTextBridgeEnabled() && next < backends.length) {
      const index = next++, backend = backends[index];
      try {
        const error = await backend.start();
        if (error) warnings[index] = `${backend.name}: ${error}`;
      } catch (error) { warnings[index] = `${backend.name}: ${error instanceof Error ? error.message : String(error)}`; }
    }
  }));
  return warnings.filter(Boolean);
}

/** Closes transports/active requests only; native canvas/media and saved preferences are untouched. */
export async function stopNativeTextBridges(): Promise<void> {
  const results = await Promise.allSettled(backends.map(backend => backend.stop()));
  const errors = results.flatMap((result, index) => result.status === 'rejected'
    ? [`${backends[index].name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`] : []);
  if (errors.length) throw new Error(errors.join('\n'));
}
