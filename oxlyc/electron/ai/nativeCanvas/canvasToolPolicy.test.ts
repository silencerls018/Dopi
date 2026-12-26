import { expect, it, vi } from 'vitest'
import { ASSET_PROMPT_REWRITE_TOOL, assetPromptRewriteTool } from '../../shared/assetPromptRewriteTool'
import { CANVAS_INTENT_TOOL } from '../../shared/canvasRequestIntent'
import { CANVAS_DELIVER_FILE_TOOL as deliver, CANVAS_PROCESS_VIDEO_TOOL as video } from '../../shared/assistantFiles'
import { WORKSPACE_TOOL as workspace } from '../../shared/canvasWorkspace'
import type { AssetFeedbackMode } from '../../shared/canvasAssetFeedback'
import { feedbackInstructionsFor } from './canvasToolPolicy'
import { withCanvasDirectory } from './canvasDirectory'

const edit = 'oxlyc_set_node_prompt'
const generate = 'oxlyc_generate'
const read = 'oxlyc_read_canvas'
const rewrite = ASSET_PROMPT_REWRITE_TOOL
const tools = [assetPromptRewriteTool, ...[read, edit, generate, CANVAS_INTENT_TOOL].map(name => ({ name, inputSchema: {} }))]

function turn(feedback?: AssetFeedbackMode, extra: string[] = []) {
  const callTool = vi.fn(async () => ({ content: [] }))
  const listTools = async () => [...tools, ...extra.map(name => ({ name, inputSchema: {} }))]
  const client = withCanvasDirectory({ listTools, callTool }, { feedback, argumentFormat: 'object-or-json' })
  return {
    callTool,
    async query(tool?: string) {
      const receipt = await client.callTool('oxlyc_canvas_directory', tool ? { tool } : {})
      expect(receipt.isError).not.toBe(true)
      return JSON.parse(receipt.content![0].text!)
    },
    run: (name: string, args: unknown = {}) => client.callTool('oxlyc_canvas_run', { name, arguments: args }),
  }
}

it.each(['prompt', 'directions', 'inspect', 'status', 'cardDraft', 'cardWrite', 'cardGenerate'] as const)(
  'matches visible tools and allowed operations for %s without changing ordinary turns', async mode => {
    const { run, query, callTool } = turn(mode)
    const names = (await query()).tools
    expect(names).toContain(read)
    expect(names).not.toContain(edit)
    expect(names.includes(generate)).toBe(mode === 'cardGenerate')
    expect(names.includes(CANVAS_INTENT_TOOL)).toBe(mode === 'cardWrite' || mode === 'cardGenerate')
    const properties = (await query(rewrite)).tools[0].inputSchema.properties
    const actions = mode === 'cardWrite' ? ['read_card', 'update_card']
      : mode.startsWith('card') ? ['read_card'] : ['read_card', 'read', 'material']
    expect(properties.action.enum).toEqual(actions)
    expect(properties.changes).toBeUndefined()
    expect(!!properties.edits).toBe(mode === 'cardWrite')
    expect((await run(edit)).isError).toBe(true)
    expect((await run(rewrite, '{"action":"submit"}')).isError).toBe(true)
    if (mode !== 'cardWrite') expect((await run(rewrite, { action: 'update_card' })).isError).toBe(true)
    if (mode !== 'cardGenerate') expect((await run(generate)).isError).toBe(true)
    expect(callTool).not.toHaveBeenCalled()
    for (const action of actions) await run(rewrite, { action })
    expect(callTool).toHaveBeenCalledTimes(actions.length)
    const ordinary = turn()
    expect((await ordinary.query()).tools).toContain(edit)
    expect((await ordinary.query(rewrite)).tools[0].inputSchema.properties.action.enum).toContain('submit')
    await ordinary.run(edit)
    expect(ordinary.callTool).toHaveBeenCalledWith(edit, {})
  })

it.each(['prompt', 'cardDraft'] as const)('uses a host file grant without exposing writes or video for %s', async mode => {
  const granted = turn(mode, [deliver, workspace, video])
  const instructions = feedbackInstructionsFor(mode, true, true)
  expect(instructions).toContain(deliver)
  expect(instructions).toContain(workspace)
  expect(instructions).not.toContain(video)
  const names = (await granted.query()).tools
  expect(names).toEqual(expect.arrayContaining([read, rewrite, deliver, workspace]))
  for (const name of [deliver, workspace]) await granted.run(name)
  for (const name of [video, generate, edit, CANVAS_INTENT_TOOL]) {
    expect(names).not.toContain(name)
    expect((await granted.run(name)).isError).toBe(true)
  }
  expect((await granted.run(rewrite, { action: 'update_card' })).isError).toBe(true)
  expect(granted.callTool).toHaveBeenCalledTimes(2)

  const ungranted = turn(mode, [workspace, video])
  expect(feedbackInstructionsFor(mode, false, true)).not.toContain(deliver)
  for (const name of [deliver, workspace, video]) expect((await ungranted.run(name)).isError).toBe(true)
  expect(ungranted.callTool).not.toHaveBeenCalled()
})

it.each(['history', 'status', 'inspect', 'directions', 'cardWrite', 'cardGenerate'] as const)(
  'does not extend the file exception to %s', async mode => {
    const { run, callTool } = turn(mode, [deliver, workspace, video])
    for (const name of [deliver, workspace, video]) expect((await run(name)).isError).toBe(true)
    expect(callTool).not.toHaveBeenCalled()
  })

it('never exposes a project operation, even through the normal directory relay', async () => {
  const { run, query, callTool } = turn('independent')
  expect((await query()).tools).toEqual([])
  for (const name of [read, edit, rewrite, generate, 'oxlyc_ask_user', CANVAS_INTENT_TOOL])
    expect((await run(name)).isError).toBe(true)
  expect(callTool).not.toHaveBeenCalled()
})

it('keeps conversation recall within provided messages', async () => {
  const { run, query, callTool } = turn('history')
  expect(await query()).toEqual({ topics: {}, tools: [] })
  expect((await run(read)).isError).toBe(true)
  expect(callTool).not.toHaveBeenCalled()
})
