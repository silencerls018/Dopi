// Audio is fetched through the source's normal Chromium session, retaining its
// cookies/proxy and Range support. No preview is written to the chosen music folder.
const prepared = new WeakSet()
function prepareMusicPreview(protocol) {
  if (!protocol || prepared.has(protocol)) return
  protocol.registerSchemesAsPrivileged([{ scheme: 'music-preview', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }])
  prepared.add(protocol)
}
function registerMusicPreview(protocol, lookup, fetchAudio, onError = () => {}) {
  prepareMusicPreview(protocol)
  return () => protocol?.handle('music-preview', async request => {
    let track, interactive = false
    try {
      const url = new URL(request.url)
      const [, id, rawIndex] = url.pathname.split('/')
      if (url.hostname !== 'track' || !/^\d+$/.test(rawIndex || '') || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 400 })
      track = lookup(id, Number(rawIndex))
      interactive = url.searchParams.get('waveform') !== '1'
      if (!track?.audioUrl) return new Response(null, { status: 404 })
      const headers = {}
      const range = request.headers.get('Range')
      if (range && /^bytes=\d*-\d*$/.test(range)) headers.Range = range
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('在线播放请求超时，请再次点击播放重试。')), interactive ? 210000 : 30000)
      let response
      try { response = await fetchAudio(track, { headers, method: request.method, interactive, signal: AbortSignal.any([request.signal, controller.signal]) }) }
      finally { clearTimeout(timer) }
      const outgoing = new Headers({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
      for (const key of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) {
        const value = response.headers.get(key)
        if (value) outgoing.set(key, value)
      }
      return new Response(response.body, { status: response.status, headers: outgoing })
    } catch (error) {
      if (track && interactive && !request.signal.aborted) onError(track, /[\u4e00-\u9fff]/u.test(error.message) ? error.message : '在线播放连接失败，请再次点击播放重试。')
      return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
    }
  })
}
module.exports = { prepareMusicPreview, registerMusicPreview }
