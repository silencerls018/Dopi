const { createHash } = require('node:crypto')

function favoriteKey(track) {
  return createHash('sha256').update(`${track.provider}:${track.id || track.audioUrl || track.sourceUrl || track.filePath}`).digest('hex').slice(0, 24)
}

// Imported addresses will later pass through providers' Chromium sessions.
const providerDomains = new Map([
  ['pixabay', ['pixabay.com']], ['chosic', ['chosic.com']], ['audionautix', ['audionautix.com']],
  ['mixkit', ['mixkit.co', 'elements.envatousercontent.com']], ['incompetech', ['incompetech.com']],
  ['freesound', ['freesound.org']], ['haifan', ['haifanwu.com']],
])
function musicUrl(value, domains, sourcePage = false) {
  if (typeof value !== 'string' || value.length > 8192 || !/^https:\/\//i.test(value)) return ''
  try {
    const url = new URL(value)
    if (url.username || url.password || url.port || !domains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return ''
    if (sourcePage && ![`www.${domains[0]}`, domains[0], ...(domains[0] === 'incompetech.com' ? ['remote.incompetech.com'] : [])].includes(url.hostname)) return ''
    if ([...url.searchParams.keys()].some(key => /^(api[-_]?key|access[-_]?token|token|authorization|password|signature|x-amz-(signature|credential|security-token)|x-goog-(signature|credential))$/i.test(key))) return ''
    return url.href
  } catch { return '' }
}
const text = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : ''
function portableTrack(track, { salvage = false } = {}) {
  const domains = providerDomains.get(track?.provider)
  if (!domains) return null
  const audioUrl = musicUrl(track.audioUrl, domains), sourceUrl = musicUrl(track.sourceUrl, domains, true)
  if (!audioUrl && !sourceUrl) return null
  if (!salvage && ((track.audioUrl && !audioUrl) || (track.sourceUrl && !sourceUrl))) return null
  const result = { provider: track.provider, title: text(track.title, 1024) || '未命名音乐' }
  if (track.id != null && track.id !== '') {
    if (typeof track.id !== 'string' && !Number.isSafeInteger(track.id)) return null
    const id = String(track.id)
    if (id.length <= 8192 && (musicUrl(id, domains) || !/[/:\\\p{Cc}]/u.test(id))) result.id = id
    else if (!salvage) return null
  }
  // A provider may use an expiring CDN URL as its ID. Preserve a stable identity
  // for the source-page fallback without publishing that URL's credentials.
  if (salvage && !result.id && (track.id || track.audioUrl && !audioUrl)) result.id = favoriteKey(track)
  if (audioUrl) result.audioUrl = audioUrl
  if (sourceUrl) result.sourceUrl = sourceUrl
  if (text(track.artist, 512)) result.artist = text(track.artist, 512)
  if (text(track.license, 2048)) result.license = text(track.license, 2048)
  if (Number.isFinite(track.duration) && track.duration >= 0) result.duration = track.duration
  return result
}

function normalizeLinkBundle(input) {
  const invalid = () => new Error('音乐收藏地址清单格式有误，原收藏已保留。')
  if (input?.version !== 1 || !Array.isArray(input.collections) || !Array.isArray(input.items)) throw invalid()
  const ids = new Set()
  const collections = input.collections.map(group => {
    const name = text(group?.name, 40), id = group?.id
    if (!name || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || id === 'all' || ids.has(id)) throw invalid()
    ids.add(id)
    return { id, name }
  })
  const items = input.items.map(item => {
    const track = portableTrack(item?.track)
    if (!track || !ids.has(item.collectionId) || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) throw invalid()
    return { collectionId: item.collectionId, createdAt: new Date(item.createdAt).toISOString(), track }
  })
  return { version: 1, collections, items }
}

// Both download and upload keep the preferred side's existing categorization.
function mergeFavoriteRecords(preferred, incoming) {
  const groupsById = new Map(preferred.collections.map(group => [group.id, group]))
  const groupsByName = new Map(preferred.collections.map(group => [group.name.toLowerCase(), group]))
  const collections = [], groupIds = new Map()
  for (const group of incoming.collections) {
    const name = group.name.toLowerCase()
    const match = groupsById.get(group.id) || groupsByName.get(name)
    groupIds.set(group.id, match?.id || group.id)
    if (!match) {
      collections.push(group)
      groupsByName.set(name, group)
      groupsById.set(group.id, group)
    }
  }
  const keys = new Set(), urls = new Set()
  for (const item of preferred.items) {
    const track = portableTrack(item.track, { salvage: true }) || item.track
    keys.add(favoriteKey(track))
    if (track.audioUrl) urls.add(track.audioUrl)
  }
  const items = []
  for (const item of incoming.items) {
    const key = favoriteKey(item.track), url = item.track.audioUrl
    if (keys.has(key) || (url && urls.has(url))) continue
    keys.add(key)
    if (url) urls.add(url)
    items.push({ ...item, collectionId: groupIds.get(item.collectionId) })
  }
  return { collections, items, added: items.length, existing: incoming.items.length - items.length }
}
function mergeLinkBundles(preferred, incoming) {
  const bundle = normalizeLinkBundle(preferred)
  const { collections, items, added, existing } = mergeFavoriteRecords(bundle, normalizeLinkBundle(incoming))
  return { bundle: { ...bundle, collections: bundle.collections.concat(collections), items: bundle.items.concat(items) }, added, existing }
}
module.exports = { favoriteKey, portableTrack, normalizeLinkBundle, mergeFavoriteRecords, mergeLinkBundles }
