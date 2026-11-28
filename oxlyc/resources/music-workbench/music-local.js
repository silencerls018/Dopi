const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { favoriteKey } = require('./music-favorites')

function createLocalMusicResolver(favorites, files = fs) {
  return async function resolveLocalMusic(track, cached = track) {
    if (!track) return null
    let favorite
    try { favorite = favorites.get(favoriteKey(track))?.track }
    catch { /* A damaged favorite index must not prevent other music from playing. */ }
    for (const candidate of [favorite, cached]) {
      if (!candidate?.filePath || !path.isAbsolute(candidate.filePath)) continue
      try {
        const stat = await files.stat(candidate.filePath)
        if (!stat.isFile() || stat.size <= 0) continue
        await files.access(candidate.filePath, constants.R_OK)
        // Keep the current search's identity and queue; a local favorite is only
        // an audio source, not a request to switch into the favorites page.
        return { ...candidate, ...track, filePath: candidate.filePath, fileUrl: pathToFileURL(candidate.filePath).href,
          bytes: stat.size, duration: candidate.duration || track.duration, preview: false }
      } catch { /* Missing, empty or unreadable files fall back to the next source. */ }
    }
    return null
  }
}
module.exports = { createLocalMusicResolver }
