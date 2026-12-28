import { afterEach, expect, it } from 'vitest'
import i18n from '../../i18n'
import { organizeMediaFile } from './organizeMediaFile'

const input = { projectId: 'p', relativePath: 'folder/original.mp4', title: 'new' }
const locked = { error: 'file-busy', operation: 'rename' } as const

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('shows a brief localized message when the file is open in Jianying', async () => {
  await expect(organizeMediaFile(async () => ({ ...locked, app: 'JianyingPro' }), input))
    .rejects.toMatchObject({ message: '剪映正在使用此文件，无法改名' })
})

it('distinguishes a move and avoids guessing an app', async () => {
  await expect(organizeMediaFile(async () => ({ ...locked, operation: 'move' }), input))
    .rejects.toMatchObject({ message: '文件正在使用，无法移动' })
  await i18n.changeLanguage('en')
  await expect(organizeMediaFile(async () => ({ ...locked, app: 'explorer' }), input))
    .rejects.toMatchObject({ message: 'Can’t rename. In use by File Explorer.' })
  await expect(organizeMediaFile(async () => ({ ...locked, operation: 'move' }), input))
    .rejects.toMatchObject({ message: 'Can’t move. File in use.' })
  await expect(organizeMediaFile(async () => ({ ...locked, app: 'JianyingPro' }), input))
    .rejects.toMatchObject({ message: 'Can’t rename. In use by Jianying Pro.' })
})

it('removes paths and Electron error text from older busy errors only', async () => {
  const busy = new Error("Error invoking remote method 'oxlyc:assets:organize': Error: EBUSY: resource busy or locked, rename 'folder/a.mp4' -> 'folder/b.mp4'")
  await expect(organizeMediaFile(async () => { throw busy }, input))
    .rejects.toMatchObject({ message: '文件正在使用，无法改名' })
  const denied = new Error('EACCES: permission denied')
  await expect(organizeMediaFile(async () => { throw denied }, input)).rejects.toBe(denied)
})

it('passes successful changes through unchanged', async () => {
  const updated = { key: 'id', title: 'new', relativePath: 'folder/new.mp4' }
  expect(await organizeMediaFile(async () => updated, input)).toBe(updated)
})
