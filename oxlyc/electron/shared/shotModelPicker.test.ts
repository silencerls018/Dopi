import { expect, it } from 'vitest'
import { sanitizeCanvasChatQuestion } from './canvasChat'
import { setShotBlockingModelChoice } from './shotBlockingModelChoice'
import { isShotModelSelectionFollowup, matchesShotModelVendor, readShotModelPicker, shotModelFilterFromMessage, shotModelSnapshotLimit } from './shotModelPicker'

const catalog = [{vendor:'libtv-live', vendorName:'LibTV'}, {vendor:'studio',vendorName:'创作平台'}, {vendor:'studio-plus',vendorName:'Studio Plus'}]

it('keeps a vendor restriction for the next all-models reply and recognizes requests to open the chooser', () => {
  const filter = shotModelFilterFromMessage('我都说了不要显示libtv的你怎么还是先呢显示别的模型', catalog)
  expect(filter).toEqual({excludeVendors:['libtv-live']})
  expect(shotModelFilterFromMessage('直接列出来所有', catalog, filter)).toEqual(filter)
  expect(shotModelFilterFromMessage('只要创作平台的模型', catalog, filter)).toEqual({includeVendors:['studio'], excludeVendors:['libtv-live']})
  expect(shotModelFilterFromMessage('只看 LIBTV', catalog, filter)).toEqual({includeVendors:['libtv-live']})
  expect(shotModelFilterFromMessage('不限供应商', catalog, filter)).toEqual({})
  for (const text of ['不要libtv的','让我选','直接列出来所有','按钮呢？','搞个下拉菜单','搞个下来菜单呢？','你最多显示5个按钮？？','我都说了不要显示libtv的你怎么还是先呢显示别的模型'])
    expect(isShotModelSelectionFollowup(text)).toBe(true)
  for (const unrelated of ['删除节点','不要画站位图，整理画布节点','不用参考图，生成普通视频','让我选角色'])
    expect(isShotModelSelectionFollowup(unrelated)).toBe(false)
  expect(matchesShotModelVendor('studio',filter)).toBe(true)
  expect(matchesShotModelVendor('libtv-live',filter)).toBe(false)
})

it('bounds special catalog snapshots without expanding generic messages or accepting fabricated option formats', () => {
  const picker = {phase:'edit' as const,includeVendors:['studio']}
  const options = Array.from({length:7},(_,i)=>({id:'model-'+i,label:'图'+i,
    value:setShotBlockingModelChoice('','edit',{vendor:'studio',modelKey:'model'+i,label:'图'+i})}))
  const later = {id:'later',label:'稍后选择',value:'这次先不做站位图。'}
  const question = {id:'q',prompt:'选模型',options:[...options,later]}
  expect(sanitizeCanvasChatQuestion(question)).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({...question,shotModelPicker:picker})).toMatchObject({shotModelPicker:picker,options:question.options})
  expect(sanitizeCanvasChatQuestion({...question,shotModelPicker:picker,options:[{...options[0],value:'生成'},later]})).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({...question,shotModelPicker:{phase:'initial'}})).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({...question,shotModelPicker:{...picker,excludeVendors:['studio']}})).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({...question,shotModelPicker:picker,options:Array(shotModelSnapshotLimit+2).fill(later)})).toBeUndefined()
  expect(readShotModelPicker({phase:'edit',includeVendors:Array(33).fill('x')})).toBeUndefined()
})
