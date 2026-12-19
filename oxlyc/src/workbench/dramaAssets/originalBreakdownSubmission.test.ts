import { describe, expect, it, vi } from 'vitest'
import { activeProfile, catalogPrompt, parseBreakdownReply } from './originalBreakdown'

const { submit, grant } = vi.hoisted(() => ({ submit: vi.fn(), grant: vi.fn(async () => 'grant-test') }))
vi.mock('../api/taskApi', () => ({ mintSpendGrant: grant }))
vi.mock('../generationCanvas/runner/catalogTaskActions', () => ({ runCatalogGenerationTask: submit }))

describe('剧本分段拆解', () => {
  const model = { value: 'test-text', label: '文本模型', vendor: 'test' }
  const materials = { name: '拆解', version: '1', sha256: 'a'.repeat(64), instructions: '', references: [] }

  it('sends the reference image to the selected model and accepts fenced JSON', async () => {
    const image = {
      kind: 'image' as const, id: 'paper', url: 'oxlyc-local://asset/P1/look.png', contentType: 'image/png', fileName: 'look.png',
    }
    const prompt = '1-1 林岚递出红车票。'
    submit.mockResolvedValueOnce({ text: '```json\n{"rows":[]}\n```' })
    const reply = await catalogPrompt(prompt, 'P1', model, [image])
    expect(parseBreakdownReply(reply)).toEqual({ rows: [] })
    const [node, options] = submit.mock.calls.at(-1)!
    expect(grant).toHaveBeenCalledWith([node.id])
    expect(node).toMatchObject({ kind: 'text', prompt, meta: { modelKey: model.value, modelVendor: model.vendor } })
    expect(options).toMatchObject({
      grantId: 'grant-test', requireSelectedVendor: true, origin: { projectId: 'P1' }, references: { referenceImages: [image.url] },
    })
  })

  it('does not request a grant or submit a cancelled segment', async () => {
    grant.mockClear()
    submit.mockClear()
    await expect(catalogPrompt('已取消', 'P1', model, [], undefined, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(grant).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('rejects incomplete model output before merging', () => {
    expect(() => parseBreakdownReply('{"assets":')).toThrow('完整的工作稿 JSON')
  })

  it('identifies the chosen writing skill and rejects an invalid fingerprint', async () => {
    const selectedPromptSkill = { name: '杂志人物', fingerprint: 'f'.repeat(64), promptSkillId: 'user:portrait' }
    await expect(activeProfile(materials, '')).resolves.toEqual({
      mode: 'builtin', source: 'prompt-skill', fingerprint: '', promptSkillId: '',
    })
    await expect(activeProfile({ ...materials, selectedPromptSkill }, '')).resolves.toEqual({
      mode: 'external', source: selectedPromptSkill.name, fingerprint: selectedPromptSkill.fingerprint, promptSkillId: 'user:portrait',
    })
    await expect(activeProfile({ ...materials, selectedPromptSkill: { ...selectedPromptSkill, fingerprint: '' } }, ''))
      .rejects.toThrow('指纹无效')
  })
})
