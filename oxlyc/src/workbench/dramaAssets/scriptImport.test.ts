import { describe, expect, it, vi } from 'vitest'
import { breakDownScript } from './scriptImport'
import builtinPrompts from './rules/03-prompt-rules.md?raw'

const { submit, grant } = vi.hoisted(() => ({ submit: vi.fn(), grant: vi.fn(async () => 'grant-test') }))
const api = vi.hoisted(() => ({
  getWritingDefault: vi.fn(async (_id: string) => ''),
  bindWritingSkill: vi.fn(),
  readWritingSkillFile: vi.fn(),
  skillInfo: vi.fn(async () => ({ references: [] })),
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: api }) }))
vi.mock('../api/taskApi', () => ({ mintSpendGrant: grant }))
vi.mock('../generationCanvas/runner/catalogTaskActions', () => ({ runCatalogGenerationTask: submit }))

describe('剧本拆解入口', () => {
  const model = { value: 'test-text', label: '文本模型', vendor: 'test' }
  it('submits to the selected text model and reads fenced JSON into an import preview', async () => {
    submit.mockResolvedValueOnce({ text: '```json\n{"rows":[]}\n```' })
    expect(await breakDownScript('1-1 林岚递出红车票。', model, 'P1')).toEqual({ rows: [] })
    const [node, options] = submit.mock.calls.at(-1)!
    expect(node.kind).toBe('text')
    expect(node.prompt).toContain('1-1 林岚递出红车票。')
    expect(node.prompt).toContain('asset_versions')
    expect(options).toMatchObject({ grantId: 'grant-test', origin: { projectId: 'P1' } })
  })
  it('keeps only verbatim evidence from a whole-script model response', async () => {
    submit.mockResolvedValueOnce({ text: JSON.stringify({ source_check: { '01': [
      { quote: '她收起车票。', props: ['车票'] }, { quote: '镜头对准信封。', props: ['信封'] },
    ] } }) })
    const result = await breakDownScript('SC01 月台\n她收起车票。', model, 'P1')
    expect(result.source_check['01']).toEqual([{ quote: '她收起车票。', props: ['车票'] }])
  })
  it('keeps incomplete model output out of the project', async () => {
    submit.mockResolvedValueOnce({ text: '{"assets":' })
    await expect(breakDownScript('1-1 夜 外', model, 'P1')).rejects.toThrow('完整 JSON')
  })
  it('uses the project portrait Skill and its reference image and records the source on the generated draft', async () => {
    const rules = '定妆用单人半身肖像，取景到腰部。'
    const fingerprint = 'f'.repeat(64)
    api.getWritingDefault.mockResolvedValueOnce('user:portrait')
    const id = 'writing-bound:' + fingerprint
    api.bindWritingSkill.mockResolvedValueOnce({ id, name: '杂志人物', description: '人物定妆', fingerprint })
    api.readWritingSkillFile.mockResolvedValueOnce({ path: 'SKILL.md', text: rules + '请读 references/look.png。' })
      .mockResolvedValueOnce({ path: 'references/look.png', attachment: {
        kind: 'image', id: 'paper', url: 'oxlyc-local://asset/P1/look.png', contentType: 'image/png', fileName: 'look.png',
      } })
    submit.mockResolvedValueOnce({ text: JSON.stringify({ readSkillFile: 'references/look.png' }) })
    submit.mockResolvedValueOnce({ text: JSON.stringify({ meta: { title: '试镜' }, assets: { 人物资产: [['林岚', '01', '林岚的半身肖像。']] } }) })
    const raw = await breakDownScript('01 林岚试镜。', model, 'P1')
    const [node, options] = submit.mock.calls.at(-1)!
    expect(api.bindWritingSkill).toHaveBeenCalledWith('P1', 'user:portrait', undefined)
    expect(api.readWritingSkillFile.mock.calls).toEqual([['P1', id, 'SKILL.md', undefined], ['P1', id, 'references/look.png', undefined]])
    expect(submit.mock.calls.at(-2)![1].references.referenceImages).toEqual([])
    expect(node.prompt).toContain(rules)
    expect(node.prompt).not.toContain(builtinPrompts)
    expect(options.references.referenceImages).toEqual(['oxlyc-local://asset/P1/look.png'])
    expect(raw).toMatchObject({ meta: { title: '试镜', prompt_profile: { mode: 'external', source: '杂志人物', fingerprint, promptSkillId: 'user:portrait' } } })
  })
  it('records the built-in writer actually used, overriding any source IDs supplied in the reply', async () => {
    const invented = { mode: 'external', source: '别的写法', fingerprint: 'f'.repeat(64), promptSkillId: 'user:other' }
    submit.mockResolvedValueOnce({ text: JSON.stringify({ assets: { 人物资产: [['林岚', '01', '半身肖像。']] },
      meta: { prompt_profile: invented, asset_prompt_profiles: { 人物资产: { 林岚: invented } } } }) })
    const raw = await breakDownScript('01 林岚试镜。', model, 'P1')
    expect(raw.meta).toEqual({ prompt_profile: { mode: 'builtin', source: 'prompt-skill', fingerprint: '', promptSkillId: '' } })
  })
})
