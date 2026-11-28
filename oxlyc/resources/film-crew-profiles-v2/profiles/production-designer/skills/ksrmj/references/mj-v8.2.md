# MJ 8.2 适配说明

核验日期：2026-10-20。以下适用于官方 Midjourney；Neo 等平台的模型、参数转译和 Edit 入口应按实际能力确认，不能根据版本标签推定全部可用。

## 生成与参数

官方将 V8.2 的主要变化描述为审美、图像质量与个性化改进，没有要求推翻原有自然语言描述方法。保持主体、关系、必需元素与可见设计清楚；提示词长短由复杂度决定。

- 明确使用 8.2 时写 `--v 8.2`，Raw 使用当前文档写法 `--raw`。
- `--ar` 按资产用途选择，场景不必全部宽银幕，人物和道具也不必套固定比例。
- `--s 100` 是默认起点，不是经过本项目验证的最优值；按需要比较更克制或更有风格的结果。记录个性化／风格参考是否启用，避免误判提示词作用。
- `--hd` 按清晰度需求和实际生成预算选择，不因技能默认而批量开启。
- 原包 `--preview` 未见于核验时的官方参数表，官方版默认不输出；仅在目标平台明确支持时使用。
- 正文以正面可见描述为主，排除项按本图需要放入 `--no`；不强制凑固定数量，也不把本任务需要的元素列入排除。
- 旧参考范例里的 `--v 8.1` 不能原样带入新提示词。正式创作不自动发起付费 A/B 测试。

场景探索的参数示例：`--v 8.2 --ar 21:9 --raw --s 100`。这是示例，不是所有资产的默认方案。非 MJ 模型不输出这些参数。

## 生成、普通垫图与编辑

纯文字生成或普通 Image Prompt：描述希望得到的完整画面，图片提供内容、构图或色彩参考；不要假定普通垫图能逐项精确编辑。

进入实际可用的 Edit Model 后：可直接写“保留哪些内容、修改哪些内容、修改成什么”，也可描述目标画面。官方说明最多使用四张编辑参考图，并支持局部修改、扩图；当前同时兼容 8.1 和 8.2，不把它误称为 8.2 独占功能。只有实际附图后才可按图片顺序指代。

示例：保留已上传人物的面孔、性别、姿态和构图，将外套改为磨损的深灰织物，保留指定徽记。实际需要必须来自当前任务，示例中的衣服和徽记不是通用要求。

可在 MJ 内部编辑，也可使用已选定且实际可用的其他编辑模型；不预设所有图都必须转 GPT，不保证人脸、文字或结构必然一致。双语提示词使用同一设计意图与相同参数，不能靠换语言偷偷改方案。

## 官方依据

- [V8.2 发布说明](https://updates.midjourney.com/version-8-2/)
- [版本与兼容性](https://docs.midjourney.com/hc/en-us/articles/32199405667853-Version)
- [Raw](https://docs.midjourney.com/hc/en-us/articles/32634113811853-Raw)
- [Stylize](https://docs.midjourney.com/hc/en-us/articles/32196176868109-Stylize)
- [参数表](https://docs.midjourney.com/hc/en-us/articles/32859204029709-Parameter-List)
- [提示词基础](https://docs.midjourney.com/hc/en-us/articles/32023408776205-Prompt-Basics)
- [Describe 的 V8.1／V8.2 长提示词支持](https://docs.midjourney.com/hc/en-us/articles/32497889043981-Describe)
- [Image Prompts](https://docs.midjourney.com/hc/en-us/articles/32040250122381-Image-Prompts)
- [Edit Model](https://docs.midjourney.com/hc/en-us/articles/48495453462797-Edit-Model)
