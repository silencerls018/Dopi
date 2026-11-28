import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { nextWorkbenchEditorFontScale } from './workbenchEditorFontScale'

function source(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8')
}

describe('creation workbench editor sizing', () => {
  it('fills the available workspace instead of stopping at a fixed desktop width', () => {
    const workspace = source('./CreationWorkspace.tsx')
    expect(workspace).not.toContain('max-w-[900px]')
    expect(workspace).not.toContain('max-w-[1264px]')
    expect(workspace).toContain("'grid grid-cols-[minmax(0,1fr)_344px] gap-5'")
  })

  it('scales text with Alt + wheel within safe limits', () => {
    expect(nextWorkbenchEditorFontScale(1, -100)).toBe(1.1)
    expect(nextWorkbenchEditorFontScale(1, 100)).toBe(0.9)
    expect(nextWorkbenchEditorFontScale(2, -100)).toBe(2)
    expect(nextWorkbenchEditorFontScale(0.7, 100)).toBe(0.7)

    const editor = source('./WorkbenchEditor.tsx')
    const preference = source('./workbenchEditorFontScale.ts')
    expect(editor).toContain('if (!event.altKey) return')
    expect(editor).toContain("addEventListener('wheel', handleWheel, { passive: false })")
    expect(preference).toContain('oxlyc.workbench-editor.font-scale.v1')
  })
})
