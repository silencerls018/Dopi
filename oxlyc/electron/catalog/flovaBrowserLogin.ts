import { stripVTControlCharacters } from 'node:util'
import { spawnFlovaLogin } from './flovaLoginProcess'
import { cliRecord as rec } from './mediaCliContract'
import { safeMediaCliError } from './mediaCliProcess'

const authorizationHosts = new Set(['flova.ai', 'www.flova.ai', 'app.flova.ai', 'flova.tv', 'www.flova.tv'])

/** Flova 0.0.15 treats any non-terminal stdin as a token, including an empty pipe. */
export function runFlovaBrowserLogin(binary: string, options: {
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs?: number
  openExternal: (url: string) => Promise<void>
}): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? 610_000
    const terminal = spawnFlovaLogin(binary, { cwd: options.cwd, env: options.env, timeoutMs })
    let output = '', settled = false, stopping: Promise<void> | undefined, opening: Promise<void> | undefined
    const stopTerminal = () => {
      if (!stopping) stopping = Promise.resolve(terminal.kill())
      return stopping
    }
    const fail = (message: string) => {
      if (settled) return
      settled = true; clearTimeout(timer)
      void stopTerminal().then(() => reject(new Error(safeMediaCliError(message))))
    }
    const timer = setTimeout(() => fail('Flova 登录超时，请重新点击登录并在浏览器中完成授权。'), timeoutMs)
    terminal.onError(() => fail('无法启动 Flova 登录组件，请检查组件安装后重试。'))
    terminal.onData(chunk => {
      if (settled) return
      output += chunk
      if (output.length > 128 * 1024) { fail('Flova 登录响应过大，请重试。'); return }
      const text = stripVTControlCharacters(output)
      const match = /Open this URL to authorize Flova CLI:\r?\n([^\r\n]+)\r?\n/.exec(text)
      if (!opening && match) {
        let url: URL
        try {
          url = new URL(match[1].trim())
          if (url.protocol !== 'https:' || url.username || url.password || !authorizationHosts.has(url.hostname)) throw new Error()
        } catch { fail('Flova 返回了无法确认的授权地址。'); return }
        opening = Promise.resolve().then(() => options.openExternal(url.href))
        void opening.catch(() => fail('无法打开 Flova 授权网页，请检查默认浏览器后重试。'))
      }
    })
    terminal.onExit(({ exitCode }) => {
      if (settled) return
      stopTerminal()
      // PTY output combines progress, terminal control sequences and the final JSON envelope.
      const lines = stripVTControlCharacters(output).split(/\r?\n/).reverse()
      let envelope: Record<string, unknown> | undefined
      for (const line of lines) {
        try { const value = rec(JSON.parse(line.trim())); if ('code' in value) { envelope = value; break } } catch { /* Progress line. */ }
      }
      if (exitCode !== 0 || envelope?.code !== 0) {
        const message = typeof envelope?.message === 'string' ? envelope.message : 'Flova 浏览器授权未完成，请重新登录。'
        fail(/context deadline exceeded|timed? ?out|timeout/i.test(message) ? 'Flova 登录超时，请重新点击登录并在浏览器中完成授权。' : message)
        return
      }
      void (opening ?? Promise.resolve()).then(() => {
        if (settled) return
        settled = true; clearTimeout(timer); resolve(rec(envelope.data))
      }, () => fail('无法打开 Flova 授权网页，请检查默认浏览器后重试。'))
    })
  })
}
