import { describe, expect, it } from 'vitest'
import {
  createDirectorPromptArchiveEntry,
  editableDirectorPrompt,
  FULL_DOCUMENT_SCENE_CODE,
  formatDirectorPromptForEditing,
  latestDirectorPromptArchiveForScene,
  resolveDirectorPromptScene,
  upsertDirectorPromptArchive,
  directorPromptArchiveEntrySchema,
  directorPromptArchiveVariants,
} from './directorPromptArchive'
import { parseScriptScenes } from './scriptOutline'
import type { FinalVideoPromptsPayload } from './directorPromptCanvasDelivery'
import { plannedVideoFixture } from '../../../electron/kanban/videoUnitPlanningFixtures'

const payload: FinalVideoPromptsPayload = {
  schema: 'final-video-prompts/v2',
  script_title: '测试片',
  first_actor: '甲',
  shots: [{ shot_id: 'CUT-01', duration_seconds: 3, audible_speaker: '' }],
  variants: {
    '15s': [{ unit_id: '15-1', shot_ids: ['CUT-01'], duration_seconds: 3, audible_speaker: '', prompt: '十五秒提示词' }],
    '30s': [{ unit_id: '30-1', shot_ids: ['CUT-01'], duration_seconds: 3, audible_speaker: '', prompt: '三十秒提示词' }],
  },
  staging_assets: [],
}

describe('directorPromptArchive', () => {
  const scenes = parseScriptScenes('1-1 日 外 街道\n动作。\n1-2 夜 内 房间\n对白。')

  it('preserves every speaking character when archiving a combined generation unit', () => {
    const entry = createDirectorPromptArchiveEntry({ event: { id: 'planned', at: 10 }, taskId: 'planned', scene: scenes[0], payload: plannedVideoFixture() })
    expect(entry.variants['30s']).toHaveLength(2)
    expect(entry.variants['30s'][0].audibleSpeakers).toEqual(['阿强', '阿珍'])
    expect(entry.variants['30s'][0].audibleSpeaker).toBe('阿强、阿珍')
  })

  it('prefers an explicit scene marker in the durable task body', () => {
    expect(resolveDirectorPromptScene({ title: '最终提示词', taskBody: 'scene_code: 1-2' }, scenes)?.code).toBe('1-2')
  })

  it('uses a matching active scene canvas but never guesses among multiple scenes', () => {
    expect(resolveDirectorPromptScene({ title: '最终提示词' }, scenes, '1-1')?.code).toBe('1-1')
    expect(resolveDirectorPromptScene({ title: '最终提示词' }, scenes, '')).toBeNull()
  })

  it('safely falls back when the script contains exactly one scene', () => {
    const one = parseScriptScenes('1-1 日 外 街道\n动作。')
    expect(resolveDirectorPromptScene({ title: '最终提示词' }, one)?.code).toBe('1-1')
  })

  it('archives an unnumbered one-line script under the full document instead of dropping it', () => {
    const scene = resolveDirectorPromptScene({ title: '最终提示词' }, parseScriptScenes('小林站在窗边，说他不回来了。'))
    expect(scene).toMatchObject({ id: 'scene-full-document', code: FULL_DOCUMENT_SCENE_CODE, title: '全文' })
    const entry = createDirectorPromptArchiveEntry({
      event: { id: 'full:reply', at: 10 }, taskId: 'full', scene: scene!, payload,
    })
    expect(latestDirectorPromptArchiveForScene([entry], FULL_DOCUMENT_SCENE_CODE)?.id).toBe('full:reply')
  })

  it('archives both versions and is idempotent per completed event', () => {
    const entry = createDirectorPromptArchiveEntry({
      event: { id: 'task-1:reply', at: 10 }, taskId: 'task-1', scene: scenes[0], payload,
    })
    const once = upsertDirectorPromptArchive([], entry)
    const twice = upsertDirectorPromptArchive(once, entry)
    expect(twice).toBe(once)
    expect(twice[0].variants['15s'][0].prompt).toBe('十五秒提示词')
    expect(twice[0].variants['30s'][0].prompt).toBe('三十秒提示词')
  })
  it.each([15,45])('archives and reloads only the selected %s-second version with edits intact',target=>{
    const selected:FinalVideoPromptsPayload={...payload,schema:'final-video-prompts/v3',target_duration_seconds:target,
      variants:{[`${target}s`]:payload.variants['30s']}}
    const entry=createDirectorPromptArchiveEntry({event:{id:`selected-${target}`,at:10},taskId:'selected',scene:scenes[0],payload:selected})
    const key=`${target}s`
    expect(directorPromptArchiveVariants(entry)).toEqual([key])
    expect(entry.targetDurationSeconds).toBe(target)
    entry.variants[key][0].editedPrompt='保留用户修改'
    const loaded=directorPromptArchiveEntrySchema.parse(JSON.parse(JSON.stringify(entry)))
    expect(Object.keys(loaded.variants)).toEqual([key])
    const projected=createDirectorPromptArchiveEntry({event:{id:entry.id,at:10},taskId:'selected',scene:scenes[0],payload:selected})
    expect(upsertDirectorPromptArchive([loaded],projected)[0].variants[key][0].editedPrompt).toBe('保留用户修改')
  })
  it('reloads historical dual archives and retains both sets of saved prose',()=>{
    const entry=createDirectorPromptArchiveEntry({event:{id:'history',at:10},taskId:'history',scene:scenes[0],payload})
    const loaded=directorPromptArchiveEntrySchema.parse(JSON.parse(JSON.stringify(entry)))
    expect(directorPromptArchiveVariants(loaded)).toEqual(['15s','30s'])
    expect(loaded.variants['15s'][0].prompt).toBe('十五秒提示词')
    expect(loaded.variants['30s'][0].prompt).toBe('三十秒提示词')
  })

  it('keeps ordinary prose unchanged when no canonical video heading exists', () => {
    expect(formatDirectorPromptForEditing('第一段\n第二段\n\n第三段')).toBe('第一段\n第二段\n\n第三段')
  })

  it('keeps a user edit when the same completed task is projected again', () => {
    const entry = createDirectorPromptArchiveEntry({
      event: { id: 'task-1:reply', at: 10 }, taskId: 'task-1', scene: scenes[0], payload,
    })
    const edited = [{ ...entry, variants: {
      ...entry.variants,
      '15s': [{ ...entry.variants['15s'][0], editedPrompt: '用户修改稿' }],
    } }]
    const merged = upsertDirectorPromptArchive(edited, entry)
    expect(merged).toBe(edited)
    expect(editableDirectorPrompt(merged[0].variants['15s'][0])).toBe('用户修改稿')
  })

  it('selects the latest successful package for a scene', () => {
    const older = createDirectorPromptArchiveEntry({
      event: { id: 'old:reply', at: 10 }, taskId: 'old', scene: scenes[0], payload,
    })
    const newer = { ...older, id: 'new:reply', taskId: 'new', completedAt: 20 }
    expect(latestDirectorPromptArchiveForScene([newer, older], '1-1')?.id).toBe('new:reply')
  })
})
