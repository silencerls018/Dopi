import { useState } from 'react'

// The installed library is shared on this device. Never store names, content or a draft selection here.
const key = 'oxlyc.canvas-skill-favorites.v1'
let session: string[] | undefined

function readFavorites(): string[] {
  if (session) return session
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) || '[]')
    if (Array.isArray(parsed)) return parsed.filter((id): id is string => typeof id === 'string' && !!id)
  } catch { /* Fall back to this session if storage isn't accessible. */ }
  return []
}

export function useCanvasSkillFavorites() {
  const [favorites, setFavorites] = useState(() => new Set(readFavorites()))
  // Take a fresh copy on each menu open. Starring several rows should not move them under the pointer.
  const [pinned] = useState(favorites)
  function toggle(id: string) {
    const next = new Set(readFavorites())
    if (favorites.has(id)) next.delete(id)
    else next.add(id)
    try {
      window.localStorage.setItem(key, JSON.stringify([...next]))
      session = undefined
    } catch { session = [...next] }
    setFavorites(next)
  }
  return { favorites, pinned, toggle }
}
