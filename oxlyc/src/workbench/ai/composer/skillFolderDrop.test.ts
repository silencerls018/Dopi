import { describe, expect, it, vi } from 'vitest'
import { droppedChatFiles, isSkillFolderDrop } from './skillFolderDrop'

function item(file: File | null, folder = false) {
  return { kind: 'file', getAsFile: vi.fn(() => file), webkitGetAsEntry: () => ({ isDirectory: folder }) }
}

describe('composer file transfer', () => {
  it('uses the FileList once, including independent files with identical names and sizes', () => {
    const a = new File(['one'], '脚本.txt')
    const b = new File(['two'], '脚本.txt')
    const entries = [item(a), item(b)]
    const files = [a, b]
    const result = droppedChatFiles({ files, items: entries } as unknown as DataTransfer)
    files.length = 0
    expect(result).toHaveLength(2)
    expect(result[0]).toBe(a)
    expect(result[1]).toBe(b)
    for (const entry of entries) expect(entry.getAsFile).not.toHaveBeenCalled()
  })

  it('uses file items when the list is empty and keeps folder markers aligned across null items and text', () => {
    const folder = new File([], '镜头 Skill')
    const doc = new File(['内容'], '说明书')
    const items = [{ kind: 'string' }, item(null), item(folder, true), item(doc)]
    const result = droppedChatFiles({ files: [], items } as unknown as DataTransfer)
    expect(result).toEqual([folder, doc])
    expect(isSkillFolderDrop(result[0])).toBe(true)
    expect(isSkillFolderDrop(result[1])).toBe(false)
  })
})
