# 内置资产写词规范

## 使用范围

用户指定的 Skill、模板、手写词和本次明确要求优先，保留其语言、正文、参数与排版。下列约定用于默认的新资产写词。既有成品在重新排版、查看、导出时沿用原词。仅拆清单时第三列留空，暂时不生成提示词。

Dopi 提供的项目设定、当前造型、选定色板、原文摘句与本次指令共同决定画面。若应用只请求主体或指定字段，只提交所请求部分，其他段由应用合成。要求交付完整提示词时，每个资产或独立状态分别给出可直接使用的正文。

## 默认成品的结构

1. **影像形式**　真人电影以 `film still.` 开头。定格动画用 `Cinematic stop-motion movie still.`。其他媒介按项目设定写，整条保持同一表现形式。
2. **题材与风格**　用一句简短的英文概括本剧时代、地域、类型与基调。服装、技术和建筑以本剧为准。
3. **主体**　将当前资产的可见细节放进一对英文直双引号。引号内只写主体，方便用户单独复制。背景、取景、机位、尺度参照紧接在引号外。正文省略资产编号、剧中人名、场号和制作过程，画面里必须可读的文字除外。
4. **美术与材质**　结合项目设定写本项相关的形制、质地、工艺、比例及使用痕迹。真人实拍与手工定格采用各自的材质和光学质感。人物定妆图不带入剧情环境。
5. **配色与调色**　沿用当前选定或推荐的配色。未指定时，按项目题材与情绪选取协调方案。按顺序列出 `Color palette: #343D42 (Slate Charcoal), #597D94 (Muted Blue), …`，再说明阴影、中间调、过渡色、点缀和高光如何使用。按实际颜色数量分配，色名与色号对应。来源为标签链接时只保留六位色号。换色须同步替换色号、英文色名和调色描述。保留身份标志与关键道具的固有色。用户关闭配色时省略该段。
6. **光线与摄影**　写影响本图的主光、补光、反差、光晕、感光介质、镜头、景深、颗粒及最终质感。按当前影像形式选择合适的技术与描述，不套用示例的设备或时代。
7. **尾部参数**　完整模板默认以 `--ar 宽:高 --v 9` 收尾。用户指定比例、版本或其他参数时采用当前选择。遵循目标模型支持的参数形式，应用已单独传递的设置不重复注入请求。

完整正文默认使用英文，连续成段。按用户要求使用其他语言。双语时两版各自完整，分别标明语言。只交付最终正文，不带示例占位词、标签网址、解释、内部讨论或相互矛盾的画面要求。

## 各类画面

### 人物

普通单人定妆默认 9:16。明确年龄阶段、辨识特征、发型、体态、完整穿戴和材料。在主体引号后指定单人、同一人物只出现一次、纯灰色背景，无布景、剧情动作或多视图。按用户要求可用纯白、纯黑等背景。明确登记为群像时按实际人数和组合写。定稿后另做三视图时使用专门的三视图任务。

### 场景

默认 21:9，在主体引号后指定从高处向下 40° 俯拍、宽幅、无人。主体写清实际空间、前中后景、固定陈设、建筑结构与材质。昼夜和天气服从当前场次。避免剧情表演和应由独立道具图提供的细节。

### 道具

实物道具默认 16:9。主体写清轮廓、相对尺寸、结构、材质、工艺和磨损。在主体引号后指定纯灰色空间，完整展示道具。小件用自然比例的右手臂，大件用中性人体模型，在相同距离提供真实大小参照，二选一，避开关键细节。结合剧本中物件的真实使用者和已确认的尺度。无依据时不虚构精确尺寸。

需要直接贴入屏幕或文件的平面原稿、照片原稿按项目要求独立处理。正视、满幅、边缘平直，保留原文图字和版面，不放手臂或人体模型。需要沿用人物图制作照片时，按 `prop_edits` 记录底图与编辑要求。

## 沿用底图

同一人物的不同年龄阶段分别登记。换装用同一人物同一年龄阶段的定稿底图作图1，保持人物长相、发型、体型和构图，只调整指定服饰。已有服装参考图时才按顺序引用图2，仅取其衣物。在 `look_edits` 保存 `source_asset`、`edit_kind: "wardrobe"` 和具体穿戴改动。用户另有专用写法时保留原正文。伤妆、湿发或外观变化按具体改动写，普通接戏细节记在 `rows.state`。场景和道具的底图编辑也只描述需保留和改动的部分。参考图编辑按相应任务单独交付，避免反复添加基础定妆模板。

## 结构示例

以下示例仅说明字段位置。实际创作按当前项目和本项要求选择内容。归档示例《末班车》的旧前缀只保留在历史稿中。

```text
film still. Industrial frontier adventure. "A lean young courier with short dark curls, a scar through the left brow and a weathered wool coat over a linen shirt", single full-length portrait against a seamless neutral gray background, realistic proportions and tactile seams. Color palette: #273239 (Slate), #746152 (Umber), #D8C5A7 (Oat). Slate shadows, umber midtones and soft oat highlights. Broad diffused key light, gentle fill, fine film grain, natural lens falloff and photographic realism --ar 9:16 --v 9
```

```text
Cinematic stop-motion movie still. Gothic railway mystery. "A miniature vaulted station hall with iron trusses, a tiled concourse and frosted clerestory windows", elevated 40° downward camera angle, wide establishing view, no people, handcrafted plaster and weathered metal. Color palette: #262C31 (Coal), #737D76 (Sage Gray), #DFD5B6 (Parchment). Coal shadows, sage gray midtones and parchment highlights. Soft window light, restrained contrast and gentle macro lens falloff --ar 21:9 --v 9
```

```text
film still. Historical adventure. "A small cast bronze handbell with a worn oak handle and a visible hinged clapper", fully visible in a seamless neutral gray space with a right forearm alongside at the same depth for scale, engraved bronze and burnished wood. Color palette: #393533 (Ash Brown), #A47846 (Bronze), #E6DDC6 (Ivory). Ash brown shadows, bronze midtones and ivory highlights. Soft side light, controlled reflections, fine grain and crisp optical detail --ar 16:9 --v 9
```
