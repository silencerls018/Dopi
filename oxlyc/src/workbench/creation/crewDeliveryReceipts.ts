// Each key includes the delivery kind, project and event. If storage is blocked,
// the current session must still respect edits and deletions made after delivery.
const sessionReceipts = new Set<string>()

export function hasDeliveryReceipt(key: string): boolean {
  if (sessionReceipts.has(key)) return true
  try { return window.localStorage.getItem(key) === '1' } catch { return false }
}

export function saveDeliveryReceipt(key: string): void {
  sessionReceipts.add(key)
  try { window.localStorage.setItem(key, '1') } catch { /* Session receipt remains valid. */ }
}
