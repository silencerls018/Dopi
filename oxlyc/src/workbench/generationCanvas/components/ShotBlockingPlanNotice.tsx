import type { ShotBlockingChatPlan, ShotBlockingPlanRow } from '../../../../electron/shared/shotBlockingChatPlan'

function planModel(row:Pick<ShotBlockingPlanRow,'modelLabel'|'modelKey'|'vendor'|'vendorLabel'>) {
  const name = row.modelLabel ?? row.modelKey
  if (!name) return '模型待选'
  return [row.vendorLabel || row.vendor,name].filter(Boolean).join(' · ')
}

export function ShotBlockingPlanNotice({plan}:{plan:ShotBlockingChatPlan}) {
  const hasInitial = plan.rows.some(row => row.mode === 'initial')
  const showEditChoice = hasInitial && !plan.rows.some(row => row.mode === 'edit')
  return <section className="canvas-chat__notice canvas-chat__blocking-plan" role="note" aria-label="站位图生成计划">
    <strong>站位图生成计划{plan.scene && <span> · {plan.scene}</span>}</strong>
    <ul>{plan.rows.map(row => <li key={row.imageId}>
      <b>{row.videoTitle}</b>
      <span>{row.mode === 'reuse' ? '免费复用' : row.mode === 'edit' ? '垫图改图' : '首图'}
        {row.mode !== 'initial' && ' · ' + (row.sourceTitle || '参考槽中的图片')}
        {row.mode !== 'reuse' && <> · <span title={row.modelKey}>{planModel(row)}</span></>}
        {row.state === 'waiting' ? ' · 待前镜出图' : row.state === 'available' ? row.mode === 'reuse' ? ' · 已复用' : ' · 已有成图'
          : row.state === 'authorized' ? ' · 已授权提交，可能产生费用' : ''}
      </span>
    </li>)}</ul>
    {showEditChoice && <p>后镜换位时，以上一镜成图垫图。{plan.savedEditModel?.unavailable ? '之前选择的改图模型现已不可用，请在改图前重新选择。'
      : plan.savedEditModel ? '已保存的改图模型为 '+planModel(plan.savedEditModel)+'。' : '首次改图时再选择模型。'}</p>}
    {hasInitial && !plan.rows.some(row => row.mode === 'reuse') && <p>人物位置未变时，可免费复用前镜成图。</p>}
    {plan.rows.some(row => row.mode !== 'reuse') && <p>发送站位图指令前，可点「选站位图模型」，也可以直接写「首图用……，改图用……」。</p>}
  </section>
}
