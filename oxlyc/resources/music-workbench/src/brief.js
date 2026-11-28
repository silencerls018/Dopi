function renderMusicResearch(analysis) {
  document.getElementById('summaryLabel').textContent = analysis.input_kind === 'script' ? '故事理解' : '需求理解'
  const notes = document.getElementById('briefNotes')
  notes.replaceChildren()
  for (const [label, entries] of [['理解与假设', analysis.assumptions], ['要求与取舍', analysis.constraint_notes]]) {
    if (!entries?.length) continue
    const line = document.createElement('p')
    const title = document.createElement('strong')
    title.textContent = `${label} · `
    line.append(title, document.createTextNode(entries.join('；')))
    notes.append(line)
  }
  notes.classList.toggle('hidden', !notes.childElementCount)
  const research = analysis.research
  const panel = document.getElementById('referenceResearch')
  panel.classList.toggle('hidden', !research)
  panel.open = false
  const container = document.getElementById('referenceSources')
  container.replaceChildren()
  if (!research) return
  const sources = research.sources || []
  document.getElementById('referenceSummary').textContent = sources.length ? `经典配乐参考 · ${sources.length} 条，查看来源与借鉴思路` : '经典配乐参考 · 本次未匹配到在线资料'
  document.getElementById('referenceNote').textContent = sources.length
    ? '曲目与专辑来自 Apple 公开音乐目录；借鉴思路是模型建议，未进行音频听辨或具体镜头核验。参考曲不作为可直接采用的素材。'
    : '在线目录暂不可用或没有匹配的录音。本次方向依据需求与通用音乐知识生成，没有已核验的经典曲目。'
  for (const source of sources) {
    const row = document.createElement('article')
    const link = document.createElement('button')
    link.type = 'button'
    link.className = 'reference-link'
    link.textContent = `${source.title} ↗`
    link.addEventListener('click', () => { void window.musicApp.openSource(source.url) })
    const metadata = document.createElement('small')
    metadata.textContent = `${source.artist} · ${source.album}`
    const idea = document.createElement('p')
    idea.textContent = source.application ? `借鉴思路：${source.application}` : '可打开来源了解这首配乐。'
    row.append(link, metadata, idea)
    container.append(row)
  }
}
/* exported renderMusicResearch */
