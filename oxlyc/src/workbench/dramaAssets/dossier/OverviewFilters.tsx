import { IconSearch } from '@tabler/icons-react'
import type { ReactNode } from 'react'
import { AssetCategoryFilters } from '../AssetBoard'
import { assetText } from '../assetText'
import { boardOrders, type BoardOrder } from '../assetBoardOrder'
import type { LibraryDocument } from '../librarySession'
import { sceneLabel } from '../manualSceneChoice'
import type { AssetBrowser } from './useAssetBrowser'

export function OverviewFilters({ browser, doc, choosing, sceneCanvas }: {
  browser: AssetBrowser
  doc: LibraryDocument
  choosing: boolean
  sceneCanvas?: ReactNode
}) {
  const { category, setCategory, matches, characterGroups, sceneVersionByAsset, search, setSearch, scene,
    setScene, characterView, setCharacterView, order, rememberOrder, role, roleOptions, setRole } = browser
  const wardrobe = !choosing && category === 'character' && characterView === 'wardrobe'
  const roleName = roleOptions?.name === '阵营' ? assetText('阵营') : assetText('角色类型')
  return <div className="drama-filters">
    <AssetCategoryFilters category={category} onCategory={next => {
      if (next !== 'character') setRole('')
      setCategory(next)
    }} matches={matches} characterGroups={characterGroups} sceneVersions={sceneVersionByAsset} />
    <label className="drama-search">
      <IconSearch size={16} aria-hidden="true" />
      <input aria-label={assetText('搜索资产')} type="search" placeholder={assetText('搜名称、造型、场次或状态')}
        title={assetText('搜索资产名称、造型、场次或制作状态')} value={search} onChange={e => setSearch(e.target.value)} />
    </label>
    <div className="drama-scene-filter">
      <select aria-label={assetText('筛选场次')} value={scene} onChange={e => setScene(e.target.value)}>
        <option value="">{assetText('全部场次')}</option>
        {doc.library.scenes.map(s => <option value={s.id} key={s.id}>{sceneLabel(s)}</option>)}
      </select>
      {sceneCanvas}
    </div>
    {category === 'character' && roleOptions && roleOptions.name !== '场次' &&
      <select aria-label={assetText('筛选{0}', roleName)} value={role} onChange={e => setRole(e.currentTarget.value)}>
        <option value="">{assetText('全部{0}', roleName)}</option>
        {roleOptions.options.map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select>}
    {!choosing && category === 'character' && <div className="drama-segments" role="group" aria-label={assetText('角色展示方式')}>
      <button type="button" aria-pressed={wardrobe} onClick={() => setCharacterView('wardrobe')}>{assetText('按角色')}</button>
      <button type="button" aria-pressed={!wardrobe} onClick={() => setCharacterView('looks')}>{assetText('按造型')}</button>
    </div>}
    {!wardrobe && <select aria-label={assetText('资产排序')} value={order} onChange={e => rememberOrder(e.target.value as BoardOrder)}>
      {Object.entries(boardOrders).map(([key, label]) => <option key={key} value={key}>{assetText(label)}</option>)}
    </select>}
  </div>
}
