// Catalog search boxes do not interpret a full musical brief. Keep the exact
// search first, then at most two related lookups; hard limits stay in the finder.
const musicTerms = new Set('ambient drone cinematic soundtrack orchestral symphony meditative meditation acoustic electronic classical jazz blues rock pop folk country hip-hop techno house reggae lofi piano guitar violin cello flute harp ukulele percussion epic relaxing calm dark suspense mysterious uplifting happy sad chill ethereal'.split(' '))
const filler = new Set('a an the and or with for of in on to music background royalty free instrumental instrument instruments solo wordless vocal vocals long tone minimal no without not avoid'.split(' '))
const genreAliases = { ambient: 'meditative', meditation: 'meditative', cinematic: 'soundtrack', orchestral: 'symphony', classical: 'symphony', lofi: 'lo-fi' }
const genres = new Set(['acid jazz', 'acoustic', 'ballad', 'bluegrass', 'blues', 'country', 'dance', 'easy listening', 'electronic', 'ethnic', 'folk', 'gospel', 'hard rock', 'hip-hop', 'house', 'jazz', 'jazz+funk', 'lo-fi', 'meditative', 'other', 'pop', 'pop/funk', 'punk rock', 'reggae', 'rock', 'soundtrack', 'symphony', 'techno', 'top 40', 'trip-hop'])
const moods = new Set('calming relaxing uplifting bright grooving energy sad driving bouncy dark pensive somber epic cool mysterious moody meditative intense humorous suspenseful christmas action aggressive meditation melancholy dramatic soothing light happy angry ominous evil inspiration goofy silly smooth chill'.split(' '))

const positiveTerms = query => query.toLowerCase().replace(/\b(?:no|without|not|avoid)\s+(?:hard rock|acid jazz|easy listening|punk rock|[\w-]+)(?:\s+(?:or|and)\s+[\w-]+)*/g, '')
function queryTerms(query) {
  const text = positiveTerms(query)
  const words = [...new Set(text.match(/[a-z]+(?:-[a-z]+)*/g) || [])].filter(word => !filler.has(word))
  return [...words.filter(word => musicTerms.has(word)), ...words.filter(word => !musicTerms.has(word))]
}

function siteSearchAttempts(provider, query) {
  const original = String(query || '').trim()
  const result = [{ query: original, label: original }]
  if (!original || /^(["']).*\1$/.test(original)) return result
  const words = queryTerms(original)
  if (provider === 'audionautix') {
    const text = positiveTerms(original)
    const compoundGenre = [...genres].find(genre => /[ +/]/.test(genre) && text.includes(genre))
    const genreWord = words.find(word => genres.has(word) || genreAliases[word])
    const genre = compoundGenre || genreAliases[genreWord] || genreWord
    const mood = words.find(word => moods.has(word))
    if (genre || mood) {
      const field = genre ? 'genre' : 'mood', value = genre || mood
      result.push({ query: { [field]: value }, label: `${genre ? '曲风' : '情绪'} ${value}` })
    }
    // Do not send the same style back to the title-only box after a genre lookup.
    const titleWord = words.find(word => word !== genreWord && word !== compoundGenre && word !== mood && word !== original.toLowerCase())
    if (titleWord) result.push({ query: titleWord, label: titleWord })
  } else {
    for (const word of words) if (word !== original.toLowerCase()) result.push({ query: word, label: word })
  }
  return result.slice(0, 3)
}

function withSiteQueries(browser, provider) {
  return { ...browser, async search(input) {
    for (const [index, attempt] of siteSearchAttempts(provider, input.query).entries()) {
      input.signal?.throwIfAborted()
      if (index) input.onProgress?.(`${provider === 'chosic' ? 'Chosic' : 'Audionautix'} 正在按「${attempt.label}」查找候选…`)
      // Access failures and cancellation propagate; they never trigger more requests.
      const tracks = await browser.search({ ...input, query: attempt.query })
      input.onAttempt?.({ provider, query: attempt.label, found: tracks.length, simplified: index > 0 })
      if (tracks.length) return tracks.map(track => ({ ...track, matchedQuery: attempt.label,
        ...(index ? { searchNote: `按「${attempt.label}」检索，其他要求待试听确认` } : {}) }))
    }
    return []
  } }
}

module.exports = { siteSearchAttempts, withSiteQueries }
