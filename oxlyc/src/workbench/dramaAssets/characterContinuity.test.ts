import { expect, it } from 'vitest'
import { characterContinuity } from './characterContinuity'
import type { DramaAsset, DramaUsage } from './model'

const row: DramaUsage = { sceneId: '02', sceneName: '赛前', fragment: '进门', roleKey: 'coach', roleName: '教练', fit: '夹克', state: '无' }
function asset(category: DramaAsset['category'], name: string, usages: DramaUsage[]): DramaAsset {
  return { id: name, category, canonicalName: name, name, sourceName: name, subject: '', subjectId: '',
    variant: '', scope: '', prompt: '', sourcePrompt: '', isLead: false, archived: false, states: [], dependencies: [], usages }
}

it('omits unchanged appearances, public props and props from other people, fragments or outfits', () => {
  const look = asset('character', '教练', [row, { ...row, sceneId: '03', state: '无变化' }])
  const props = [{ roleKey: '' }, { roleKey: 'player' }, { fragment: '出门' }, { fit: '球衣' }]
    .map((change, i) => asset('prop', String(i), [{ ...row, ...change }]))
  expect(characterContinuity(look, props)).toEqual([])
})

it('groups an injury by appearance and shows a prop only where associated with this look', () => {
  const first = { ...row, state: '有｜左手缠绷带', quote: '教练右手拿着战术板。' }
  const later = { ...first, sceneId: '04', fragment: '' }
  const look = asset('character', '教练', [first, later])
  look.states = [{ label: '左手缠绷带', scenes: ['04'] }]
  expect(characterContinuity(look, [asset('prop', '战术板', [{ ...first }])])).toEqual([
    { label: '左手缠绷带', locations: [{ sceneId: '02', fragment: '进门' }, { sceneId: '04', fragment: '' }] },
    { label: '右手拿着战术板', locations: [{ sceneId: '02', fragment: '进门' }] },
  ])
})

it('uses an unambiguous first name and never assigns another worker’s pencil from a shared quote', () => {
  const u = { ...row, roleKey: 'JAMIE BROOK', roleName: 'JAMIE BROOK', quote: 'ALEX拿着铅笔。JAMIE把一份轮值表放到桌上。' }
  const look = asset('character', '主管', [u])
  const assets = [look, asset('prop', '铅笔', [u]), asset('prop', '轮值表', [u])]
  expect(characterContinuity(look, assets).map(x => x.label)).toEqual(['把一份轮值表放到桌上'])
  const other = { ...u, roleKey: 'guest', roleName: 'JAMIE LI' }
  expect(characterContinuity(look, [...assets, asset('character', '访客', [other])])).toEqual([])
})
