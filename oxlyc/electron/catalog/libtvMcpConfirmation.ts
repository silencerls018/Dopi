import { dialog } from 'electron'
import { getLibtvMcpTools } from './libtvMcpAuth'
import { desktopT } from '../i18n'

/** Preserve the application's human confirmation for remote generation and other mutations. */
export async function confirmLibtvMcpToolCall(name: string, args: unknown, signal: AbortSignal): Promise<boolean> {
  let tool = (await getLibtvMcpTools()).find(entry => entry.name === name)
  if (!tool) tool = (await getLibtvMcpTools(true)).find(entry => entry.name === name)
  if (!tool || signal.aborted) return false
  if (tool.annotations?.readOnlyHint === true) return true
  const result = await dialog.showMessageBox({
    type: 'question', title: 'LibTV MCP',
    message: desktopT('libtv.mcpConfirmMessage', { tool: tool.title || tool.name }),
    detail: desktopT('libtv.mcpConfirmDetail') + '\n\n' + JSON.stringify(args ?? {}, null, 2).slice(0, 6000),
    buttons: [desktopT('common.cancel'), desktopT('libtv.mcpConfirmRun')], defaultId: 0, cancelId: 0,
    signal,
  })
  return result.response === 1 && !signal.aborted
}
