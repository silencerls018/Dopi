import React from 'react'
import { getDesktopBridge } from './desktop/bridge'
import { createRoot } from 'react-dom/client'
import OxlycRouterApp from './OxlycRouterApp'
// 自托管品牌字体（本地优先：不依赖系统是否装 Inter/Fraunces，保证任意机器一致）。
// 变量字体族名为 'Inter Variable' / 'Fraunces Variable'，已在 oxlyc-tokens.css 字栈置首。
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
// Global styles and Mantine core are loaded once via the generated stylesheet in index.html.
import '@mantine/notifications/styles.css'
import { OxlycAppProviders } from './OxlycAppProviders'
import { OxlycColorSchemeProvider } from './theme/OxlycColorSchemeProvider'
import { primeOxlycColorScheme } from './theme/colorScheme'

// 预渲染钉死 color-scheme 属性（未手动选过时按本地时间「天黑自动暗」、之后用户存储），让
// tailwind base 层的 [data-mantine-color-scheme="dark|light"] 选择器即刻命中，避免首帧主题闪烁。
primeOxlycColorScheme()

const container = document.getElementById('root')
if (!container) throw new Error('Root container not found')
createRoot(container).render(
  <React.StrictMode>
    <OxlycColorSchemeProvider>
      <OxlycAppProviders>
        <OxlycRouterApp />
      </OxlycAppProviders>
    </OxlycColorSchemeProvider>
  </React.StrictMode>
)

// 旧版本可能在网络超时后移除了连接标记。页面呈现后再恢复，避免阻塞启动。
function restoreSixhome() {
  void getDesktopBridge()?.sixhome?.restore?.().then(async changed => {
    if (changed) (await import('./config/modelCatalogCache')).notifyModelOptionsRefresh('all')
  }).catch(() => { /* Settings and the next task retry on demand. */ })
}
window.setTimeout(restoreSixhome, 1500)
window.addEventListener('online', restoreSixhome)
