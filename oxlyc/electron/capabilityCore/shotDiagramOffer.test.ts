import { expect, it } from 'vitest'
import { isUnrequestedDiagramOffer } from './shotDiagramOffer'

const yes = {label:'建好节点和连线',value:'预建站位图和调度图节点，填好提示词，预连图片。'}
const no = {label:'暂不需要',value:'保留视频草稿。'}
const question = '视频草稿已建好。要预建站位图和调度图节点吗？'

it('recognizes a legacy two-way video add-on in either order', () => {
  expect(isUnrequestedDiagramOffer('新建视频草稿', question, [yes,no])).toBe(true)
  expect(isUnrequestedDiagramOffer('新建视频草稿', '是否为视频添加人物站位图？', [no,yes])).toBe(true)
})

it.each([
  '视频写好后询问我是否需要站位图',
  '给本镜画站位图，先让我确认',
  '关于“继续做什么？”：为视频预建站位图和调度图节点，我自己出图。',
])('honors explicit diagram requests and deliberate requests for a choice (%#)', request=>{
  expect(isUnrequestedDiagramOffer(request,question,[yes,no])).toBe(false)
})

it('keeps other questions, including changes to existing work, costs and image model selection',()=>{
  const request = '新建视频草稿'
  expect(isUnrequestedDiagramOffer(request,'是否覆盖原站位图？',[yes,no])).toBe(false)
  expect(isUnrequestedDiagramOffer(request,question,[{...yes, value:yes.value+'付费生成。'},no])).toBe(false)
  expect(isUnrequestedDiagramOffer(request,question,[yes,no,{label:'只看方案',value:'只看方案'}])).toBe(false)
  expect(isUnrequestedDiagramOffer(request,'站位图用哪个模型？',[{label:'模型 A', value:'选择 A'},no])).toBe(false)
  expect(isUnrequestedDiagramOffer(request,'要为视频添加首帧图吗？',[yes,no])).toBe(false)
})
