import { shotBlockingDraftKey } from './shotBlockingDraft'

export const blockingContinuityGuidance = '同一地点的连续镜头，从上一镜收尾接起。按剧本动作的实际先后核对同场所有人，沿用姓名、线色、落脚点、坐站、身体朝向、间距和固定地标。无人进出、换位、起坐或转身时，直接复用上一张已完成的图。沉默、低头、看向谁、手抖、说话或特写都不构成换位。在场者即使整镜没台词，也保留原位。存在空间变化时，将上一张实际成图作为图片编辑的垫图，只写哪些人加入或离开、谁从哪里移到哪里；保留其他人与地标。新地点或跳时重新核对空间和在场者。绘图词和视频的站位说明只写姓名线色、位置、身体朝向和真实移动；图例仅供位置参考，成片保持原有造型，画面不显示站位图、姓名或图例。'
  + '首图与改图分别使用用户选择的模型。移位只用前镜实际选定的图片作底图。以本镜参考槽选中的图片接戏，前镜更换主图后仍可沿用原来选好的文件。提前把每张图的提示词写入图片节点，按剧情先后指定底图，一次批量生成。按镜头开头和结尾分别核对人物位置，shotBlockingEndpoints 指定两张站位图所属的视频 ID。站位未变可共用一图；切到另一空间而无对应图时，在 note 写明，端点填 null。'

/** Drawing convention for a dedicated blocking diagram, including redraws from older plans. */
const drawing = '全图采用白底二维彩色线稿，单幅 45° 斜俯拍。场地、背景、建筑和道具按现场布局与比例，用灰黑线勾勒轮廓和地标。每位人物用其固定颜色的线条画出姿态和朝向箭头，旁注本场姓名或职务。人物与场景轮廓内部均留白。'
const labels = '图上文字只写人物姓名或职务。颜色只用于线条，位置与朝向用图形表示，不印色名、色值、坐标或图例。'
const contrast = '纯白背景，人物轮廓画成清晰、高对比度的实线，边缘锐利，无光晕、辉光或投影。'
const lineArt = drawing + '如有参考图，沿用其空间结构与地标，将整个画面重绘为线稿。'
const labelledLineArt = lineArt + labels
const continuityLineArt = drawing + '同一地点接戏时沿用已确认的地标、落脚点与朝向。转入新地点按本镜场地布置。用轮廓间距交代谁与谁相邻、相隔多远，只画当前一刻。' + labels
export const blockingLineArtStyle = continuityLineArt + contrast

const hsl = /hsla?\(\s*([\d.]+)(?:deg)?\s*[, ]\s*([\d.]+)%\s*[, ]\s*([\d.]+)%(?:\s*[,/]\s*[\d.%]+)?\s*\)/i
const colors = ['红色', '橙色', '黄色', '黄绿色', '绿色', '青绿色', '青色', '天蓝色', '蓝色', '紫色', '品红色', '玫红色']

/** Keep the project's precise palette in storage. Use a pen colour in drawing instructions. */
export function blockingPenColor(value: string): string {
  const tone = hsl.exec(value)
  if (!tone) return value
  const light = Number(tone[3])
  if (Number(tone[2]) < 8) return light < 20 ? '黑色' : light > 85 ? '白色' : '灰色'
  const shade = light < 40 ? '深' : light > 52 ? '浅' : ''
  return shade + colors[Math.round(Number(tone[1]) / 30) % colors.length]
}

const markerShapes = ['圆圈', '三角形', '方框', '菱形', '十字', '五角星']
function markerShape(index: number): string {
  const shape = markerShapes[index % markerShapes.length]
  return index < markerShapes.length ? shape : markerShape(Math.floor(index / markerShapes.length) - 1) + '和' + shape
}

/** Use the full scene to keep nearby hues distinguishable across A/B, even if actors enter or leave. */
export function blockingCastMarkerNote(scene: readonly { id: string }[], frame: readonly { id: string; name: string }[], colors: Record<string, string>): string {
  const palette = [...new Set(scene.map(role => role.id))].sort().flatMap(id => {
    const color = colors[id]
    if (!color) return []
    const tone = hsl.exec(color)
    return [{ id, hue: tone && Number(tone[2]) >= 8 ? Number(tone[1]) % 360 : undefined,
      pen: blockingPenColor(color).replace(/^(?:深|浅)/u, '') }]
  })
  const markers = new Map<string, number>()
  for (const ink of palette) {
    const neighbors = palette.filter(other => {
      if (ink.id === other.id) return false
      if (ink.pen === other.pen) return true
      if (ink.hue === undefined || other.hue === undefined) return false
      const gap = Math.abs(ink.hue - other.hue)
      return Math.min(gap, 360 - gap) <= 22
    })
    if (!neighbors.length) continue
    const used = new Set(neighbors.map(other => markers.get(other.id)))
    let index = 0
    while (used.has(index)) index++
    markers.set(ink.id, index)
  }
  const marks = frame.flatMap(role => {
    const marker = markers.get(role.id)
    return marker === undefined ? [] : [role.name + '用' + markerShape(marker)]
  })
  return marks.length ? '近色人物沿用原线色，在人物姓名标签旁加小型黑线几何标记：' + marks.join('；') + '。仅画标记图形。' : ''
}

export function blockingFloorPosition(x: number, y: number): string {
  return (y < 35 ? '后排' : y > 65 ? '前排' : '中排') + (x < 35 ? '左侧' : x > 65 ? '右侧' : '中央')
}

export function blockingFacingText(degrees: number): string {
  return ['后方','右后方','右方','右前方','前方','左前方','左方','左后方'][Math.round(degrees / 45) % 8]
}

const oldDrawingInstructions = [
  '简化地面轮廓与真实场景地标，以带朝向的人形色块和姓名标注人物。',
  '简化地面轮廓与真实场景地标。每位在场人物只用一个带朝向的色块，旁注本场使用的姓名或职务。',
]

const editLineArt = '保持纯白背景、灰色地标和彩色空心人物轮廓。沿用底图中每人的线色，姓名与人物同色。'

export function blockingEditLineArtPrompt(prompt: string): string {
  return prompt.includes(editLineArt) || !prompt.trim() ? prompt : [prompt, editLineArt].join('\n')
}

export function blockingLineArtPrompt(prompt: string): string {
  if (!prompt.trim()) return prompt
  let scene = prompt.split(blockingLineArtStyle).join('').split(continuityLineArt).join('')
    .split(labelledLineArt + contrast).join('').split(labelledLineArt).join('').split(lineArt).join('')
  for (const old of oldDrawingInstructions) scene = scene.split(old).join('')
  // Old local drafts appended a CSS value in parentheses to an already named colour.
  scene = scene.replace(new RegExp('([\\u4e00-\\u9fff]+色)\\s*[（(]\\s*' + hsl.source + '\\s*[）)]', 'gi'), '$1')
    .replace(new RegExp(hsl.source, 'gi'), match => blockingPenColor(match))
    .replace('角色色表（只画该时刻在场者）：', '人物轮廓用笔（只画该时刻在场者）：')
    .replace(/沿用编辑器确认的位置，以左上角为原点，坐标范围 0–100，朝上为 0°、朝右为 90°。[^\n]*/gu, line =>
      '按站位板布局：' + line.slice(line.indexOf('。') + 1)
        .replace(/（([\d.]+), ([\d.]+)）/gu, (_, x, y) => '位于' + blockingFloorPosition(Number(x), Number(y)))
        .replace(/，朝向 ([\d.]+)°/gu, (_, angle) => '，面向' + blockingFacingText(Number(angle))))
  return [scene.trimEnd(), blockingLineArtStyle].filter(Boolean).join('\n')
}

export function isBlockingDiagram(meta?: Record<string, unknown>): boolean {
  if (meta?.projectReferenceProxy || meta?.classificationMirrorOf) return false
  if (typeof meta?.blockingForVideoNodeId === 'string' && meta.blockingForVideoNodeId.trim()
    && meta.sceneDraftKey === shotBlockingDraftKey(meta.blockingForVideoNodeId)) return true
  return typeof meta?.sceneBlockingSceneId === 'string' && !!meta.sceneBlockingSceneId.trim() &&
    (meta.sceneBlockingSlot === 'A' || meta.sceneBlockingSlot === 'B')
}
