import { create } from 'zustand'

const storageKey = 'oxlyc.assetBrowser.tileSize'
export const min = 72
export const max = 320
const defaultSize = 160

function initialSize() {
  try {
    const value = Number(window.localStorage.getItem(storageKey))
    if (value >= min && value <= max) return value
  } catch { /* Storage can be disabled. */ }
  return defaultSize
}

// Both surfaces can stay mounted. A change must also reach the hidden one.
export const useAssetTileSize = create<number>(() => initialSize())

export function setAssetTileSize(value: number) {
  if (!Number.isFinite(value) || value < min || value > max) return
  useAssetTileSize.setState(value, true)
  try { window.localStorage.setItem(storageKey, String(value)) } catch { /* Keep the session preference. */ }
}
