import type { Issue } from './crewDeliveryContract'

export const withoutQuotedText = (value: string) => value.replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|'[^'\r\n]*'/gu, '')

const crossShotReference = /(?:上|前|下|后)(?:一|个|一个)(?:镜头|镜|组)|(?:上|前|下|后)组|同上(?:镜(?:头)?)?|同前(?:镜(?:头)?)?|\b(?:previous|prior|next|preceding|following) (?:shot|group|clip)\b/iu

/** Only explicit cross-shot references are mechanical errors; never rewrite or judge authored prose. */
export function validateIndependentText(value: unknown, path: string, issues: Issue[], state = false): void {
  if (typeof value !== 'string') return
  if (crossShotReference.test(value)) issues.push({ path, message: '本镜须写出独立完整内容，不能引用上一镜；原稿已保留' })
  if (state && /^(?:保持(?:不变)?|不变|同上|同前|unchanged|same)$/iu.test(value.trim())) issues.push({ path, message: '起始状态及空间描述须具体写明；裸“保持”不能代替本镜状态，变化字段可写保持' })
}
