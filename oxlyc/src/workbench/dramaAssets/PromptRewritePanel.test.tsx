import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { BatchWritingBar } from './PromptRewritePanel'
import { usePromptRewrite } from './usePromptRewrite'

const sample: DramaAsset = {
  id: 'watch', name: '银表', category: 'prop', canonicalName: '银表', sourceName: '银表',
  prompt: '', sourcePrompt: '', scope: '', subject: '', subjectId: '', variant: '',
  archived: false, isLead: false, dependencies: [], states: [], usages: [],
}

function WritingBar({ initialIds }: { initialIds?: string[] }) {
  const state = usePromptRewrite({
    session: new LibrarySession('test'), initialIds, onClose: () => {},
    doc: { version: 1, generation: {}, layout: {}, library: {
      version: 1, title: '旅馆', scenes: [], assets: [sample, { ...sample, id: 'key', name: '钥匙' }],
    } },
  })
  const wanted = new Set(initialIds || [sample.id])
  return <BatchWritingBar state={{ ...state, wanted }} visible={state.all} />
}

it('keeps selection controls in the generic entry but avoids repeating them after overview selection', () => {
  const normal = renderToStaticMarkup(<WritingBar />)
  expect(normal).toContain('全选筛选结果')
  expect(normal).toContain('清空')
  expect(normal).toContain('退出')
  const selected = renderToStaticMarkup(<WritingBar initialIds={[sample.id]} />)
  expect(selected).not.toMatch(/取消当前全选|全选筛选结果|清空|退出/)
  expect(selected).toContain('只选缺词资产')
  expect(selected).toContain('返回选择')
  expect(selected).toContain('开始写词')
})
