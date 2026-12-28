import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { getUiTextLocale, setUiTextLocale } from '../../../electron/i18n/uiText'
import type { DramaAsset } from './model'
import type { PromptReview } from './promptReviewCheckpoint'
import { PromptReviewList } from './PromptReviewList'

const asset: DramaAsset = {
  id: 'station', category: 'scene', name: '候车室', canonicalName: '候车室', sourceName: '候车室',
  prompt: '保留红色木椅', sourcePrompt: '候车室原稿', scope: '', subject: '', subjectId: '', variant: '',
  archived: false, isLead: false, dependencies: [], states: [], usages: [],
}

function review(changes: PromptReview['changed'], accepted: string[] = [], disabled = false) {
  return renderToStaticMarkup(<PromptReviewList changes={changes} accepted={new Set(accepted)}
    onChange={() => { throw new Error('Opening a review must not change the selection') }} disabled={disabled} />)
}

it('localizes comparison actions without rewriting either prompt', () => {
  const previous = getUiTextLocale()
  try {
    setUiTextLocale('en')
    const html = review([{ asset, prompt: '候车室，清晨。' }], [asset.id])
    expect(html).toContain('Overwrite 1 manual edit')
    expect(html).toContain('aria-label="Copy Current Prompt"')
    expect(html).toContain('aria-label="Enlarge New Prompt"')
    expect(html).toContain('保留红色木椅')
    expect(html).toContain('候车室，清晨。')
  } finally {
    setUiTextLocale(previous)
  }
})

it('opens a single comparison with the actual saved wording, reference edits and changes to each state', () => {
  const html = review([{
    asset: { ...asset, dependencies: [{ sourceId: 'ref', sourceName: '旧场景', editPrompt: '窗边放一盆花' }],
      statePrompts: [{ label: '夜间', prompt: '旧月光' }, { label: '白天', prompt: '斑驳日光' }] },
    prompt: '候车室，清晨。', negativePrompt: 'crowds', editPrompt: '移除窗边的盆栽',
    statePrompts: [{ label: '夜间', prompt: '银色月光', editPrompt: '关灯' }],
  }])
  expect(html).toContain('aria-expanded="true"')
  expect(html).toContain('保留红色木椅')
  expect(html).not.toContain('候车室原稿')
  expect(html).toContain('候车室，清晨。\n\nNegative prompt: crowds')
  for (const text of ['窗边放一盆花', '移除窗边的盆栽', '夜间', '旧月光', '银色月光', '关灯', '斑驳日光', '应用后移除']) {
    expect(html).toContain(text)
  }
})

it('keeps batch text collapsed and distinguishes checked items from edited originals, including missing reference instructions', () => {
  const changes = [
    { asset, prompt: '第一条候选词' },
    { asset: { ...asset, id: 'ticket', name: '车票', category: 'prop' as const, prompt: '车票', sourcePrompt: '车票',
      dependencies: [{ sourceId: 'stub', sourceName: '票根', editPrompt: '' }] }, prompt: '第二条候选词' },
  ]
  const html = review(changes, ['ticket'])
  expect(html).toContain('仅选缺词（1）')
  expect(html).toContain('1 项已编辑，暂未选中')
  expect(html).toContain('aria-label="采纳 候车室"')
  expect(html).toContain('aria-label="查看对比 车票"')
  expect(html).not.toContain('候选词')
  const selected = review(changes, ['station', 'ticket'], true)
  expect(selected).toContain('将覆盖 1 项手动修改')
  expect(selected).toContain('取消全选')
  expect(selected.match(/<input[^>]*disabled/g)).toHaveLength(3)
})
