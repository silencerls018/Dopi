import type { AssetRef } from '../../../assets/assetTypes'
import type { CThinkUploadAsset } from './simpaiRunPayload'

function blobToUpload(blob: Blob, name: string): Promise<CThinkUploadAsset> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error('读取素材失败'))
    reader.onload = () =>
      resolve({
        name,
        mime: blob.type || 'application/octet-stream',
        size: blob.size,
        dataUrl: String(reader.result || ''),
      })
    reader.readAsDataURL(blob)
  })
}

export async function fileToUpload(file: File): Promise<CThinkUploadAsset> {
  return blobToUpload(file, file.name)
}

export async function assetRefToUpload(asset: AssetRef): Promise<CThinkUploadAsset> {
  const response = await fetch(asset.renderUrl)
  if (!response.ok) throw new Error(`读取项目素材失败（${response.status}）`)
  return blobToUpload(await response.blob(), asset.name)
}
