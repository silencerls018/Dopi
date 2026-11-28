import { useEffect, useState } from 'react'
import { Button, host } from '@hermes/plugin-sdk'
import { confirm } from '@/store/confirm'
import { requestParent } from './parent-bridge'

/** Only the shipped defaults action is adapted; the editor remains upstream. */
export function BundledBotDefaults({ profile, disabled, onBusy, onRestored }: {
  profile: string; disabled: boolean; onBusy: (busy: boolean) => void; onRestored: () => void
}) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let active = true
    setAvailable(false)
    void requestParent('bots', { kind: 'defaults-available', profile }).then(result => {
      if (active) setAvailable((result as { available?: boolean }).available === true)
    }).catch(() => {})
    return () => { active = false }
  }, [profile])
  if (!available) return null
  const restore = async () => {
    if (!await confirm({ title: '恢复默认人格与技能',
      description: '将当前项目中这个 BOT 的人格和内置技能恢复到程序随附版本，覆盖这些内容的修改和未保存草稿。恢复前会备份；记忆、聊天、模型配置和已保存的创作状态保留。',
      confirmLabel: '恢复默认', cancelLabel: '取消', destructive: true })) return
    onBusy(true)
    try {
      const result = await requestParent('bots', { kind: 'restore-defaults', profile }) as { backupPath: string }
      host.notify({ kind: 'success', message: `默认人格与技能已恢复。新会话生效；原文件备份：${result.backupPath}` })
      onRestored()
    } catch (error) { host.notifyError(error, '恢复默认未完成') }
    finally { onBusy(false) }
  }
  return <Button disabled={disabled} variant="ghost" onClick={() => void restore()}>恢复默认</Button>
}
