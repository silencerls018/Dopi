import { cn } from '../../utils/cn'
import { OxlycImage } from '../../design/media'
import { useFilmstrip } from '../../media/useFilmstrip'
import type { AssetRef } from './assetTypes'

/**
 * 视频素材封面的唯一渲染点（素材库瀑布流 / 方格 / 选择器共用）。
 *
 * 为什么需要它：导入的视频没有 thumbUrl（导入链路不抽封面），此前一律是空灰块——
 * 素材库里所有视频长得一模一样，用户认不出哪个是哪个，等于"看不到素材"（2026-08-01 真机实测）。
 * 复用时间轴那份胶片条缓存（16 帧拼条，落 .oxlyc/cache 不进素材库），取第 1 格当封面：
 * 同一个视频在时间轴和素材库只抽一次。
 */
export function AssetVideoCover({ asset, className }: { asset: AssetRef; className?: string }): React.JSX.Element {
  // 始终后台抽高清胶片条：厂商 thumbnailUrl 只做即时占位，常见尺寸太小，素材卡放大后会发糊。
  const filmstrip = useFilmstrip(
    asset.renderUrl,
    asset.origin.source === 'project' ? asset.origin.projectId : undefined,
  )

  if (filmstrip?.status === 'ready') {
    return (
      <div
        className={cn('h-full w-full bg-oxlyc-ink-05', className)}
        style={{
          backgroundImage: `url(${JSON.stringify(filmstrip.url)})`,
          // 条图含 tiles 格：放大 tiles 倍后停在第 1 格 = 视频首帧
          backgroundSize: `${filmstrip.tiles * 100}% 100%`,
          backgroundPosition: 'left center',
          backgroundRepeat: 'no-repeat',
        }}
        aria-hidden="true"
      />
    )
  }
  if (asset.thumbUrl) {
    return <OxlycImage className={cn('h-full w-full object-cover', className)} src={asset.thumbUrl} alt={asset.name} />
  }
  return <div className={cn('h-full w-full bg-oxlyc-ink-05', className)} aria-hidden="true" />
}
