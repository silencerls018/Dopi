function registerMusicPlanActions({ ipcMain, store, workflows, loadSkills }) {
  function resolveWorkflow(id) {
    let workflow = workflows.get(id)
    if (!workflow) { workflow = store.read(id); workflows.set(id, workflow) }
    return workflow
  }
  function persist(workflow) {
    store.save(workflow); workflows.set(workflow.id, workflow)
    try { store.activate(workflow.id) }
    catch { return '方案已保存，但下次可能需要从“方案记录”手动打开。' }
    return ''
  }
  function handle(name, action) {
    ipcMain.handle(name, async (_event, input) => {
      try { return await action(input) }
      catch (error) { return { ok: false, removed: error.code === 'ENOENT', error: error.message || '方案操作失败，请重试。' } }
    })
  }
  handle('music:plans-list', () => ({ ok: true, ...store.list() }))
  handle('music:plan-restore', async id => {
    const record = store.read(id)
    workflows.set(id, record); store.activate(id)
    return { ok: true, record, skills: await loadSkills() }
  })
  handle('music:plan-save', id => { const warning = persist(resolveWorkflow(id)); return { ok: true, ...(warning ? { warning } : {}) } })
  handle('music:approve-direction', input => {
    const workflow = resolveWorkflow(input?.workflowId)
    if (!workflow.analysis.concept_options.some(item => item.id === input.directionId)) throw new Error('请选择有效的音乐方向。')
    const next = { ...workflow, approvedId: input.directionId }
    const warning = persist(next)
    return { ok: true, ...(warning ? { warning } : {}) }
  })
  handle('music:plan-prompt', input => {
    const workflow = resolveWorkflow(input?.workflowId)
    if (typeof input.prompt !== 'string' || input.prompt.length > 4100) throw new Error('作曲提示词不能超过 4100 个字符。')
    if (!workflow.analysis.concept_options.some(item => item.id === input.directionId)) throw new Error('请选择有效的音乐方向。')
    const analysis = { ...workflow.analysis, concept_options: workflow.analysis.concept_options.map(item => item.id === input.directionId ? { ...item, generation_prompt: input.prompt } : item) }
    const next = { ...workflow, analysis }
    const warning = persist(next)
    return { ok: true, ...(warning ? { warning } : {}) }
  })
  handle('music:plan-delete', id => { store.remove(id); workflows.delete(id); return { ok: true } })
  return { resolveWorkflow, persist }
}
module.exports = { registerMusicPlanActions }
