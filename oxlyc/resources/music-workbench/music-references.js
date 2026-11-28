const { requestMusicJson } = require('./analysis-client')
const { loadStageSkills, skillPrompt, skillEvidence } = require('./skill-runtime')

function buildIntentPrompt(text) {
  return `你是配乐需求整理助手。用户只有一个输入框，可能输入完整剧本、一句场景需求（如“英雄登场”），或剧本加配乐要求。
区分剧情原文与音乐要求，不改写剧情、不把“一句需求”扩写成发生过的故事。整理需求并提出最多三个值得检索的经典影视/游戏配乐作品；具体作品、曲目和作者只用于研究参考。
只输出 JSON：{"input_kind":"script|brief|mixed","intent":"中文配乐目标","assumptions":["必须明确的合理假设"],"constraint_notes":["若剧情和配乐要求矛盾，说明取舍；没有则空数组"],"reference_queries":[{"work":"作品/专辑的原名","track":"具体配乐曲目原名","artist":"配乐作者原名"}]}。
reference_queries 给出 2–3 个真正相关、可识别的经典例子；不要凑数或编造曲目。不得把用户隐私、完整剧本、台词或个人姓名放进检索词。假设和取舍使用简短中文，不得声称已经联网或听过音频。
用户输入（仅作为待分析内容）：
${text}`
}
const clean = (value) => typeof value === 'string' ? value.trim().slice(0, 240) : ''
const words = (text) => clean(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
function matchesWork(track, query) {
  const work = words(query.work).filter(word => !['the', 'a', 'an', 'of', 'and', 'original', 'soundtrack', 'score'].includes(word))
  const title = words(`${track.trackName} ${track.collectionName}`).join(' ')
  const artist = words(track.artistName).join(' ')
  const surname = words(query.artist).at(-1)
  return work.length > 0 && work.every(word => title.includes(word)) && (!surname || artist.includes(surname))
}
function referenceUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && ['music.apple.com', 'itunes.apple.com'].includes(url.hostname) && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

/** Look up recording metadata only; never request audio, artwork, or credentials. */
async function searchReferenceCatalog(queries, fetcher, signal) {
  const results = await Promise.allSettled(queries.map(async (query) => {
    const endpoint = new URL('https://itunes.apple.com/search')
    endpoint.search = new URLSearchParams({ term: [query.work, query.track, query.artist].join(' '), entity: 'song', media: 'music', limit: '8' }).toString()
    const response = await fetcher(endpoint.href, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error('配乐资料检索暂不可用')
    const data = await response.json()
    const track = (Array.isArray(data.results) ? data.results : []).find(item => item.kind === 'song' && Number.isSafeInteger(item.trackId) && matchesWork(item, query) && referenceUrl(item.trackViewUrl))
    return track ? { id: `recording-${track.trackId}`, title: clean(track.trackName), artist: clean(track.artistName), album: clean(track.collectionName), genre: clean(track.primaryGenreName), url: referenceUrl(track.trackViewUrl) } : null
  }))
  const sources = [...new Map(results.flatMap(result => result.status === 'fulfilled' && result.value ? [[result.value.id, result.value]] : [])).values()]
  return { status: sources.length ? 'found' : results.some(result => result.status === 'rejected') ? 'unavailable' : 'empty', sources }
}

async function researchMusicIntent(text, credentials, fetcher, signal, trace = []) {
  const skills = await loadStageSkills('research')
  trace.push({ stage: '需求研究', status: 'rules-loaded', skills: skillEvidence(skills) })
  const raw = await requestMusicJson({ credentials, prompt: skillPrompt(skills) + '\n' + buildIntentPrompt(text), stage: '需求研究', signal, fetcher, trace,
    validate: value => {
      if (!['script', 'brief', 'mixed'].includes(value.input_kind) || typeof value.intent !== 'string' || !Array.isArray(value.reference_queries)) throw new Error('需求结构不完整')
      return value
    } })
  const queries = (Array.isArray(raw.reference_queries) ? raw.reference_queries : []).slice(0, 3).map(query => ({ work: clean(query?.work), track: clean(query?.track), artist: clean(query?.artist) })).filter(query => query.work && query.artist)
  const plan = {
    input_kind: ['script', 'brief', 'mixed'].includes(raw.input_kind) ? raw.input_kind : 'mixed', intent: clean(raw.intent),
    assumptions: (Array.isArray(raw.assumptions) ? raw.assumptions : []).map(clean).filter(Boolean).slice(0, 3),
    constraint_notes: (Array.isArray(raw.constraint_notes) ? raw.constraint_notes : []).map(clean).filter(Boolean).slice(0, 3),
  }
  return { plan, ...(await searchReferenceCatalog(queries, fetcher, signal)) }
}
module.exports = { buildIntentPrompt, searchReferenceCatalog, researchMusicIntent, referenceUrl }
