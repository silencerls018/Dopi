import React from 'react'
import type { NativeCanvasAgent } from '../agent/nativeCanvasClient'
import { NativeAccountNetworkSwitch } from '../../settings/NativeAccountNetworkSwitch'
import { AuthorSupport } from '../../../ui/support/AuthorSupport'

/** Setup is explicit: selecting an agent only probes it, never downloads or logs in. */
export function NativeCanvasConnectionHelp({ agent }: { agent: NativeCanvasAgent }): JSX.Element | null {
  if (agent === 'traedesktop') return <details className="canvas-assistant__connection-help">
    <summary>TRAE CN 安装与连接</summary>
    <p>使用本机 TRAE CN 桌面端的个人账号登录，不需要企业 CLI。连接时会启动专用的画布工作窗口。</p>
    <p>请先在 TRAE CN 完成登录，再刷新连接。网络与代理沿用 TRAE CN 自身设置。</p>
    <AuthorSupport context="connection" className="mt-2" />
  </details>
  if (agent !== 'trae' && agent !== 'minimax') return null
  const trae = agent === 'trae'
  const name = trae ? 'TRAE' : 'MiniMax Code'
  return <details className="canvas-assistant__connection-help">
    <summary>{name} 安装与连接</summary>
    <p>{trae ? '此入口使用 TRAE 企业 CLI 2.0，需要企业旗舰版账号；TRAE CN 桌面端与 CLI 需分别安装。'
      : '需要单独安装官方 mcode CLI，并完成 MiniMax 账号登录；桌面端已登录不代表 CLI 已就绪。'}</p>
    <p><a href={trae ? 'https://docs.trae.cn/cli_get-started-with-trae-cli-2' : 'https://code.minimax.io/docs/cli/quick-start'} target="_blank" rel="noreferrer">查看官方安装与登录说明</a></p>
    <p>安装后在终端运行 <code>{trae ? 'traecli' : 'mcode login'}</code> 完成登录，然后刷新连接。</p>
    <NativeAccountNetworkSwitch key={agent} provider={agent} name={name} />
    <AuthorSupport context="connection" className="mt-2" />
  </details>
}
