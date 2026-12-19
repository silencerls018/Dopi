export function reloadRendererWindow(): void {
  try {
    const hardReloadWindow = window.oxlycDesktop?.app?.hardReloadWindow
    if (hardReloadWindow) {
      hardReloadWindow()
      return
    }
  } catch {
    /* fall back to browser reload */
  }
  window.location.reload()
}
