import { resolveLibtvBin, runLibtvCli } from './libtvProcess';
import { libtvStatus } from './libtvLoginIpc';

export async function libtvDiagnostics(): Promise<string> {
  const status = await libtvStatus();
  const result = await runLibtvCli(['status'], { bin: resolveLibtvBin(), timeoutMs: 10_000 });
  let local: Record<string, unknown> = {};
  if (result.code === 0) { try { local = JSON.parse(result.stdout) as Record<string, unknown>; } catch { /* Older CLI */ } }
  // Explicit allowlist: even the upstream masked token must never leave the main process.
  return JSON.stringify({ version: status.version, latestVersion: status.latestVersion, connection: status.connectionState,
    compatible: status.installed && !status.needsUpdate, nodeVersion: typeof local.nodeVersion === 'string' ? local.nodeVersion : undefined,
    binding: local.binding && typeof local.binding === 'object' ? Object.fromEntries(Object.entries(local.binding).filter(([key]) => ['projectUuid', 'workspaceId', 'groupNodeKey'].includes(key))) : undefined,
  }, null, 2);
}
