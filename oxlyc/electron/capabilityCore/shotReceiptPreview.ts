import fs from 'node:fs/promises'
import { projectDirById } from '../projects/repository'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES } from '../shared/canvasAttachments'
import { resolveAttachmentAsset } from './canvasAttachmentReader'
import { resizeAttachmentImage } from './canvasAttachmentMedia'

/** Return only the image actually delivered by this project-scoped generation request. */
export async function shotReceiptPreview(projectId:string, args:Record<string,unknown>, value:unknown) {
  const receipt=value as {status?:string;nodeId?:string;targetCanvasId?:string;blockingForVideoNodeId?:string;
    assets?:Array<{type?:string;url?:string}>} | null
  const imageId=args.nodeId ?? args.imageNodeId, videoId=args.blockingForVideoNodeId ?? args.videoId
  if (typeof imageId!=='string' || typeof videoId!=='string' || typeof args.targetCanvasId!=='string' ||
    receipt?.status!=='succeeded' || receipt.nodeId!==imageId || receipt.blockingForVideoNodeId!==videoId ||
    receipt.targetCanvasId!==args.targetCanvasId) return
  const asset=receipt.assets?.[0]
  if (asset?.type!=='image' || typeof asset.url!=='string') return
  try {
    const root=projectDirById(projectId)
    if (!root) return
    const file=await resolveAttachmentAsset(asset.url,projectId,root)
    if ((await fs.stat(file)).size>CANVAS_ATTACHMENT_FILE_MAX_BYTES) return
    const bytes=await fs.readFile(file)
    if (!sniffMediaContentType(bytes.subarray(0,1024))?.startsWith('image/')) return
    const image=await resizeAttachmentImage(bytes)
    return {type:'image' as const,mimeType:'image/jpeg' as const,data:image.bytes.toString('base64')}
  } catch {
    // A missing/unsupported preview never invalidates a successful paid delivery or authorizes a retry.
    return
  }
}
