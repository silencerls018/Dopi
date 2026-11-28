const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const ID = /^[a-f0-9-]{36}$/i
const INPUT_FIELDS = ['provider', 'query', 'queryNote', 'minDuration', 'maxDuration', 'bpmMin', 'bpmMax', 'instrumental', 'smart', 'browse', 'feedback', 'previewOnly']
const TRACK_FIELDS = ['id', 'provider', 'title', 'artist', 'duration', 'bpm', 'hasVocals', 'tags', 'description', 'instruments', 'rating',
  'sourceUrl', 'audioUrl', 'license', 'filePath', 'bytes', 'candidateId', 'keywordScore', 'matchTerms', 'warnings', 'fit', 'audioEvidence', 'matchedQuery', 'searchNote']
const pick = (value, fields) => Object.fromEntries(fields.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]))
const queryKey = query => String(query || '').trim().toLowerCase().replace(/\s+/g, ' ')
const chineseNote = note => typeof note === 'string' && /[\u4e00-\u9fff]/u.test(note) ? note.trim() : ''

// Each search has its own atomic file: no age/count eviction, and a damaged record
// cannot erase the rest. This stays in userData when the media save folder changes.
function createSearchHistory(dataRoot, { plans } = {}) {
  const directory = path.join(dataRoot, 'search-history')
  const deleted = new Set()
  const file = id => {
    if (!ID.test(id)) throw new Error('无效的搜索记录。')
    return path.join(directory, `${id}.json`)
  }
  function write(destination, value) {
    fs.mkdirSync(directory, { recursive: true })
    const temporary = `${destination}.${randomUUID()}.tmp`
    try {
      fs.writeFileSync(temporary, JSON.stringify(value), 'utf8')
      fs.renameSync(temporary, destination)
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
  }
  function savedPlanNotes() {
    const notes = new Map()
    // Older searches omitted the note, but their original direction may still
    // contain it. Match the whole query, never borrow a different direction's note.
    try {
      for (const entry of plans?.list().entries || []) {
        try {
          for (const direction of plans.read(entry.id).analysis.concept_options) {
            for (const [index, query] of (direction.search_queries || []).entries()) {
              const key = queryKey(query), note = chineseNote(direction.search_query_notes?.[index])
              if (key && note && !notes.has(key)) notes.set(key, note)
            }
          }
        } catch { /* A damaged/deleted plan must not hide a valid search. */ }
      }
    } catch { /* History remains usable if the plan directory is unavailable. */ }
    return notes
  }
  function queryNote(record, notes) {
    const snapshot = chineseNote(record.input?.queryNote)
    if (snapshot) return snapshot
    const key = queryKey(record.input?.query)
    const index = record.plan?.queries?.findIndex(query => queryKey(query) === key)
    const planned = index >= 0 ? chineseNote(record.plan.queryNotes?.[index]) : ''
    return planned || (notes || savedPlanNotes()).get(key) || ''
  }
  function read(id, notes) {
    const record = JSON.parse(fs.readFileSync(file(id), 'utf8'))
    if (record.version !== 1 || record.id !== id || !Array.isArray(record.tracks) || !record.tracks.length ||
      record.tracks.some(track => !track || typeof track.title !== 'string' || typeof track.provider !== 'string') ||
      typeof record.input?.query !== 'string' || !Array.isArray(record.downloads) || !Array.isArray(record.sources)) {
      throw new Error('这组搜索记录无法读取，其他记录仍可使用。')
    }
    record.input.queryNote = queryNote(record, notes)
    return record
  }
  function save(id, session) {
    if (deleted.has(id)) return false // A late prefetch must never resurrect a deleted batch.
    const record = { version: 1, id, createdAt: session.createdAt, updatedAt: new Date().toISOString(),
      provider: session.provider, input: pick(session.input, INPUT_FIELDS), smart: Boolean(session.smart),
      tracks: session.tracks.map(track => pick(track, TRACK_FIELDS)),
      downloads: [...session.downloads].map(([index, track]) => [index, pick(track, TRACK_FIELDS)]),
      index: session.index, sourceFilter: session.sourceFilter || 'all', sources: session.sources || [],
      resultOrder: session.resultOrder,
      plan: session.plan, trace: session.trace || [], rejected: session.rejected || [], rounds: session.rounds || 1 }
    write(file(id), record)
    return true
  }
  function activate(id) {
    if (id && (deleted.has(id) || !fs.existsSync(file(id)))) return false
    write(path.join(directory, 'state.json'), { activeId: id })
    return true
  }
  function list() {
    let names
    try { names = fs.readdirSync(directory) } catch (error) { if (error.code === 'ENOENT') return { entries: [], activeId: '', unreadable: 0 }; throw error }
    const entries = [], notes = savedPlanNotes()
    let unreadable = 0
    for (const name of names) {
      const id = name.replace(/\.json$/, '')
      if (!name.endsWith('.json') || !ID.test(id)) continue
      try {
        const record = read(id, notes)
        entries.push({ id, query: record.input.query, queryNote: record.input.queryNote, provider: record.provider, createdAt: record.createdAt,
          total: record.tracks.length, downloaded: record.downloads.length, smart: record.smart })
      } catch { unreadable++ }
    }
    entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id))
    let activeId = ''
    try { activeId = JSON.parse(fs.readFileSync(path.join(directory, 'state.json'), 'utf8')).activeId || '' }
    catch { activeId = entries[0]?.id || '' }
    return { entries, activeId: entries.some(entry => entry.id === activeId) ? activeId : '', unreadable }
  }
  function remove(id) {
    const destination = file(id)
    // Delete only this metadata file. Downloads may be shared by other searches,
    // and local-library/adopted/project files are never owned by history.
    try { fs.unlinkSync(destination) } catch (error) { if (error.code !== 'ENOENT') throw error }
    deleted.add(id)
  }
  return { save, read, list, activate, remove, queryNote }
}

module.exports = { createSearchHistory, historyTrack: track => pick(track, TRACK_FIELDS) }
