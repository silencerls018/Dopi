import { expect, it } from 'vitest'
import { canvasRequestTarget } from './canvasAssistantQueue'
import { canvasImageRequest, explicitImageContinuation, isImageCorrection, mixedImagePublication } from './canvasImageRequest'

it.each(['把这张图加入资产库，然后帮我写一首诗', '这张图入库并改名为牡丹', '把第二张设为定稿，再重命名节点'])(
  'leaves a compound publication intact for %s', text => {
    expect(mixedImagePublication(text)).toBe(true)
    expect(canvasImageRequest(text)).toBeUndefined()
  })
it.each(['把这张图作为定稿', '把这张图放到资产库里，暂时不要定稿', '把分析清单写入资产库', '把提示词写入资产库', '解释如何把这张图入库'])(
  'does not report a deferred publication for %s', text => expect(mixedImagePublication(text)).toBe(false))

it.each(['可以啊，放到资产库里去吧，就这个了', '我的意思是把它放到资产库里，然后作为定稿', '这张定稿', '把这张图作为定稿', '设为定稿', '这张图就选为正式版'])(
  'identifies an explicit final selection in %s', input => expect(canvasImageRequest(input)).toBe('final'))
it.each(['把这张成图放到资产库里', '加入全剧资产库', '放到资产库里去吧', '把这张图放进全剧资产库，不要改原定稿', '这张图只加入候选，不要定稿', '我再重新说一遍，你仔细听好了。现在把生成这个图片放入到资产库里面去',
  '将这张图放入资产库', '把这张图加入候选', '把这张图片加入全剧资产库里作为候选图'])(
  'candidate only for %s', input => expect(canvasImageRequest(input)).toBe('candidate'))
it.each(['这张不要定稿', '候选图先不要入库', '你把图放到资产库里了吗？', '如果把这张图设为定稿会怎样', '把分析清单加入全剧资产库',
  '把拆解后的资产放入资产库', '生成一张图后帮我入库', '我没让你设为定稿', '不要放入资产库，先看候选图', '暂不入库',
  '比如，放进资产库作为定稿', '把这张分镜的提示词设为定稿', '把这张图设为定稿，算了', '怎么把这张图设为定稿',
  '这张入库了吗', '关于“请入库”：不要入库', '这张图要不要入库', '这张图先用作参考图', '这张图之前设为定稿了吗', '放到资产库里的图改成圆形',
  '把这个邀请函道具画一张图', '原话是“把这张图设为定稿”', '把这张图设为定稿？'])(
  'does not authorize library writes for %s', input => expect(canvasImageRequest(input)).toBeUndefined())
it('distinguishes a correction from a renewed generation request', () => {
  expect(isImageCorrection('颜色不要变啊，文字都是英文，我靠')).toBe(true)
  for (const text of ['3','现在不要生成','把颜色改成黄色','颜色不要变啊，文字都是英文，我靠','生成啊？','生成啊，先等一下']) {
    expect(explicitImageContinuation(text)).toBe(false)
  }
  expect(explicitImageContinuation('生成啊')).toBe(true)
})
it('persists only well-formed pointers with the user turn', () => {
  const task = { stage: 'generated', nodeId: 'n', resultId: 'r', sourceId: 's', cardId: 'x', cardName: 'A' }
  const normalize = (t: object) => canvasRequestTarget({ role: 'user', canvasRequest: { canvasId: 'c', task: t } }).canvasRequest?.task
  expect(normalize({ ...task, prompt: 'secret', script: 'ignored', permission: 'generate' })).toEqual(task)
  expect(normalize({ ...task, resultId: '' })).toBeUndefined()
  expect(normalize({ ...task, stage: 'unknown' })).toBeUndefined()
  const review = { stage: 'reviewImage', nodeId: 'n', resultId: 'r', questionId: 'q' }
  const target = { cardId: 'x', cardName: 'A', selectedKey: 'v1', provisionalKey: null }
  expect(normalize({ ...review, reviewTarget: { ...target, prompt: 'not a pointer' } })).toEqual({ ...review, reviewTarget: target })
  expect(normalize({ ...review, reviewTarget: { ...target, selectedKey: undefined } })).toEqual(review)
  expect(normalize({ ...task, reviewTarget: target })).toEqual(task)
})
