const SOURCES = [
  { id: 'pixabay', name: 'Pixabay', note: '免费音乐 · 可能需要网站验证' },
  { id: 'mixkit', name: 'Mixkit', note: '免费配乐 · 无需署名，注意用途范围' },
  { id: 'incompetech', name: 'Incompetech', note: '免费配乐 · 需要署名' },
  { id: 'chosic', name: 'Chosic', note: '免费配乐 · 部分需要署名' },
  { id: 'audionautix', name: 'Audionautix', note: '免费配乐 · CC BY 4.0，需署名' },
  { id: 'freesound', name: 'Freesound', note: '声音与音效 · 免费 API Key', needsKey: true },
]

// One query fans out to the selected sources. A failed/blocked source is not
// retried by later smart queries, and does not discard other sources' results.
function createSourceSearch({ searchProvider, credentials, onStatus = () => {}, onTracks = () => {}, concurrency = 3 }) {
  const states = new Map()
  const seen = new Map()
  async function search(input) {
    const selected = input.provider === 'all' ? SOURCES : SOURCES.filter(source => source.id === input.provider)
    const output = new Array(selected.length)
    let cursor = 0
    const publish = (source, patch) => {
      const state = { provider: source.id, name: source.name, found: seen.get(source.id)?.size || 0, ...states.get(source.id), ...patch }
      states.set(source.id, state); onStatus([...states.values()])
    }
    for (const source of selected) if (!states.has(source.id)) publish(source, { status: 'queued' })
    await Promise.all(Array.from({ length: Math.min(concurrency, selected.length) }, async () => {
      while (cursor < selected.length) {
        const index = cursor++, source = selected[index]
        input.signal?.throwIfAborted()
        if (['failed', 'unconfigured'].includes(states.get(source.id)?.status)) { output[index] = []; continue }
        try {
          const apiKey = source.needsKey ? credentials(source.id)?.apiKey || '' : ''
          if (source.needsKey && !apiKey) { publish(source, { status: 'unconfigured', message: '请在设置 → 音乐填写免费的 Freesound API Key' }); output[index] = []; continue }
          publish(source, { status: 'searching', message: '' })
          const tracks = await searchProvider({ ...input, provider: source.id, apiKey })
          input.signal?.throwIfAborted()
          const unique = seen.get(source.id) || new Map()
          output[index] = tracks.slice(0, 50).map(track => ({ ...track, provider: source.id }))
          for (const track of output[index]) unique.set(track.audioUrl || `${source.id}:${track.id}`, track)
          seen.set(source.id, unique)
          publish(source, { status: unique.size ? 'completed' : 'empty', found: unique.size })
          onTracks(output[index].map(track => ({ ...track, matchedQuery: track.matchedQuery || input.query })), [...states.values()])
        } catch (error) {
          input.signal?.throwIfAborted()
          output[index] = []
          publish(source, { status: 'failed', message: error.message || '网站暂时无法访问' })
        }
      }
    }))
    const tracks = output.flat()
    if (!tracks.length && selected.every(source => ['failed', 'unconfigured'].includes(states.get(source.id)?.status))) {
      throw new Error(selected.map(source => `${source.name}：${states.get(source.id).message}`).join('；'))
    }
    return tracks
  }
  function summarizeFilters(filter) {
    for (const [id, state] of states) {
      const result = filter([...(seen.get(id)?.values() || [])])
      states.set(id, { ...state, eligible: result.tracks.length, filtered: result.stats })
    }
  }
  return { search, summarizeFilters, states: () => [...states.values()] }
}

function emptySearchMessage(states) {
  const found = states.reduce((sum, source) => sum + source.found, 0)
  if (!found) return '网站未找到匹配的音乐，请调整关键词或来源。'
  const reasons = Object.entries({ duration: '时长', bpm: 'BPM', vocals: '人声', excludedTerms: '排除词', rejected: '此前已排除' })
    .map(([key, label]) => [label, states.reduce((sum, source) => sum + (source.filtered?.[key] || 0), 0)])
    .filter(([, count]) => count).map(([label, count]) => `${label} ${count} 首`)
  return `网站找到 ${found} 首候选，筛选后没有可显示的结果${reasons.length ? `（${reasons.join('、')}）` : ''}。`
}

// Interleave sources before a bounded shortlist so a large catalog cannot crowd
// every other website out of the initial results or model evaluation.
function interleaveSources(tracks, limit = 300) {
  const buckets = new Map()
  for (const track of tracks) {
    const key = track.provider || 'unknown'
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(track)
  }
  const result = []
  for (let index = 0; result.length < limit; index++) {
    let added = false
    for (const bucket of buckets.values()) if (bucket[index] && result.length < limit) { result.push(bucket[index]); added = true }
    if (!added) break
  }
  return result
}

module.exports = { SOURCES, createSourceSearch, interleaveSources, emptySearchMessage }
