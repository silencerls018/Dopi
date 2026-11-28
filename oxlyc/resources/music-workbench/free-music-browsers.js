const { createMusicBrowser } = require('./pixabay-browser')
const { clockDurationToSeconds } = require('./music-search')
const { withSiteQueries } = require('./music-site-query')

const challenge = `/just a moment|attention required|security verification/i.test(document.title) || !!document.querySelector('script[src*="/cdn-cgi/challenge-platform/"]')`
function trustedUrl(value, origin, prefix) {
  try {
    const url = new URL(value, origin)
    return url.origin === origin && url.pathname.startsWith(prefix) && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

function parseChosicTracks(state) {
  return (Array.isArray(state.tracks) ? state.tracks : []).map(item => ({
    id: String(item.id || ''), provider: 'chosic', title: String(item.title || 'Chosic Music'), artist: String(item.artist || '未知作者'),
    duration: clockDurationToSeconds(item.duration), audioUrl: trustedUrl(item.audioUrl, 'https://www.chosic.com', '/wp-content/uploads/'),
    sourceUrl: trustedUrl(item.sourceUrl, 'https://www.chosic.com', '/download-audio/'),
    license: item.attribution ? 'Chosic 免费音乐 · 需要署名；请按曲目页复制作者及许可信息' : 'Chosic 免费音乐 · 采用前请在曲目页核对许可与署名要求',
    tags: [], rating: 0,
  })).filter(track => track.audioUrl && track.sourceUrl)
}
function parseAudionautixTracks(state) {
  return (Array.isArray(state.tracks) ? state.tracks : []).map(item => {
    const audioUrl = trustedUrl(item.audioUrl, 'https://audionautix.com', '/Music/')
    return { id: audioUrl, provider: 'audionautix', title: String(item.title || 'Audionautix Music'), artist: 'Jason Shaw',
      duration: clockDurationToSeconds(item.duration), audioUrl,
      sourceUrl: trustedUrl(item.sourceUrl, 'https://audionautix.com', '/free-music/') || 'https://audionautix.com/',
      license: 'Music by Jason Shaw / Audionautix.com · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/ · 需要署名',
      tags: String(item.tags || '').split(',').map(tag => tag.trim()).filter(Boolean), rating: 0,
      hasVocals: /\bvocal\b/i.test(item.tags || '') ? true : undefined,
    }
  }).filter(track => track.audioUrl)
}

function createFreeMusicBrowsers(electron) {
  return {
    chosic: withSiteQueries(createMusicBrowser(electron, {
      label: 'Chosic', origin: 'https://www.chosic.com', partition: 'persist:music-chosic', audioHosts: ['www.chosic.com'],
      buildUrl: query => `https://www.chosic.com/free-music/all/?keyword=${encodeURIComponent(query)}`,
      pageState: () => `(() => ({ url: location.href, challenge: ${challenge},
        ready: typeof tu === 'object' && !!document.getElementById('primary'),
        tracks: typeof tu !== 'object' ? [] : [...document.querySelectorAll('.track-info.track')].slice(0,50).map(row => {
          const id = row.querySelector('[data-track]')?.getAttribute('data-track');
          return { id, title: row.querySelector('.trackF-title-inside')?.textContent.trim(), artist: row.querySelector('.artist-name')?.textContent.trim(),
            duration: row.querySelector('.time-full')?.textContent.trim(), sourceUrl: row.querySelector('.track-download')?.href,
            audioUrl: tu[id] ? new URL('/wp-content/uploads/' + tu[id] + '.mp3', location.origin).href : '', attribution: !!row.querySelector('.fa-creative-commons-by') };
        })
      }))()`,
      readTracks: parseChosicTracks,
    }), 'chosic'),
    audionautix: withSiteQueries(createMusicBrowser(electron, {
      label: 'Audionautix', origin: 'https://audionautix.com', partition: 'persist:music-audionautix', audioHosts: ['audionautix.com'],
      buildUrl: () => 'https://audionautix.com/',
      prepare: query => `(() => {
        const form = document.getElementById('music-search');
        const search = ${JSON.stringify(query)};
        form.querySelector('[name="tsearch"]').value = typeof search === 'string' ? search : '';
        if (search.genre) {
          const select = form.querySelector('[name="genre"]');
          if (!select || ![...select.options].some(option => option.value === search.genre)) throw new Error('网站曲风选项已变化');
          select.value = search.genre;
        }
        if (search.mood) {
          const checkbox = [...form.querySelectorAll('[name="tags[]"]')].find(input => input.value.toLowerCase() === search.mood);
          if (!checkbox) throw new Error('网站情绪选项已变化');
          checkbox.checked = true;
        }
        form.requestSubmit();
      })()`,
      pageState: () => `(() => ({ url: location.href, challenge: ${challenge},
        canPrepare: !!document.getElementById('music-search') && !document.querySelector('.search-songs'),
        ready: !!document.querySelector('.search-songs'),
        tracks: [...document.querySelectorAll('.search-songs .single-song')].slice(0,50).map(row => ({
          title: row.querySelector('h3')?.textContent.trim(), duration: row.querySelector('h3')?.textContent.match(/\\(([:\\d]+)\\)/)?.[1] || '',
          audioUrl: row.querySelector('.song-download a')?.href, sourceUrl: row.querySelector('table a[href^="/free-music/"]')?.href,
          tags: [...row.querySelectorAll('table tr')].map(tr => tr.querySelectorAll('td')[1]?.textContent.trim()).filter(Boolean).join(', '),
        }))
      }))()`,
      readTracks: parseAudionautixTracks,
    }), 'audionautix'),
  }
}

module.exports = { createFreeMusicBrowsers, parseChosicTracks, parseAudionautixTracks }
