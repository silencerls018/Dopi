import { asciiControl, asciiControls } from './textCharacters'

export type ShotModelPhase = 'initial' | 'edit'
export type ShotModelIdentity = {vendor:string; modelKey:string}
export type ShotModelChoices = Partial<Record<ShotModelPhase,ShotModelIdentity>>
export type ShotModelPreferences = {selected:ShotModelChoices; unavailable:ShotModelChoices}
const labels = {initial:'站位首图模型',edit:'站位改图模型'} as const

/** Only a complete composer field pins a vendor/model pair. Ordinary prose stays editable. */
function modelFields(text:string) {
  const fields:{phase:ShotModelPhase;model:ShotModelIdentity;start:number;end:number}[] = []
  for (const match of text.matchAll(/^(站位首图模型|站位改图模型)：[^\r\n]+ \[([^\s/[\]]+)\/([^\s/[\]]+)\]$/gmu)) {
    try {
      const vendor=decodeURIComponent(match[2]), modelKey=decodeURIComponent(match[3])
      if (![vendor,modelKey].every(key=>key && key === key.trim() && key.length <= 300 && !asciiControl.test(key))) continue
      fields.push({phase:match[1] === labels.initial ? 'initial' : 'edit',model:{vendor,modelKey},start:match.index,end:match.index+match[0].length})
    } catch { /* A malformed or partially typed field is still user-authored text. */ }
  }
  return fields
}

export function parseShotBlockingModelChoice(text:string):ShotModelChoices {
  return Object.fromEntries(modelFields(text).map(field=>[field.phase,field.model]))
}

type CatalogImageChoice = ShotModelIdentity & {vendorName?:string;label:string;imageTaskKinds?:readonly string[]}

/** These exact option values are understood by the composer and by a clicked chat answer. */
export function shotBlockingChoicesForModel(model:CatalogImageChoice):Partial<Record<ShotModelPhase,string>> {
  const choice = {...model,label:(model.vendorName || model.vendor)+' · '+model.label}
  const result:Partial<Record<ShotModelPhase,string>> = {}
  if (model.imageTaskKinds?.includes('text_to_image')) result.initial=setShotBlockingModelChoice('','initial',choice)
  if (model.imageTaskKinds?.includes('image_edit')) result.edit=setShotBlockingModelChoice('','edit',choice)
  return result
}

function chatAnswer(text:string) {
  if (!text.startsWith('关于“')) return text
  let depth=1
  for (let i=3;i<text.length;i++) {
    if (text[i]==='“') depth++
    if (text[i]==='”' && --depth===0) return text[i+1]==='：' ? text.slice(i+2) : ''
  }
  return ''
}

const stageDeclaration=/(?:^|[，,])\s*(?:(?:请|这次|以后|只把|把|只|先|我决定)\s*)*(?:人物站位图|站位图?)?\s*(首[图张]|初始(?:站位)?图|改图|垫图(?:改图)?|后续(?:改图)?)\s*(?:模型)?\s*(?:使用|用|选用|选择|选|换成|改成|换用|更换为|改用|设为|[:：])\s*/gu
const inquiry=/(?:只(?:是|想)?问|请问|问一下|能不能|是否|是不是|举个例子|例如|比如|假设|假如|如果|示例)/u
const decline=/(?:^|[，,])\s*(?:我|请|先)*(?:不要|不必|无需|别|暂不|不想)(?:再|先)?(?:保存|记住|设定|设置模型|选模型)/u

function namedModel(value:string,phase:ShotModelPhase,models:readonly CatalogImageChoice[]) {
  const name=value.trim().replace(/^“(.+)”$|^"(.+)"$/u,(_full,a:string,b:string)=>a||b)
  const eligible=models.filter(model=>model.imageTaskKinds?.includes(phase==='edit'?'image_edit':'text_to_image'))
  const exact=eligible.filter(model=>model.vendor+'/'+model.modelKey===name)
  if (exact.length) return exact.length===1 ? exact[0] : undefined
  const found=eligible.filter(model=>{
    if (model.modelKey===name) return true
    const names=[model.label]
    for (const vendor of [model.vendor,model.vendorName].filter(Boolean)) names.push(vendor+' · '+model.label,vendor+' '+model.label,vendor+'/'+model.label)
    return names.some(label=>label.toLowerCase()===name.toLowerCase())
  })
  return found.length===1 ? found[0] : undefined
}

/** Match entire names between phase declarations so commas inside catalog labels cannot select a shorter model. */
export function readUserShotModelChoices(text:string,getModels:()=>readonly CatalogImageChoice[]):ShotModelChoices {
  // A user quoting a field as a code sample has not chosen its model.
  const answer=chatAnswer(text).replace(/^`{3}[^\r\n]*[\s\S]*?(?:^`{3}[^\r\n]*$|(?![\s\S]))/gmu,'')
  if (/^\s*(?:只(?:是|想)?问|举个例子|示例|请勿保存|不要记住|不要保存)[^。！？!?\r\n]*[：:]\s*\r?\n\s*站位(?:首图|改图)模型：/u.test(answer)) return {}
  const choices=parseShotBlockingModelChoice(answer)
  let models:readonly CatalogImageChoice[] | undefined
  for (const sentence of answer.matchAll(/([^。；;！？?!\r\n]+)([。；;！？?!]?)/gu)) {
    if (/[？?]/u.test(sentence[2]) || /(?:吗|么|是否可以|可以不可以)\s*$/u.test(sentence[1])) continue
    const stages=[...sentence[1].matchAll(stageDeclaration)]
    if (!stages.length) continue
    const prefix=sentence[1].slice(0,stages[0].index)
    if (inquiry.test(prefix) || decline.test(prefix)) continue
    for (const [index,stage] of stages.entries()) {
      const phase:ShotModelPhase=/^(首|初)/u.test(stage[1])?'initial':'edit'
      if (choices[phase]) continue
      const value=sentence[1].slice(stage.index+stage[0].length,stages[index+1]?.index)
      models ??= getModels()
      let model=namedModel(value,phase,models)
      if (!model) {
        const trail=value.search(/[，,]\s*(?:其[他余它](?:照旧|保持不变)|(?:首图|改图|垫图)(?:不变|照旧)|(?:请|然后|接着|开始)(?:生成|出图|执行))/u)
        if (trail>=0) model=namedModel(value.slice(0,trail),phase,models)
      }
      if (model) choices[phase]={vendor:model.vendor,modelKey:model.modelKey}
    }
  }
  return choices
}

/** Change just the chosen model field; preserve every other line and the draft's newline style. */
export function setShotBlockingModelChoice(text:string,phase:ShotModelPhase,choice?:ShotModelIdentity & {label:string}):string {
  const previous=modelFields(text).filter(field=>field.phase===phase).at(-1)
  const nl=text.includes('\r\n') ? '\r\n' : '\n'
  const line=choice ? labels[phase]+'：'+choice.label.replace(asciiControls,' ').trim()+
    ' ['+encodeURIComponent(choice.vendor)+'/'+encodeURIComponent(choice.modelKey)+']' : ''
  if (!previous) return line ? text+(text ? nl : '')+line : text
  if (line) return text.slice(0,previous.start)+line+text.slice(previous.end)
  const before=text.slice(0,previous.start),after=text.slice(previous.end)
  return after ? before+after.replace(/^\r?\n/u,'') : before.replace(/\r?\n$/u,'')
}

export function requestedShotModelPhase(prompt: string, options: { value: string }[], drawing: boolean): ShotModelPhase | undefined {
  for (const option of options) {
    const choice = parseShotBlockingModelChoice(option.value)
    if (choice.initial) return 'initial'
    if (choice.edit) return 'edit'
  }
  if (!/模型/u.test(prompt)) return
  const question = prompt.split(/[。；！？!?]/u).filter(part=>part.trim()).at(-1) ?? prompt
  if (/视频|音频|文本|写词/u.test(question) && !/站位|首图|垫图|改图|垫前图/u.test(question)) return
  if (!(drawing || /站位|首图|垫图|改图|垫前图/u.test(prompt))) return
  const selectingModel = /(?:哪[个种家款台些]?|什么|选择?|指定|换用)[^，,？?。]{0,12}模型|模型[^，,？?。]{0,12}(?:用哪|选择哪|选哪|换成哪|用什么)/u
  if (!selectingModel.test(question)) return
  // A question can mention an already chosen phase before asking about the next.
  const phase = [...prompt.matchAll(/首图|垫图|改图|垫前图/gu)].at(-1)?.[0]
  return phase && phase !== '首图' ? 'edit' : 'initial'
}
