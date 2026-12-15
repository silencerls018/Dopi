import { SIXHOME_BASE_URL } from './sixhomeContract'
import { SIXHOME_IMAGE_ENDPOINTS, SIXHOME_IMAGE_MODELS } from './sixhomeImageContract'
import { fetchSixhomeImageListSnapshot } from './sixhomeImageJobs'
import { ensureSixhomeSession } from './sixhomeSession'
import { normalizeSixhomePrompt } from './sixhomeTaskIdentity'

type ExpectedShotOrders = {
  prompt: string
  modelKey: string
  lowerTaskId: string
  upperTaskId: string
  lowerPrompt: string
  upperPrompt: string
  lowerModelKey: string
  upperModelKey: string
}
type AuditOptions = {
  fetchPage?: typeof fetchSixhomeImageListSnapshot
  ensureSession?: () => Promise<unknown>
}

function taskNumber(id: string): number {
  const value = Number(id)
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(value)) throw new Error('6home 对账遇到无效任务编号。')
  return value
}

function checkedPage(page: Awaited<ReturnType<typeof fetchSixhomeImageListSnapshot>>, number: number) {
  const { snapshot, cards } = page
  const url = new URL(snapshot.finalUrl)
  if (snapshot.loggedOut || snapshot.status !== 200 || url.origin !== new URL(SIXHOME_BASE_URL).origin ||
      url.pathname !== SIXHOME_IMAGE_ENDPOINTS.taskList || (url.searchParams.get('page') ?? '1') !== String(number) ||
      snapshot.page !== number || !cards.length || cards.length !== snapshot.cardCount ||
      snapshot.maxId !== taskNumber(cards[0].id)) {
    throw new Error('6home 对账未能读取完整、已登录的任务列表页。')
  }
  return cards
}

/** Observe merchant orders only. The first successful page fixes the latest ID covered by this audit. */
export async function auditSixhomeShotOrders(expected: ExpectedShotOrders, options: AuditOptions = {}) {
  const lower = taskNumber(expected.lowerTaskId), upper = taskNumber(expected.upperTaskId)
  const targetPrompt = normalizeSixhomePrompt(expected.prompt)
  const lowerPrompt = normalizeSixhomePrompt(expected.lowerPrompt), upperPrompt = normalizeSixhomePrompt(expected.upperPrompt)
  if (lower >= upper || !targetPrompt || !lowerPrompt || !upperPrompt ||
      ![expected.modelKey, expected.lowerModelKey, expected.upperModelKey].every(key => SIXHOME_IMAGE_MODELS.some(model => model.modelKey === key))) {
    throw new Error('6home 对账需要目标订单及前后成功订单的完整提示词、精确模型和有效编号。')
  }
  const fetchPage = options.fetchPage ?? fetchSixhomeImageListSnapshot
  let page = await fetchPage(1)
  if (page.snapshot.loggedOut) {
    await (options.ensureSession ?? ensureSixhomeSession)()
    page = await fetchPage(1)
  }
  const scannedIds: string[] = [], exactIds: string[] = []
  let previous: number | undefined
  for (let number = 1; ; number++) {
    const cards = checkedPage(page, number)
    if (number === 1 && taskNumber(cards[0].id) < upper) throw new Error('6home 对账尚未看到上界成功订单。')
    for (const [index, card] of cards.entries()) {
      const id = taskNumber(card.id)
      if (previous !== undefined && id !== previous - 1) throw new Error('6home 对账任务编号不连续、重复或顺序变化，请重新核对。')
      previous = id
      if (id < lower) throw new Error('6home 对账缺少下界成功订单。')
      const prompt = normalizeSixhomePrompt(card.fullPrompt)
      if (!prompt || /(?:…|\.\.\.)$/.test(prompt)) throw new Error('6home 订单 ' + id + ' 缺少可核验的完整提示词。')
      const label = normalizeSixhomePrompt(card.modelName).toLowerCase()
      const model = SIXHOME_IMAGE_MODELS.find(candidate => candidate.name.toLowerCase() === label || candidate.modelKey === label)
      if (!model) throw new Error('6home 订单 ' + id + ' 的模型无法核实。')
      if ((id === lower || id === upper) && (card.status !== 'succeeded' ||
          prompt !== (id === lower ? lowerPrompt : upperPrompt) ||
          model.modelKey !== (id === lower ? expected.lowerModelKey : expected.upperModelKey))) {
        throw new Error('6home 对账锚点 ' + id + ' 与本项目成功交付的提示词、模型或状态不符。')
      }
      scannedIds.push(card.id)
      if (model.modelKey === expected.modelKey) {
        if (prompt === targetPrompt) exactIds.push(card.id)
        else if (prompt.startsWith(targetPrompt) || targetPrompt.startsWith(prompt)) {
          throw new Error('6home 订单 ' + id + ' 的同模型提示词仅部分匹配，请核对官网订单。')
        }
      }
      if (id === lower) {
        if (cards.slice(index + 1).some(remaining => taskNumber(remaining.id) >= lower)) {
          throw new Error('6home 对账列表包含重复或顺序异常的订单。')
        }
        return { lowerTaskId: expected.lowerTaskId, upperTaskId: expected.upperTaskId, scannedIds, exactIds }
      }
    }
    page = await fetchPage(number + 1)
  }
}
