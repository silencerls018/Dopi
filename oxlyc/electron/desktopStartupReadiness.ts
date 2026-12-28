type StartupGate = () => Promise<void>
let gates: { services: StartupGate; bots?: StartupGate } | undefined

/** Only the desktop host installs a gate; headless/CLI and isolated tests stay independent. */
export function setDesktopStartupReadiness(services: StartupGate, bots?: StartupGate): () => void {
  const active = { services, bots }
  gates = active
  return () => { if (gates === active) gates = undefined }
}

export async function waitForNativeAccountStartup(vendorKey: string): Promise<void> {
  if (['qoder-agent', 'workbuddy-agent', 'codex-agent', 'antigravity-agent', 'doubao-agent'].includes(vendorKey)) {
    await waitForDesktopStartup()
  }
}

export async function waitForDesktopStartup(scope?: 'bot'): Promise<void> {
  const active = gates
  await active?.services()
  if (scope === 'bot') await active?.bots?.()
}
