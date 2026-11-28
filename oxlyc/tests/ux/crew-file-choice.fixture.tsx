import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import { CrewFileChoices } from '../../src/workbench/ai/CrewFileChoice'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { CrewFileAnswer } from '../../src/desktop/crewFileChoiceBridgeTypes'

const i18n = createInstance()
void i18n.init({ lng:'zh', initImmediate:false, resources:{ zh:{translation:{}} } })
const fixture = { answers:[] as CrewFileAnswer[], failOnce:false }
Object.assign(window, { fileChoiceFixture:fixture })
window.oxlycDesktop = {
  crewFileChoice: {
    list: async (projectId: string) => ({ ok:true, questions: projectId === 'project-a' && !fixture.answers.length
      ? [{id:'a'.repeat(64), projectId, taskId:'t_one', runId:7, purpose:'需要一份镜头格式参考文件，用于确认交付字段。这份资料是否已有？', createdAt:Date.now()}] : [] }),
    answer: async (answer: CrewFileAnswer) => {
      if (fixture.failOnce) { fixture.failOnce = false; return { ok:false, error:'找不到这个位置，请检查文件或目录路径' } }
      fixture.answers.push(answer)
      return {ok:true}
    },
  },
} as unknown as DesktopBridge
function App() {
  const [projectId, setProjectId] = React.useState('project-a')
  return <main style={{width:440, padding:16}}>
    <button onClick={() => setProjectId('project-b')}>切换到项目B</button>
    <CrewFileChoices projectId={projectId} />
  </main>
}
createRoot(document.getElementById('root')!).render(<I18nextProvider i18n={i18n}><MantineProvider><App /></MantineProvider></I18nextProvider>)
