import { describe, expect, it } from 'vitest'
import { summarizeAgentPlan, planNodeLayer, isRelayEdge } from './generationCanvas/components/agentPlanSummary'

describe('Phase C storyboard happy path', () => {
  describe('summarizeAgentPlan', () => {
    it('returns null when there is no create_canvas_nodes call', () => {
      const plan = summarizeAgentPlan([
        { toolCallId: 't1', toolName: 'read_canvas_state', args: {} },
      ])
      expect(plan).toBeNull()
    })

    it('returns null when create_canvas_nodes has no nodes', () => {
      const plan = summarizeAgentPlan([
        { toolCallId: 't1', toolName: 'create_canvas_nodes', args: { nodes: [] } },
      ])
      expect(plan).toBeNull()
    })

    it('aggregates create_canvas_nodes + connect_canvas_edges into a single plan', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'create-1',
          toolName: 'create_canvas_nodes',
          args: {
            summary: '6 镜片段',
            nodes: [
              { clientId: 'n1', kind: 'image', title: '开场', prompt: 'opening shot', position: { x: 160, y: 260 } },
              { clientId: 'n2', kind: 'image', title: '高潮', prompt: 'climax', position: { x: 500, y: 260 } },
            ],
          },
        },
        {
          toolCallId: 'connect-1',
          toolName: 'connect_canvas_edges',
          args: { edges: [{ sourceClientId: 'n1', targetClientId: 'n2' }] },
        },
      ])
      expect(plan).not.toBeNull()
      expect(plan!.summary).toBe('6 镜片段')
      expect(plan!.nodes).toHaveLength(2)
      expect(plan!.nodes[0].prompt).toBe('opening shot')
      expect(plan!.edges).toEqual([{ sourceClientId: 'n1', targetClientId: 'n2' }])
      expect(plan!.createCallId).toBe('create-1')
      expect(plan!.connectCallId).toBe('connect-1')
    })

    it('edges carried inside create_canvas_nodes fold into the same plan (atomic, no second approval)', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'create-1',
          toolName: 'create_canvas_nodes',
          args: {
            summary: '原子计划',
            nodes: [
              { clientId: 'n1', kind: 'image', title: '开场', prompt: 'p1' },
              { clientId: 'n2', kind: 'image', title: '收尾', prompt: 'p2' },
            ],
            edges: [{ sourceClientId: 'n1', targetClientId: 'n2' }],
          },
        },
      ])
      expect(plan!.edges).toEqual([{ sourceClientId: 'n1', targetClientId: 'n2' }])
      expect(plan!.connectCallId).toBeNull()
    })

    it('create-carried edges merge & dedupe with a trailing connect call (legacy traces)', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'create-1',
          toolName: 'create_canvas_nodes',
          args: {
            nodes: [
              { clientId: 'n1', kind: 'image', title: 'a', prompt: 'p1' },
              { clientId: 'n2', kind: 'image', title: 'b', prompt: 'p2' },
              { clientId: 'n3', kind: 'image', title: 'c', prompt: 'p3' },
            ],
            edges: [{ sourceClientId: 'n1', targetClientId: 'n2' }],
          },
        },
        {
          toolCallId: 'connect-1',
          toolName: 'connect_canvas_edges',
          args: {
            edges: [
              { sourceClientId: 'n1', targetClientId: 'n2' }, // 与 create 内重复 → 去重
              { sourceClientId: 'n2', targetClientId: 'n3' },
            ],
          },
        },
      ])
      expect(plan!.edges).toEqual([
        { sourceClientId: 'n1', targetClientId: 'n2' },
        { sourceClientId: 'n2', targetClientId: 'n3' },
      ])
      expect(plan!.connectCallId).toBe('connect-1')
    })

    it('synthesises a summary when the agent did not provide one', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'c',
          toolName: 'create_canvas_nodes',
          args: { nodes: [{ clientId: 'n1', kind: 'image', title: 't', prompt: 'p' }] },
        },
      ])
      expect(plan!.summary).toContain('1 个镜头')
      expect(plan!.connectCallId).toBeNull()
    })

    it('fills missing clientIds and titles with defaults', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'c',
          toolName: 'create_canvas_nodes',
          args: { nodes: [{ kind: 'image', prompt: 'p' }, { kind: 'image', prompt: 'q' }] },
        },
      ])
      expect(plan!.nodes[0].clientId).toBe('n1')
      expect(plan!.nodes[1].clientId).toBe('n2')
      expect(plan!.nodes[0].title).toMatch(/镜头 1/)
    })

    it('drops malformed edges so connect_count reflects only usable ones', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'c',
          toolName: 'create_canvas_nodes',
          args: { nodes: [{ clientId: 'n1', kind: 'image', title: 'a', prompt: 'a' }] },
        },
        {
          toolCallId: 'e',
          toolName: 'connect_canvas_edges',
          args: { edges: [{ sourceClientId: 'n1' }, { sourceClientId: 'n1', targetClientId: 'n2' }] },
        },
      ])
      expect(plan!.edges).toEqual([{ sourceClientId: 'n1', targetClientId: 'n2' }])
    })

    it('exposes createEdges with mode + keeps relay edges separable (T3 分组数据)', () => {
      const plan = summarizeAgentPlan([
        {
          toolCallId: 'c',
          toolName: 'create_canvas_nodes',
          args: {
            nodes: [
              { clientId: 'ref-c1', kind: 'character', title: '角色：男主', prompt: 'p' },
              { clientId: 'kf1', kind: 'image', title: '镜头 1', prompt: 'p' },
              { clientId: 'v1', kind: 'video', title: '镜头 1 视频', prompt: 'p' },
              { clientId: 'v2', kind: 'video', title: '镜头 2 视频', prompt: 'p' },
            ],
            edges: [
              { sourceClientId: 'ref-c1', targetClientId: 'kf1', mode: 'character_ref' },
              { sourceClientId: 'kf1', targetClientId: 'v1', mode: 'first_frame' },
              { sourceClientId: 'v1', targetClientId: 'v2', mode: 'first_frame' },
            ],
          },
        },
      ])
      // createEdges 保留 mode，供计划卡分组/接力识别
      expect(plan!.createEdges).toHaveLength(3)
      expect(plan!.createEdges[0].mode).toBe('character_ref')
    })
  })

  describe('planNodeLayer / isRelayEdge（T3 纯函数）', () => {
    it('层由 kind 推导：character/scene→reference, image→keyframe, video→video', () => {
      expect(planNodeLayer({ kind: 'character' })).toBe('reference')
      expect(planNodeLayer({ kind: 'scene' })).toBe('reference')
      expect(planNodeLayer({ kind: 'image' })).toBe('keyframe')
      expect(planNodeLayer({ kind: 'video' })).toBe('video')
      expect(planNodeLayer({ kind: 'text' })).toBeNull()
    })

    it('尾帧接力边 = video 源 + video 目标 + first_frame；其余非接力', () => {
      const kinds = new Map([['v1', 'video'], ['v2', 'video'], ['kf1', 'image']])
      expect(isRelayEdge({ sourceClientId: 'v1', targetClientId: 'v2', mode: 'first_frame' }, kinds)).toBe(true)
      // 关键帧→视频的 first_frame 不是接力（源是 image）
      expect(isRelayEdge({ sourceClientId: 'kf1', targetClientId: 'v1', mode: 'first_frame' }, kinds)).toBe(false)
      // video→video 但非 first_frame 也不是接力
      expect(isRelayEdge({ sourceClientId: 'v1', targetClientId: 'v2', mode: 'reference' }, kinds)).toBe(false)
    })
  })

})
