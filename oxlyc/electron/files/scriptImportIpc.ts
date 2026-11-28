import fs from 'node:fs'
import path from 'node:path'
import { dialog, ipcMain } from 'electron'
import { desktopT } from '../i18n'
import { SCRIPT_FILE_BYTES, SCRIPT_FILE_EXTENSIONS } from '../shared/scriptFiles'
import { extractScriptDocumentText } from './scriptDocumentText'

export function registerScriptImportIpc(): void {
  ipcMain.handle('oxlyc:script:extract', async (_event, name: unknown, bytes: unknown) => {
    if (typeof name !== 'string' || !(bytes instanceof ArrayBuffer) || bytes.byteLength > SCRIPT_FILE_BYTES)
      return { ok: false, error: '剧本文件无效或超过 32 MB。' }
    try { return { ok: true, text: await extractScriptDocumentText(Buffer.from(bytes), name) } }
    catch (e) { return { ok: false, error: e instanceof Error ? e.message : desktopT('scriptImport.readFailed') } }
  })
  ipcMain.handle('oxlyc:script:import', async () => {
    const result = await dialog.showOpenDialog({
      title: desktopT('scriptImport.title'),
      properties: ['openFile'],
      filters: [
        { name: desktopT('scriptImport.documentFilter'), extensions: SCRIPT_FILE_EXTENSIONS },
        { name: desktopT('scriptImport.allFilesFilter'), extensions: ['*'] },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return { ok: true, canceled: true }
    const filePath = result.filePaths[0]
    const fileName = path.basename(filePath)
    try {
      if ((await fs.promises.stat(filePath)).size > SCRIPT_FILE_BYTES) throw new Error('剧本文件超过 32 MB，请分卷导入。')
      const text = await extractScriptDocumentText(await fs.promises.readFile(filePath), fileName)
      return { ok: true, canceled: false, fileName, text }
    } catch (e) { return { ok: false, canceled: false, error: e instanceof Error ? e.message : desktopT('scriptImport.readFailed') } }
  })
}
