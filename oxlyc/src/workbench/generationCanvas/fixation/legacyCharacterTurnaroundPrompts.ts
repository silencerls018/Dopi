// Historical built-in values are retained only to recognize saved defaults.
// They must never be used for newly created character sheets.
export const LEGACY_CHARACTER_TURNAROUND_PROMPTS: readonly string[] = [
  `专业角色设定参考图。纯平背景色 #808080，无渐变、无场景陈设。左右分栏构图。

完全依照参考图中人物的五官、穿着、配饰以及一些特征（比如疤痕、纹身、发型），不要有任何添加，也不要有任何删除，保证五官的清晰和准确。

【左栏 · 面部特写】
仅头部与面部特写。脸（含必要发际到下巴）须约占左栏面积 95%。超写实皮肤：毛孔、轻微肤色不均、绒毛与自然瑕疵。眼神看向镜头。

【右栏 · 同一行三个等宽竖槽】
槽1：正面全身站立。
槽2：背面全身站立。禁止侧面全身。
槽1 脸部用与背景同色的实心 #808080 方块遮挡五官（禁止纯黑块）。

【整体风格】
影棚均光、轻微立体感、8K、真实摄影质感，干净设定表，背景 #808080。

【禁止显示】
纯白背景，渐变背景，侧面全身，纯黑遮脸条，塑料皮肤，磨皮，卡通，插画，3D渲染，模糊，完美皮肤，娃娃脸，畸形手指，多余肢体，场景化杂乱背景。`,
  `[style_mode, e.g., A cinematic, photorealistic character design sheet] of [CHARACTER_DESCRIPTION, e.g., a young noblewoman with freckles, wavy blonde hair in an ornate updo adorned with deep burgundy peonies and pearl pins].

- Layout & Composition:
A 2x2 grid quad-split concept design sheet on a solid muted slate-gray background (#3E4652) with thin, delicate divider lines and borders.
At the very top, centered elegant serif text reading "[TITLE] — [SUBTITLE]".

The layout consists of four quadrants:
1. Top-Left: "FACE FRONT" - A close-up portrait of the character's front face, gazing slightly up and forward. Shows intricate earrings, high lace collar, and ornate floral tapestry on the high collar. Annotated at the bottom with "FACE FRONT".
2. Top-Right: "FACE SIDE" - A close-up profile (side view) portrait of the character, showing the intricate updo, profile of the face, and ornate high-neck collar. Annotated at the bottom with "FACE SIDE".
3. Bottom-Left: "BODY FRONT (NO FACE)" - A full-body front view of the character wearing [OUTFIT_DESCRIPTION, e.g., an elaborate historical Victorian/Aristocratic gown with layered lace ruffles, puffed sleeves, floral patterns, and lace-up victorian boots]. Only the facial features are entirely blank/featureless (acting as a mannequin/dress form). Preserve the character's original hairstyle, hairline, full hair silhouette, and all original hair accessories, consistent with the FACE FRONT, FACE SIDE, and BACK views. The blank facial area must not erase or cover any hair; do not turn the character into a bald or hairless mannequin. The character is standing gracefully. Annotated at the bottom with "BODY FRONT (NO FACE)".
4. Bottom-Right: "BACK" - A full-body view from the back, showcasing the same [OUTFIT_DESCRIPTION] from the rear, showing the back of the floral hairstyle, corset-style lacing, rear layers, and heels. Annotated at the bottom with "BACK".

- Visual Details & Aesthetics:
Rich, vintage, ornate, and highly detailed textures of lace, velvet, tapestry, and pearls. Highly cinematic lighting, desaturated, moody tone. Small ornate decorative accents and thin horizontal lines underlining all annotations ("FACE FRONT", "FACE SIDE", "BODY FRONT (NO FACE)", "BACK"). Text should be small, elegant, serif, uppercase. Authentic camera photograph quality with slight grain.`,
  `Create a 9:16 portrait character reference sheet of the same subject shown in the attached reference image.

REFERENCE FIDELITY
Use the attached image as the source of truth for the character's identity, facial features, apparent age, skin tone, body proportions, hairstyle, hair color, clothing, footwear, accessories, and distinctive marks. Preserve the visible garment shapes, layers, colors, materials, patterns, and construction. Preserve the reference image's visual style, whether photographic, illustrated, animated, or otherwise stylized. Do not impose a different era, costume, hairstyle, decorative theme, or rendering style. Infer only necessary unseen areas conservatively from the visible design; do not introduce new garments or accessories.

LAYOUT
One 9:16 portrait canvas with a clean 2x2 grid, four separate panels, a solid muted slate-gray background (#3E4652), and thin divider lines. Keep the same character and outfit consistent across all four panels. Use only the four panel labels below; do not invent a character name or add placeholder text.

1. Top-left — FACE FRONT
A front-facing close-up of the head and face, showing the original facial features, hairline, hairstyle, and visible accessories clearly. Keep the head inside the panel. Label: FACE FRONT.

2. Top-right — FACE SIDE
A true side-profile close-up of the same head, clearly showing the facial profile and the original hairstyle and accessories from the side. Label: FACE SIDE.

3. Bottom-left — BODY FRONT (NO FACE)
A full-body front view, standing naturally with the entire silhouette visible from the top of the hair to the feet. Reproduce the reference outfit and all visible accessories accurately. Only the facial features are blank/featureless: preserve the original head shape, skin tone, ears, hairstyle, hairline, full hair silhouette, and hair accessories. The blank face must not erase or cover hair or turn the figure into a bald mannequin. Label: BODY FRONT (NO FACE).

4. Bottom-right — BACK
A full-body rear view of the same character and outfit, showing the back of the original hairstyle, clothing, footwear, and accessories. Keep the entire silhouette visible from the top of the hair to the feet. Keep unseen back details consistent with the visible reference design. Label: BACK.

PRESENTATION
Clear, even lighting and legible details, with the reference colors and material qualities preserved. Keep each view within its own panel, without overlapping figures, cropped limbs, extra subjects, or background scenery. Use small, clean uppercase serif labels and simple thin rules; keep attention on the character.`,
  `Create a 9:16 portrait character reference sheet of the same subject shown in the attached reference image.

REFERENCE FIDELITY
Use the attached image as the source of truth for the character's identity, facial features, apparent age, skin tone, body proportions, hairstyle, hair color, clothing, footwear, accessories, and distinctive marks. Preserve the visible garment shapes, layers, colors, materials, patterns, and construction. Preserve the reference image's visual style, whether photographic, illustrated, animated, or otherwise stylized. Do not impose a different era, costume, hairstyle, decorative theme, or rendering style. Infer only necessary unseen areas conservatively from the visible design; do not introduce new garments or accessories.

LAYOUT
One 9:16 portrait canvas with a clean 2x2 grid, four separate panels, a solid muted slate-gray background (#3E4652), and thin divider lines. Keep the same character and outfit consistent across all four panels. Use only the four panel labels below; do not invent a character name or add placeholder text.

1. Top-left — FACE FRONT
A front-facing close-up of the head and face, showing the original facial features, hairline, hairstyle, and visible accessories clearly. Keep the head inside the panel. Label: FACE FRONT.

2. Top-right — FACE SIDE
A true side-profile close-up of the same head, clearly showing the facial profile and the original hairstyle and accessories from the side. Label: FACE SIDE.

3. Bottom-left — BODY FRONT
Show the character standing naturally, facing straight ahead. Enlarge the figure until the top edge of this panel crosses the upper neck just below the chin. The neck and collar are visible as in the reference, with the chin and entire face above the frame. Keep both shoulders, arms, hands, legs, and feet inside the panel, with the soles just above the label. Reproduce the visible outfit and accessories accurately. Label: BODY FRONT.

4. Bottom-right — BACK
A full-body rear view of the same character and outfit, showing the back of the original hairstyle, clothing, footwear, and accessories. Center the figure horizontally. The full silhouette from the top of the hair to the soles should occupy about 75% of the available image height above the label. Align the soles with those in BODY FRONT, leaving more space above the head. Keep unseen back details consistent with the visible reference design. Label: BACK.

PRESENTATION
Clear, even lighting and legible details, with the reference colors and material qualities preserved. Clip each view at its own panel border. Give each panel a narrow label strip along the bottom. Keep the background free of scenery and extra subjects. Use small, clean uppercase serif labels and simple thin rules; keep attention on the character.`,
  `Create a 9:16 portrait character reference sheet of the same subject shown in the attached reference image.

REFERENCE FIDELITY
Use the attached image as the source of truth for the character's identity, facial features, apparent age, skin tone, body proportions, hairstyle, hair color, clothing, footwear, accessories, and distinctive marks. Preserve the visible garment shapes, layers, colors, materials, patterns, and construction. Preserve the reference image's visual style, whether photographic, illustrated, animated, or otherwise stylized. Do not impose a different era, costume, hairstyle, decorative theme, or rendering style. Infer only necessary unseen areas conservatively from the visible design; do not introduce new garments or accessories.

LAYOUT
One 9:16 portrait canvas with a clean 2x2 grid, four separate panels, a solid muted slate-gray background (#3E4652), and thin divider lines. Keep the same character and outfit consistent across all four panels. Use only the four panel labels below; do not invent a character name or add placeholder text.

1. Top-left — FACE FRONT
Frame the head straight on in a tight close-up. From the top of the hair to the tip of the chin, the head should fill 85–90% of the image height above the label. Keep the entire head inside the panel with a slim margin above the hair and only a little neck and shoulder visible. Show the original facial features, hairline, hairstyle, and accessories clearly. Label: FACE FRONT.

2. Top-right — FACE SIDE
Use the same tight framing for a true side profile. From the top of the hair to the tip of the chin, the head should fill 85–90% of the image height above the label. Keep the nose, chin, and back of the head inside the panel. Match the eye level and slim top margin of FACE FRONT, with only a little neck and shoulder visible. Show the original hairstyle and accessories from the side. Label: FACE SIDE.

3. Bottom-left — BODY FRONT
Show the character standing naturally, facing straight ahead. Enlarge the figure until the top edge of this panel crosses the upper neck just below the chin. The neck and collar are visible as in the reference, with the chin and entire face above the frame. Keep both shoulders, arms, hands, legs, and feet inside the panel, with the soles just above the label. Reproduce the visible outfit and accessories accurately. Label: BODY FRONT.

4. Bottom-right — BACK
A full-body rear view of the same character and outfit, showing the back of the original hairstyle, clothing, footwear, and accessories. Center the figure horizontally. The full silhouette from the top of the hair to the soles should occupy about 92% of the available image height above the label. Leave a narrow margin above the hair and align the soles with those in BODY FRONT, just above the label strip. Keep unseen back details consistent with the visible reference design. Label: BACK.

PRESENTATION
Clear, even lighting and legible details, with the reference colors and material qualities preserved. Clip each view at its own panel border. Give each panel a narrow label strip along the bottom. Keep the background free of scenery and extra subjects. Use small, clean uppercase serif labels and simple thin rules; keep attention on the character.`,
]
