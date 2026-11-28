const PIXABAY_ORIGIN = 'https://pixabay.com'
const MIXKIT_ORIGIN = 'https://mixkit.co'
const INCOMPETECH_ORIGIN = 'https://incompetech.com'

function vocalsFromTags(tags) {
  const normalized = (Array.isArray(tags) ? tags : []).filter(tag => typeof tag === 'string').map(tag => tag.toLowerCase().trim())
  const vocal = normalized.some(tag => ['vocals', 'vocal', 'singing', 'choir', 'song-with-vocals'].includes(tag))
  const instrumental = normalized.some(tag => ['instrumental', 'no-vocals', 'no vocals'].includes(tag))
  return vocal === instrumental ? undefined : vocal
}

function buildPixabaySearchUrl(query) {
  const slug = String(query || '').trim().toLowerCase().replace(/\s+/g, '-')
  return `${PIXABAY_ORIGIN}/music/search/${encodeURIComponent(slug).replace(/%2D/g, '-')}/`
}

function buildMixkitSearchUrl(query) {
  const slug = String(query || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${MIXKIT_ORIGIN}/free-stock-music/discover/${encodeURIComponent(slug).replace(/%2D/g, '-')}/`
}

function buildProviderSearchUrl(provider, query) {
  const encoded = encodeURIComponent(String(query || '').trim())
  if (provider === 'freesound') return `https://freesound.org/search/?q=${encoded}`
  if (provider === 'mixkit') return buildMixkitSearchUrl(query)
  if (provider === 'incompetech') return `${INCOMPETECH_ORIGIN}/music/royalty-free/music.html`
  if (provider === 'chosic') return `https://www.chosic.com/free-music/all/?keyword=${encoded}`
  if (provider === 'audionautix') return 'https://audionautix.com/'
  if (provider === 'haifan') return 'https://haifanwu.com/'
  return buildPixabaySearchUrl(query)
}

function extractPixabayBootstrapUrl(html) {
  const match = String(html || '').match(/window\.__BOOTSTRAP_URL__\s*=\s*["']([^"']+)["']/)
  if (!match?.[1]) return ''
  const url = new URL(match[1], PIXABAY_ORIGIN)
  return url.origin === PIXABAY_ORIGIN ? url.href : ''
}

function parsePixabayTracks(data, searchUrl) {
  const results = data?.page?.results
  if (!Array.isArray(results)) return []
  return results.map((item) => {
    const sources = item?.sources || {}
    const user = item?.user || {}
    const tags = [...new Set([
      ...(Array.isArray(item?.tags) ? item.tags : []),
      ...(Array.isArray(item?.tagList) ? item.tagList.map(tag => Array.isArray(tag) ? tag[0] : tag) : []),
    ].filter(tag => typeof tag === 'string'))].slice(0, 24)
    let sourceUrl = searchUrl
    try {
      const candidate = new URL(item?.pageURL || item?.pageUrl || item?.href || searchUrl, PIXABAY_ORIGIN)
      if (candidate.origin === PIXABAY_ORIGIN) sourceUrl = candidate.href
    } catch { /* Keep the search page if the source does not provide a valid link. */ }
    return {
      id: String(item?.id || ''),
      provider: 'pixabay',
      title: String(item?.name || sources.filename || 'Pixabay Music'),
      artist: String(user.username || '未知作者'),
      duration: Math.round(Number(item?.duration) || 0),
      audioUrl: String(sources.src || ''),
      sourceUrl,
      license: 'Pixabay Content License（使用前请再次核对来源页）',
      rating: Number(item?.rating) || 0,
      tags,
      description: typeof item?.description === 'string' ? item.description.slice(0, 1000) : '',
      bpm: Number(item?.bpm) || null,
      hasVocals: vocalsFromTags(tags),
    }
  }).filter((track) => /^https:\/\//.test(track.audioUrl))
}

function parseFreesoundTracks(data) {
  const results = Array.isArray(data?.results) ? data.results : []
  return results.map((item) => ({
    id: String(item?.id || ''),
    title: String(item?.name || 'Freesound 音频'),
    artist: String(item?.username || '未知作者'),
    duration: Math.round(Number(item?.duration) || 0),
    audioUrl: String(item?.previews?.['preview-hq-mp3'] || item?.previews?.['preview-lq-mp3'] || ''),
    sourceUrl: String(item?.url || `https://freesound.org/people/${encodeURIComponent(item?.username || '')}/sounds/${item?.id || ''}/`),
    license: String(item?.license || 'Creative Commons（请核对具体许可）'),
    rating: Number(item?.avg_rating) || 0,
    tags: Array.isArray(item?.tags) ? item.tags.slice(0, 8) : [],
    hasVocals: vocalsFromTags(item?.tags),
  })).filter((track) => /^https:\/\//.test(track.audioUrl))
}

function isoDurationToSeconds(value) {
  const match = String(value || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i)
  if (!match) return 0
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)
}

function clockDurationToSeconds(value) {
  const parts = String(value || '').trim().split(':').map(Number)
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return 0
  return parts.reduce((total, part) => total * 60 + part, 0)
}

function parseMixkitTracks(html, searchUrl) {
  const tracks = []
  const scripts = String(html || '').matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  for (const match of scripts) {
    try {
      const data = JSON.parse(match[1])
      const nodes = Array.isArray(data?.['@graph']) ? data['@graph'] : [data]
      for (const node of nodes) {
        const items = Array.isArray(node?.itemListElement) ? node.itemListElement : []
        for (const rawItem of items) {
          const item = rawItem?.item || rawItem
          if (item?.['@type'] !== 'MusicRecording' || !/^https:\/\//.test(String(item?.url || ''))) continue
          const artist = typeof item.byArtist === 'string' ? item.byArtist : item.byArtist?.name
          tracks.push({
            id: String(item?.['@id'] || item?.url || ''),
            title: String(item?.name || 'Mixkit Music'),
            artist: String(artist || '未知作者'),
            duration: isoDurationToSeconds(item?.duration),
            audioUrl: String(item.url),
            sourceUrl: searchUrl,
            license: 'Mixkit Stock Music Free License · 无需署名（采用前请核对来源页用途范围）',
            rating: 0,
          })
        }
      }
    } catch { /* Ignore unrelated embedded JSON. */ }
  }
  const cards = String(html || '').matchAll(/data-audio-player-preview-url-value=["']([^"']+)["'][\s\S]*?<h2[^>]*class=["'][^"']*item-grid-card__title[^"']*["'][^>]*>([\s\S]*?)<\/h2>[\s\S]*?<p[^>]*class=["'][^"']*item-grid-music-preview__author[^"']*["'][^>]*>([\s\S]*?)<\/p>[\s\S]*?data-test-id=["']duration["'][^>]*>\s*([^<]+)/gi)
  for (const match of cards) {
    const audioUrl = match[1].replace(/&amp;/g, '&')
    const title = match[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()
    const artist = match[3].replace(/<[^>]+>/g, '').replace(/^\s*by\s+/i, '').replace(/&amp;/g, '&').trim()
    tracks.push({
      id: audioUrl,
      title: title || 'Mixkit Music',
      artist: artist || '未知作者',
      duration: clockDurationToSeconds(match[4]),
      audioUrl,
      sourceUrl: searchUrl,
      license: 'Mixkit Stock Music Free License · 无需署名（采用前请核对来源页用途范围）',
      rating: 0,
    })
  }
  return [...new Map(tracks.map((track) => [track.audioUrl, track])).values()]
}

function parseIncompetechTracks(data, query) {
  const terms = String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 1)
  const items = Array.isArray(data) ? data : []
  return items.map((item) => {
    const title = String(item?.title || '').trim()
    const haystack = [title, item?.instruments, item?.description, item?.feel].join(' ').toLowerCase()
    const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0)
    const filename = String(item?.filename || '').trim()
    return {
      id: String(item?.uuid || item?.isrc || filename),
      title: title || filename || 'Incompetech Music',
      artist: 'Kevin MacLeod',
      duration: clockDurationToSeconds(item?.length),
      audioUrl: filename ? `${INCOMPETECH_ORIGIN}/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(filename)}` : '',
      sourceUrl: `${INCOMPETECH_ORIGIN}/music/royalty-free/music.html`,
      license: `署名要求："${title}" Kevin MacLeod (incompetech.com) · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/`,
      rating: score,
      tags: String(item?.feel || '').split(',').map((tag) => tag.trim()).filter(Boolean),
      bpm: Math.round(Number(item?.bpm) || 0),
      description: String(item?.description || '').slice(0, 1000),
      instruments: String(item?.instruments || '').split(',').map(item => item.trim()).filter(Boolean),
    }
  }).filter((track) => track.audioUrl && (!terms.length || track.rating > 0))
    .sort((a, b) => b.rating - a.rating)
}

module.exports = {
  buildPixabaySearchUrl,
  buildMixkitSearchUrl,
  buildProviderSearchUrl,
  extractPixabayBootstrapUrl,
  parsePixabayTracks,
  parseFreesoundTracks,
  parseMixkitTracks,
  parseIncompetechTracks,
  isoDurationToSeconds,
  clockDurationToSeconds,
}
