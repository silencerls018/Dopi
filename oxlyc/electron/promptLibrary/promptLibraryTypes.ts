// 「我的提示词库」数据形态（单一真相源）。
export type PromptMediaType = "image" | "video";

/** 提示词的参考图（网页提取的截图/原图；2026-07-22 素材面收敛随迁字段）。 */
export type PromptReferenceImage = {
  url: string;
  title?: string;
  sourceUrl?: string;
};

/** 用户保存的完整提示词条目。 */
export type LibraryPrompt = {
  id: string;
  title: string;
  prompt: string;
  mediaUrl: string;
  mediaType: PromptMediaType;
  /** 这条提示词产出的是图还是视频(决定送上画布建哪种节点)。 */
  promptType: PromptMediaType;
  origin: "user";
  source: string;
  sourceId: string;
  sourceUrl: string;
  /** 用户条目最近更新时间（ISO）。 */
  updatedAt?: string;
  /** Separate text/media baselines protect local edits during explicit sync. */
  sharedPrompt?: {
    id: string; fingerprint: string;
    coverFingerprint?: string; referencesFingerprint?: string;
    localCoverEdited?: boolean; localReferencesEdited?: boolean;
  };
  /** 分类/来源标签(如「网页提取」「画面复刻」;素材盒自定义分类迁移也落这)。 */
  tags?: string[];
  /** 参考图(可多张;mediaUrl 取首图当封面)。 */
  referenceImages?: PromptReferenceImage[];
};
