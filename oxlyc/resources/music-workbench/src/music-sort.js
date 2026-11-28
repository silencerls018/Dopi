/* exported sortMusicItems, musicSortPreference, saveMusicSortPreference */
const musicNameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
function musicSortPreference(key, fallback) {
  try { return localStorage.getItem(`music-maker:sort:${key}`) || fallback } catch { return fallback }
}
function saveMusicSortPreference(key, value) {
  try { localStorage.setItem(`music-maker:sort:${key}`, value) } catch { /* Session sorting still works. */ }
}
function sortMusicItems(items, order) {
  return [...items].sort((a, b) => {
    const left = a.track || a, right = b.track || b
    if (order === 'name-asc' || order === 'name-desc') return musicNameCollator.compare(left.title || '', right.title || '') * (order === 'name-desc' ? -1 : 1)
    if (order === 'time-asc' || order === 'time-desc') return ((Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0)) * (order === 'time-desc' ? -1 : 1)
    if (order === 'duration-asc' || order === 'duration-desc') {
      const x = Number(left.duration), y = Number(right.duration)
      if (!(x > 0)) return y > 0 ? 1 : 0
      if (!(y > 0)) return -1
      return (x - y) * (order === 'duration-desc' ? -1 : 1)
    }
    return 0
  })
}
