import { EventEmitter } from 'node:events'
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { setUiTextLocale } from '../i18n/uiText'
import { installTextEditMenu } from './textEditMenu'

const { build, popup } = vi.hoisted(() => {
  const popup = vi.fn()
  return { popup, build: vi.fn((_items: MenuItemConstructorOptions[]) => ({ popup })) }
})
vi.mock('electron', () => ({ Menu: { buildFromTemplate: build } }))

afterEach(() => {
  vi.clearAllMocks()
  setUiTextLocale('zh-CN')
})

function setup() {
  const contents = Object.assign(new EventEmitter(), { mainFrame: {} })
  const window = { webContents: contents } as unknown as BrowserWindow
  installTextEditMenu(window)
  const event = { preventDefault: vi.fn() }
  const field = {
    frame: contents.mainFrame, isEditable: true, formControlType: 'text-area', x: 120, y: 42,
    editFlags: { canUndo: false, canRedo: false, canCut: false, canCopy: false, canPaste: true, canDelete: false, canSelectAll: false },
  }
  const open = (changes: Partial<typeof field> = {}) => contents.emit('context-menu', event, { ...field, ...changes })
  return { open, field, window, event }
}

it('uses the edit state of the clicked input and the current interface language on each open', () => {
  const { open, field, window } = setup()
  open()
  expect(popup).toHaveBeenCalledWith({ window, x: field.x, y: field.y })
  const commands = () => build.mock.lastCall![0].filter(item => item.role)
  expect(commands().map(item => item.label)).toEqual(['撤销', '重做', '剪切', '复制', '粘贴', '删除', '全选'])
  expect(commands().filter(item => item.enabled).map(item => item.role)).toEqual(['paste'])

  setUiTextLocale('en')
  open({ editFlags: { ...field.editFlags, canCopy: true, canCut: true, canDelete: true, canUndo: true, canSelectAll: true, canPaste: false } })
  expect(commands().filter(item => item.enabled).map(item => item.label)).toEqual(['Undo', 'Cut', 'Copy', 'Delete', 'Select All'])
})

it('leaves the transcript, canvas, custom editors and embedded pages to their own menus', () => {
  const { open, event } = setup()
  open({ isEditable: false })
  open({ formControlType: 'none' })
  open({ frame: {} })
  expect(event.preventDefault).not.toHaveBeenCalled()
  expect(build).not.toHaveBeenCalled()
})
