const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

const clone = value => JSON.parse(JSON.stringify(value))
function createCreativeFavorites(root) {
  const file = path.join(root, 'music-creative-favorites.json')
  function list() {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (data.version !== 1 || !Array.isArray(data.items) || data.items.some(item =>
        !['direction', 'prompt'].includes(item.kind) || !item.id || !item.snapshot?.analysis?.concept_options?.some(option => option.id === item.directionId))) {
        throw new Error('invalid favorites')
      }
      return data.items
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw new Error('配乐方向与提示词收藏无法读取，原文件已保留。', { cause: error })
    }
  }
  function write(items) {
    fs.mkdirSync(root, { recursive: true })
    const temporary = `${file}.${randomUUID()}.tmp`
    try { fs.writeFileSync(temporary, JSON.stringify({ version: 1, items }), 'utf8'); fs.renameSync(temporary, file) }
    finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
  }
  function add(input, workflow) {
    if (!['direction', 'prompt'].includes(input?.kind)) throw new Error('请选择收藏类型。')
    const option = workflow.analysis.concept_options.find(item => item.id === input.directionId)
    if (!option) throw new Error('请选择有效的音乐方向。')
    const prompt = input.kind === 'prompt' ? input.prompt : option.generation_prompt
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4100) throw new Error('作曲提示词不能为空，且不能超过 4100 个字符。')
    const snapshot = clone({ input: { script: workflow.input.script, targetDurationSeconds: workflow.input.targetDurationSeconds,
      inputMode: workflow.input.inputMode }, analysis: workflow.analysis })
    const selected = snapshot.analysis.concept_options.find(item => item.id === input.directionId)
    selected.generation_prompt = prompt
    if (input.kind === 'prompt') {
      const duration = Number(input.durationSeconds)
      if (!Number.isInteger(duration) || duration < 3 || duration > 600) throw new Error('音乐时长应为 3–600 秒之间的整数。')
      snapshot.input.targetDurationSeconds = duration
      selected.force_instrumental = input.forceInstrumental !== false
    }
    // Keep a self-contained plan so deleting the original cannot orphan a favorite.
    const identity = { kind: input.kind, direction: selected, input: snapshot.input,
      forceInstrumental: selected.force_instrumental !== false }
    const id = createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 24)
    const items = list(), existing = items.find(item => item.id === id)
    if (existing) return existing
    const item = { id, kind: input.kind, title: selected.name || workflow.analysis.title || '配乐方向',
      directionId: input.directionId, createdAt: new Date().toISOString(), forceInstrumental: identity.forceInstrumental, snapshot }
    write([item, ...items]); return item
  }
  function get(id) {
    const item = list().find(value => value.id === id)
    if (!item) throw new Error('这条收藏已不存在。')
    return item
  }
  function remove(id) { write(list().filter(item => item.id !== id)) }
  return { list, get, add, remove }
}

function registerCreativeFavoriteActions({ ipcMain, store, resolveWorkflow, persist, emit }) {
  function handle(name, action) {
    ipcMain.handle(name, async (_event, input) => {
      try { return await action(input) }
      catch (error) { return { ok: false, error: error.message || '收藏操作失败。' } }
    })
  }
  handle('music:creative-favorites-list', () => ({ ok: true, items: store.list() }))
  handle('music:creative-favorites-add', input => {
    const independent = input?.kind === 'prompt' && input.standalone === true
    const workflow = independent ? { input: { script: '', inputMode: 'composition', targetDurationSeconds: Number(input.durationSeconds) },
      analysis: { title: '独立作曲提示词', concept_options: [{ id: 'composition', name: '独立作曲提示词',
        generation_prompt: input.prompt, force_instrumental: input.forceInstrumental !== false }] } } : resolveWorkflow(input?.workflowId)
    const item = store.add(independent ? { ...input, directionId: 'composition' } : input, workflow)
    emit(); return { ok: true, item }
  })
  handle('music:creative-favorites-remove', input => { store.remove(input?.id); emit(); return { ok: true } })
  handle('music:creative-favorites-use', input => {
    const item = store.get(input?.id), id = randomUUID(), snapshot = clone(item.snapshot)
    if (item.kind === 'prompt' && snapshot.input.inputMode === 'composition') return { ok: true, kind: 'prompt',
      composition: { prompt: snapshot.analysis.concept_options.find(option => option.id === item.directionId).generation_prompt,
        duration: snapshot.input.targetDurationSeconds }, forceInstrumental: item.forceInstrumental }
    const warning = persist({ id, createdAt: new Date().toISOString(), input: snapshot.input,
      analysis: { ...snapshot.analysis, workflowId: id }, approvedId: item.directionId, trace: [] })
    return { ok: true, planId: id, kind: item.kind, forceInstrumental: item.forceInstrumental, warning }
  })
}
module.exports = { createCreativeFavorites, registerCreativeFavoriteActions }
