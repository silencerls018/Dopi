const STYLE_DIRECTIVE = (tag: string) =>
  `严格以 ${tag} 作为视觉风格参考：在不覆盖正文明确设定的前提下，匹配其主辅色关系、色温、饱和度、对比度、明暗层次、曝光倾向、光影质感、材质表现、画面纹理与整体视觉气质。仅继承上述抽象风格属性，不识别、复制或新增参考图中的具体语义内容；禁止继承其中任何人物的脸部特征与身份、性别、年龄、体型、发型、服装、饰品、表情、姿势、动作和视线，禁止继承具体人物数量、物体、道具、场景元素、文字、字幕、标志与水印，也不得改变正文指定的主体、情节、空间关系、镜头角度和构图。`

const COMPOSITION_DIRECTIVE = (tag: string) =>
  `严格以 ${tag} 作为构图参考：以正文明确指定的主体及其数量为唯一内容依据，只把这些主体映射到参考图的抽象构图位置，匹配其画面占比、相对大小、前中后景层次、相互距离、画面重心、留白分布、透视关系、机位高度和取景边界；朝向、动作与视线仍以正文要求为准。仅继承上述空间布局与取景关系，不识别、复制或新增参考图中的具体语义内容；禁止继承其中任何人物的脸部特征与身份、性别、年龄、体型、发型、服装、饰品、表情、姿势和动作，禁止继承额外人物、物体、道具、场景内容、文字、字幕、标志与水印，也禁止继承其材质、色彩、光影、画风、纹理和渲染质感。`

export function appendSemanticReferenceDirectives(
  prompt: string,
  orderedReferenceUrls: readonly string[],
  references: { styleReferenceImages?: readonly string[]; compositionReferenceImages?: readonly string[] },
  /** @ 提及的图片标签（按档案：6home 认 @图N，其余档案 @imageN）。 */
  imageLabel = 'image',
): string {
  const directiveFor = (url: string, kind: 'style' | 'composition'): string | null => {
    const index = orderedReferenceUrls.indexOf(url)
    if (index < 0) return null
    const tag = `@${imageLabel}${index + 1}`
    return kind === 'style' ? STYLE_DIRECTIVE(tag) : COMPOSITION_DIRECTIVE(tag)
  }
  const directives = [
    ...(references.styleReferenceImages || []).map((url) => directiveFor(url, 'style')),
    ...(references.compositionReferenceImages || []).map((url) => directiveFor(url, 'composition')),
  ].filter((line): line is string => Boolean(line))
  return directives.length ? `${prompt.trimEnd()}\n\n${directives.join('\n')}` : prompt
}
