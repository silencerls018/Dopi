import { chatText } from '../../../../electron/shared/canvasChatCopy'
import type { ShotBlockingChatPlan, ShotBlockingPlanRow } from '../../../../electron/shared/shotBlockingChatPlan'

function planModel(row:Pick<ShotBlockingPlanRow,'modelLabel'|'modelKey'|'vendor'|'vendorLabel'>) {
  const name = row.modelLabel ?? row.modelKey
  if (!name) return chatText('模型待选', 'Choose a model')
  return [row.vendorLabel || row.vendor,name].filter(Boolean).join(' · ')
}

export function ShotBlockingPlanNotice({plan}:{plan:ShotBlockingChatPlan}) {
  const hasInitial = plan.rows.some(row => row.mode === 'initial')
  const showEditChoice = hasInitial && !plan.rows.some(row => row.mode === 'edit')
  return <section className="canvas-chat__notice canvas-chat__blocking-plan" role="note" aria-label={chatText('站位图生成计划', 'Blocking plan')}>
    <strong>{chatText('站位图生成计划', 'Blocking plan')}{plan.scene && <span> · {plan.scene}</span>}</strong>
    <ul>{plan.rows.map(row => <li key={row.imageId}>
      <b>{row.videoTitle}</b>
      <span>{row.mode === 'reuse' ? chatText('免费复用', 'Reuse for free') : row.mode === 'edit' ? chatText('垫图改图', 'Edit from reference') : chatText('首图', 'Initial image')}
        {row.mode !== 'initial' && ' · ' + (row.sourceTitle || chatText('参考槽中的图片', 'Image in the reference slot'))}
        {row.mode !== 'reuse' && <> · <span title={row.modelKey}>{planModel(row)}</span></>}
        {row.state === 'waiting' ? chatText(' · 待前镜出图', ' · Waiting for previous shot') : row.state === 'available' ? row.mode === 'reuse' ? chatText(' · 已复用', ' · Reused') : chatText(' · 已有成图', ' · Image ready')
          : row.state === 'authorized' ? chatText(' · 已授权提交，可能产生费用', ' · Submission authorized. Charges may apply.') : ''}
      </span>
    </li>)}</ul>
    {showEditChoice && <p>{chatText('后镜换位时，以上一镜成图垫图。', 'If positions change, use the previous shot as the reference. ')}{plan.savedEditModel?.unavailable ? chatText('之前选择的改图模型现已不可用，请在改图前重新选择。', 'The previous editing model is unavailable. Choose another before editing.')
      : plan.savedEditModel ? chatText('已保存的改图模型为 {1}。', 'Saved editing model: {1}.', planModel(plan.savedEditModel)) : chatText('首次改图时再选择模型。', 'Choose the editing model on the first edit.')}</p>}
    {hasInitial && !plan.rows.some(row => row.mode === 'reuse') && <p>{chatText('人物位置未变时，可免费复用前镜成图。', 'If positions are unchanged, reuse the previous shot for free.')}</p>}
    {plan.rows.some(row => row.mode !== 'reuse') && <p>{chatText('发送站位图指令前，可点「选站位图模型」，也可以直接写「首图用……，改图用……」。', 'Before sending, select “Choose blocking models” or specify the initial and editing models in the message.')}</p>}
  </section>
}
