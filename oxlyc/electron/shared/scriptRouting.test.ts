import { describe, expect, it } from 'vitest'
import { routeScriptDrafts, scriptRoutingSchema, type ScriptRouting } from './scriptRouting'

const route: ScriptRouting = { kind: 'video', targets: [{ code: '2-1', id: 'canvas-shirt' }, { code: '2-2', id: 'canvas-hall' }] }
const draft = { kind: 'video', key: 'script:2-1:1', title: '02-01 · 开场', prompt: '1-2 不是场号\n@克莱尔\n保持 Skill 的格式' }
function place(scene: string, data = draft) {
  const params = { request: { action: 'place', scene, drafts: [data] } }
  routeScriptDrafts(route, 'canvas.scene', params)
  return params
}

describe('剧本分场交付', () => {
  it('场号只指向本轮对应的画布 ID，重试与改名均不解析正文', () => {
    expect(place('2-1')).toEqual(place('canvas-shirt'))
    expect(place('2-1').request).toMatchObject({ scene: 'canvas-shirt', drafts: [draft] })
    expect(() => scriptRoutingSchema.parse({ ...route, targets: [{ code: '正文', id: 'x' }] })).toThrow()
  })
  it('阻止写错场次、错误类型和绕过场次的批量添加，不干扰读取与便签', () => {
    expect(() => place('9-9')).toThrow('本次剧本')
    expect(() => place('2-2', { ...draft, key: 'script:2-2:1' })).toThrow('场号')
    expect(() => place('2-2', { ...draft, title: '无场号' })).toThrow('场号')
    expect(() => place('2-1', { ...draft, kind: 'image' })).toThrow('节点类型')
    expect(() => routeScriptDrafts(route, 'canvas.addNodes', { nodes: [draft] })).toThrow('分场')
    expect(() => routeScriptDrafts(route, 'canvas.addNodes', { nodes: [{ kind: 'text' }] })).not.toThrow()
    expect(() => routeScriptDrafts(route, 'canvas.scene', { request: { action: 'list', scene: '9-9' } })).not.toThrow()
  })
})
