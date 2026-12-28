import { assetText } from './assetText'
import { IconArrowRight } from '@tabler/icons-react'
import type { DramaAsset } from './model'
import type { DramaGenerationPreviewContext } from './generationPreviewSession'
import { describePreviewTarget } from './generationPreviewTarget'
import type { LibraryDocument } from './librarySession'

type Item = { context: DramaGenerationPreviewContext; status: 'running' | 'ready' | 'failed'; progress: string }

function describe(item: Item) {
  if (item.status === 'running') return item.progress
  if (item.context.overview) return item.status === 'ready' ? assetText('生成清单待确认。') : assetText('生成清单未完成。')
  return item.status === 'ready' ? assetText('写词预览已就绪，等待确认生成。') : assetText('写词预览未完成。')
}

export function GenerationPreviewNotice({ items, assets, generation, open }: {
  items: Item[]
  assets: DramaAsset[]
  generation: LibraryDocument['generation']
  open: (context: DramaGenerationPreviewContext) => void
}) {
  const item = items.find(entry => entry.status === 'running') ?? items[0]
  const name = ({ context }: Item) => describePreviewTarget(context, assets, generation)
  const action = item.context.overview ? assetText('查看生成清单') : assetText('查看写词预览')
  const title = name(item)
  const status = describe(item)
  return <div className="drama-analysis-tasks drama-preview-notice" data-state={item.status}>
    <button aria-label={action} aria-description={title + ' · ' + status} title={title + ' · ' + status}
      onClick={() => open(item.context)}>
      <strong>{title}</strong>
      <span role="status" className={item.status === 'ready' ? 'sr-only' : 'drama-preview-status'}>{status}</span>
      <span>{action}</span><IconArrowRight size={16} aria-hidden="true" />
    </button>
    {items.length > 1 && <select aria-label={assetText('全部写词预览')} value="" onChange={event => {
      const selected = items[Number(event.target.value)]
      if (selected) open(selected.context)
    }}>
      <option value="" disabled>{assetText('全部预览 ·')} {items.length}</option>
      {items.map((entry, index) => <option value={index} key={index}>
        {name(entry)} · {entry.status === 'running' ? assetText('写词中') : entry.status === 'ready' ? assetText('待确认') : assetText('未完成')}
      </option>)}
    </select>}
  </div>
}
