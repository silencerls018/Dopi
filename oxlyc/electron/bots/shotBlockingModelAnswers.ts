import { isJsonRecord } from '../jsonUtils'
import { listAvailableModels } from '../capabilityCore/availableModels'
import { assertShotBlockingModelAvailable, setShotBlockingModelPreference } from '../settings/shotBlockingModelPreferences'
import { parseShotBlockingModelChoice, readUserShotModelChoices, type ShotModelChoices, type ShotModelPhase } from '../shared/shotBlockingModelChoice'

const phases = ['initial','edit'] as const
type Question = {phase:ShotModelPhase; options:Set<string>}
const offers = new Map<string,Map<string,Question>>()
const key = (home:string, profile:string, id:string) => JSON.stringify([home,profile,id])
const stripNativeRecommendation = (value:string) => value.replace(/ \(Recommended\)$/i,'')

/** The native picker tags its first row automatically. Keep neutral catalog choices neutral. */
export function trackBotShotModelQuestion(home:string,profile:string,request:unknown):unknown {
  if (!isJsonRecord(request) || request.method!=='clarify' || typeof request.id!=='string' ||
      !isJsonRecord(request.params) || !Array.isArray(request.params.questions)) return request
  const questions = new Map<string,Question>()
  const display = request.params.questions.map(question=>{
    if (!isJsonRecord(question) || typeof question.qid!=='string' || !Array.isArray(question.choices) || question.multi_select) return question
    const choices = question.choices.map(choice=>typeof choice==='string'?stripNativeRecommendation(choice):choice)
    const matches = new Set<ShotModelPhase>()
    for (const choice of choices) if (typeof choice==='string') {
      const parsed=parseShotBlockingModelChoice(choice)
      for (const phase of phases) if (parsed[phase]) matches.add(phase)
    }
    if (matches.size!==1) return question
    const [phase]=matches
    questions.set(question.qid,{phase,options:new Set(choices.filter((choice):choice is string=>typeof choice==='string'))})
    return {...question,choices}
  })
  if (!questions.size) return request
  offers.set(key(home,profile,request.id),questions)
  return {...request,params:{...request.params,questions:display}}
}

export function forgetBotShotModelQuestion(home:string,profile:string,id:unknown) {
  if (typeof id==='string') offers.delete(key(home,profile,id))
}

/** Only an owned desktop user submission or an accepted native answer may change the remembered models. */
export function captureBotShotModelAnswer(home:string,profile:string,method:string,params:Record<string,unknown>) {
  const models = () => listAvailableModels(true)
  let choices:ShotModelChoices={}
  let forgetRequest:undefined|(()=>void)
  if (method==='prompt.submit' || method==='session.redirect' || method==='session.steer') {
    if (!params.session_id || typeof params.text!=='string') return
    choices=readUserShotModelChoices(params.text,models)
  } else if (method==='groups.send') {
    if (!params.room_id || !isJsonRecord(params.payload) || typeof params.payload.text!=='string') return
    choices=readUserShotModelChoices(params.payload.text,models)
  } else if (method==='clarify.lock' || method==='request.answer') {
    const id = method==='clarify.lock' ? params.request_id : params.id
    if (typeof id!=='string') return
    const questions=offers.get(key(home,profile,id))
    if (!questions) return
    const response = isJsonRecord(params.result) ? params.result : {}
    forgetRequest=()=>forgetBotShotModelQuestion(home,profile,id)
    const submitted = response.outcome===undefined || response.outcome==='submitted'
    const answers = method==='clarify.lock' ? {[String(params.question_id)]:params.answer} :
      submitted && isJsonRecord(response.answers) ? response.answers : {}
    for (const [qid,answer] of Object.entries(answers)) {
      const question=questions.get(qid)
      if (!question || typeof answer!=='string') continue
      const {phase}=question
      const clean=stripNativeRecommendation(answer)
      const literal=parseShotBlockingModelChoice(clean)
      if (literal.initial || literal.edit) {
        // A card may select only a real catalog label and identity offered for this phase.
        if (question.options.has(clean) && models().some(row=>row.shotBlockingChoices?.[phase]===clean))
          choices[phase]=literal[phase]
        continue
      }
      const value=readUserShotModelChoices(clean,models)[phase] ??
        readUserShotModelChoices((phase==='initial'?'首图用':'垫图用')+clean,models)[phase]
      if (value) choices[phase]=value
    }
  } else return
  for (const phase of phases) if (choices[phase]) assertShotBlockingModelAvailable(phase,choices[phase])
  return (result:unknown)=>{
    if (!isJsonRecord(result) || result.error || result.__oxlycRpcError) return
    if (method==='clarify.lock' || method==='request.answer') {
      if (result.status==='expired') { forgetRequest?.(); return }
      if (result.status!=='ok' && !(method==='request.answer' && result.ok===true)) return
    } else if (method==='groups.send') {
      if (result.accepted!==true || !isJsonRecord(result.event) || result.event.kind!=='message.user' || result.event.idempotent===true ||
          result.event.room_id!==params.room_id) return
    } else if (!['queued','streaming','redirected','steered'].includes(String(result.status))) return
    for (const phase of phases) if (choices[phase]) setShotBlockingModelPreference(phase,choices[phase]!)
    if (method==='request.answer' || (Array.isArray(result.remaining) && !result.remaining.length)) forgetRequest?.()
  }
}
