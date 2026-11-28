import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultTimeline } from '../timeline/timelineMath'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultWorkbenchProjectPayload, type WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { releaseWorkbenchProjectRuntimeState } from './releaseWorkbenchProjectSession'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload, saveCurrentWorkbenchProject } from './workbenchProjectSession'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => null }))

afterEach(() => releaseWorkbenchProjectRuntimeState())

describe('legacy timeline persistence without the retired editor', () => {
  it('preserves media trims, framing, text transforms and playback position through save and reopen', async () => {
    const timeline = createDefaultTimeline()
    timeline.fps = 24
    timeline.scale = 1.75
    timeline.playheadFrame = 17
    timeline.tracks.forEach((track, index) => {
      track.clips = [{
        id: `clip-${track.type}`, sourceNodeId: `source-${index}`, type: track.type, label: `旧${track.label}`,
        startFrame: 12, endFrame: 60, frameCount: 96, offsetStartFrame: 24, offsetEndFrame: 24,
        url: `file:///old-project/${track.type}`, thumbnailUrl: `file:///old-project/${track.type}.jpg`,
        framing: { fit: 'cover', scale: 1.5, offsetX: 0.1, offsetY: -0.2 },
      }]
    })
    timeline.textClips = [{
      id: 'old-title', text: '保留旧字幕\n第二行', style: 'title', startFrame: 2, endFrame: 72,
      position: { x: 0.25, y: 0.75 }, scale: 1.2, rotation: 8, fontFamily: 'songti',
    }]
    restoreWorkbenchProjectPayload({ ...createDefaultWorkbenchProjectPayload(), timeline }, 'legacy-project')
    expect(useWorkbenchStore.getState().timeline).toEqual(timeline)

    const save = vi.fn(async (id, payload, name): Promise<WorkbenchProjectRecordV1> =>
      JSON.parse(JSON.stringify({ version: 1, id, name, createdAt: 1, updatedAt: 2, payload })))
    const saved = await saveCurrentWorkbenchProject('legacy-project', '旧工程', save)
    expect(save).toHaveBeenCalledOnce()
    expect(saved.payload.timeline).toEqual(timeline)

    releaseWorkbenchProjectRuntimeState()
    expect(useWorkbenchStore.getState().timeline).toEqual(createDefaultTimeline())
    restoreWorkbenchProjectPayload(saved.payload, saved.id)
    expect(readCurrentWorkbenchProjectPayload().timeline).toEqual(timeline)
  })
})
