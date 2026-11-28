let waitForServices: (() => Promise<void>) | undefined

/** Only the desktop host installs a gate; headless/CLI and isolated tests stay independent. */
export function setDesktopStartupReadiness(wait: () => Promise<void>): () => void {
  waitForServices = wait
  return () => { if (waitForServices === wait) waitForServices = undefined }
}

export async function waitForNativeAccountStartup(vendorKey: string): Promise<void> {
  if (['qoder-agent', 'workbuddy-agent', 'codex-agent', 'antigravity-agent', 'doubao-agent'].includes(vendorKey)) {
    await waitForDesktopStartup()
  }
}

export async function waitForDesktopStartup(): Promise<void> {
  await waitForServices?.()
}
