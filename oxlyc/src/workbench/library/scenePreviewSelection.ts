export type ScenePreviewImage = { url: string; createdAt: number }

/** 场次卡固定取三张：最早、中间、最新；同一 URL 只算一次。 */
export function selectScenePreviewImages(images: readonly ScenePreviewImage[]): string[] {
  const ordered = Array.from(
    new Map(
      [...images]
        .sort((left, right) => left.createdAt - right.createdAt)
        .map((item) => [item.url, item] as const),
    ).values(),
  )
  if (ordered.length <= 3) return ordered.map((item) => item.url)
  return [ordered[0].url, ordered[Math.floor((ordered.length - 1) / 2)].url, ordered[ordered.length - 1].url]
}
