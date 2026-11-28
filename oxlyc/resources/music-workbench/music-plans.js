const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

function createMusicPlans(root) {
  const directory = path.join(root, 'music-plans'), deleted = new Set()
  const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id)
  const filename = id => {
    if (!validId(id)) throw new Error('无效的配乐方案。')
    return path.join(directory, `${id}.json`)
  }
  function write(file, data) {
    fs.mkdirSync(directory, { recursive: true })
    const temporary = `${file}.${randomUUID()}.tmp`
    try { fs.writeFileSync(temporary, JSON.stringify(data), 'utf8'); fs.renameSync(temporary, file) }
    finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
  }
  function read(id) {
    const record = JSON.parse(fs.readFileSync(filename(id), 'utf8'))
    if (record.version !== 1 || record.id !== id || typeof record.input?.script !== 'string' ||
      !Number.isFinite(Date.parse(record.createdAt)) || record.analysis?.concept_options?.length !== 3 ||
      record.analysis.concept_options.some(item => typeof item.generation_prompt !== 'string' || typeof item.original_generation_prompt !== 'string') ||
      (record.approvedId && !record.analysis.concept_options.some(item => item.id === record.approvedId))) throw new Error('这条配乐方案无法读取，原文件已保留。')
    return record
  }
  function save(record) {
    if (deleted.has(record.id)) throw new Error('这条配乐方案已删除。')
    const file = filename(record.id)
    // Persist only the user-owned plan, never credentials or request objects.
    const value = { version: 1, id: record.id, createdAt: record.createdAt, updatedAt: new Date().toISOString(),
      input: { script: record.input.script, targetDurationSeconds: record.input.targetDurationSeconds, inputMode: record.input.inputMode },
      analysis: record.analysis, approvedId: record.approvedId || null, trace: record.trace || [] }
    write(file, value)
    return value
  }
  function activate(id) { read(id); write(path.join(directory, 'state.json'), { activeId: id }) }
  function list() {
    let names
    try { names = fs.readdirSync(directory) } catch (error) { if (error.code === 'ENOENT') return { entries: [], activeId: '', unreadable: 0 }; throw error }
    const entries = []; let unreadable = 0
    for (const name of names) {
      if (!name.endsWith('.json') || !validId(name.slice(0, -5))) continue
      try {
        const record = read(name.slice(0, -5))
        entries.push({ id: record.id, title: record.analysis.title, createdAt: record.createdAt,
          brief: record.input.script.slice(0, 160), approvedId: record.approvedId,
          directions: record.analysis.concept_options.map(item => ({ id: item.id, name: item.name })) })
      } catch { unreadable++ }
    }
    entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    let activeId = ''
    try { activeId = JSON.parse(fs.readFileSync(path.join(directory, 'state.json'), 'utf8')).activeId } catch { /* No active plan yet. */ }
    return { entries, unreadable, activeId: entries.some(item => item.id === activeId) ? activeId : '' }
  }
  function remove(id) {
    try { fs.unlinkSync(filename(id)) } catch (error) { if (error.code !== 'ENOENT') throw error }
    deleted.add(id)
  }
  return { read, save, activate, list, remove }
}
module.exports = { createMusicPlans }
