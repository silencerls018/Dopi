const { randomUUID } = require('node:crypto')
const { trackKey } = require('./music-finder')
const { listeningId } = require('./music-listening')
function searchResultRows(session) {
  const rows = session.tracks.map((track, index) => ({ ...track, index, listeningId: listeningId(track) }))
  if (!Array.isArray(session.resultOrder)) return rows
  const order = new Map(session.resultOrder.map((index, rank) => [index, rank]))
  return rows.sort((a, b) => (order.get(a.index) ?? rows.length) - (order.get(b.index) ?? rows.length))
}

// A playable session exists as soon as the first filtered source returns.
// Append stable indices: late sources/ranking must never change the playing track.
function createSearchStream({ input, previous, trace, sessions, emit, persist, signal }) {
  const session = { id: randomUUID(), previewOnly: true, createdAt: new Date().toISOString(), provider: input.provider,
    tracks: [], index: -1, downloads: new Map(), pendingDownloads: new Map(), moving: false, sources: [],
    smart: Boolean(input.smart), trace, unavailable: new Map(), input: { ...input, queryNote: '' },
    rejected: previous?.rejected || [], rounds: (previous?.rounds || 0) + 1 }
  const indices = new Map(), limit = input.provider === 'all' ? 300 : 150
  function merge(tracks, maximum = limit) {
    for (const track of tracks) {
      const key = trackKey(track), index = indices.get(key)
      if (index !== undefined) session.tracks[index] = { ...session.tracks[index], ...track }
      else if (session.tracks.length < maximum) { indices.set(key, session.tracks.length); session.tracks.push(track) }
    }
  }
  function snapshot(partial = true) {
    return { sessionId: session.id, total: session.tracks.length, index: session.index, partial,
      results: searchResultRows(session), sources: session.sources }
  }
  function publish(tracks, sources, plan) {
    if (signal.aborted || session.deleted) return
    merge(tracks)
    if (!session.tracks.length) return
    session.sources = sources || session.sources; session.plan = plan
    const first = !sessions.has(session.id)
    sessions.set(session.id, session); session.historyReady = true
    persist(session, first)
    emit(snapshot())
  }
  function finish(tracks, sources, plan) {
    // Keep early tracks selectable while retaining the final model/source ordering.
    // At most one additional bounded batch is needed for recommendations found late.
    const final = tracks.slice(0, limit)
    merge(final, limit * 2); session.sources = sources; session.plan = plan
    session.resultOrder = [...new Set([...final.map(track => indices.get(trackKey(track))), ...session.tracks.map((_track, index) => index)])]
    sessions.set(session.id, session)
    return session
  }
  return { session, publish, finish, snapshot }
}
module.exports = { createSearchStream, searchResultRows }
