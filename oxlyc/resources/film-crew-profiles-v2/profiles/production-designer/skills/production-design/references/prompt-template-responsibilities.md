# 视频节点的创作分工

## 开场与收尾接戏

导演用门、窗、桌沿等锚点确定站位和走位。摄影提交第一镜 initial、每镜完整 worldContinuity.end，含画外状态；位置变化在 movements 给出实际行动依据。连续切镜或分段沿用上一镜尾态。剧本明确跳时或换场才给 transition 和新 initial。快照字段用具体短语，未变沿用原值；正文收尾仅列相对本节点开场的真实变化。

## 素材与声音规则

导演 references.name 具名，description 用一句写稳定可见特征。美术 assets.name 与导演一致，详细设计留在生图 prompt、promptEn。造型一致时摄影 appearance 逐字复用同名人物卡的造型短句，由程序在素材卡展示一次；没有匹配的卡或造型有变化时，快照写当时真实外观。仅需美术的条目标 assetRequired:true。程序加入声音规则。

## 逐镜拍摄

- 表演指导在 events.text 写“姓名＋本拍动作或反应＋必要台词”。短句优先，长台词逐字保留，正在进行的表演接准姿态、接触和语气停顿。摄影以 performanceTimeline 排本节点的片段及并行反应。
- 摄影让画面字段合读成一句。cameraPosition 写机位，framing 写景别与主体，层次字段仅补独有的遮挡或方位。lens 选广角或长焦，movement、focus、endFraming 分别写运动、清晰对象和落幅。title 用短语，summary 短句符合实际站姿、坐姿及位置。
- 声光尽量一句。sound 写新增的可听声源与触发，lighting 和 lightingChange 说明本镜可见受光及变化。稳定的现场声与光照在开场交代。

同一动作或台词跨节点时，segmentText 逐字接续；不可拆的 continuityGroup 留在同组。每组最多30秒，environmentOnly 可用于纯环境镜；只有实际绑定的图像才作为该组首镜硬首帧。摄影继续按[空间连续性](spatial-continuity.md)核对轴线、视线及画内外位置。
