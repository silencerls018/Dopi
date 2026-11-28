import { describe, expect, it } from 'vitest'
import { crewAssetSourceScope } from './crewAssetSourceLinks'

describe('formal art source scope', () => {
  it('uses the declared root result and its context cuts, rather than a similarly named plan', () => {
    const plan = (cuts: string[]) => JSON.stringify({ schema: 'director-plan/v1', brief: { prompt_template: {
      contexts: [{ context_id: 'ctx_room', cut_ids: cuts }],
    } } })
    const events = [{ id: 'root:assignment', fromRoleId: 'film-director', content: '派工正文，不是正式结果' },
      { id: 'other:reply', fromRoleId: 'film-director', content: plan(['wrong']) },
      { id: 'root:reply', fromRoleId: 'film-director', content: plan(['cut_01', 'cut_02']) }]
    expect(crewAssetSourceScope('root_task_id: root\n', events)).toEqual({
      rootTaskId: 'root', contextCuts: { ctx_room: ['cut_01', 'cut_02'] },
    })
    expect(crewAssetSourceScope('同一场景的root', events)).toEqual({ rootTaskId: '', contextCuts: {} })
  })
})
