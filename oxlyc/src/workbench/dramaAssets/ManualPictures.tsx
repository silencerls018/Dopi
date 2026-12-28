import { assetText } from './assetText'
import { useEffect, useRef, useState } from 'react'
import { IconChevronLeft, IconChevronRight, IconPhoto, IconPhotoPlus, IconPlus, IconX } from '@tabler/icons-react'
import { sortedPictures, type Picture } from './candidateUploads'

function PicturePreview({ picture, name }: { picture: Picture; name: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if ('url' in picture) { setUrl(picture.url); return }
    const local = URL.createObjectURL(picture)
    setUrl(local)
    return () => URL.revokeObjectURL(local)
  }, [picture])
  return url && <img src={url} alt="" loading="lazy" data-drama-preview-src={url} data-drama-preview-label={name || assetText('资产图片')} />
}

type FieldProps = {
  pictures: Picture[]
  name: string
  busy: boolean
  choose: (pictures: Picture[], replace?: boolean) => void
  openGallery: (trigger: HTMLButtonElement) => void
  clear: () => void
}

export function ManualImageField({ pictures, name, busy, choose, openGallery, clear }: FieldProps) {
  const upload = useRef<HTMLInputElement>(null)
  const replace = useRef(false)
  const single = pictures.length === 1
  const multiple = pictures.length > 1
  const action = multiple ? assetText('继续添加图片') : single ? assetText('更换图片') : assetText('上传图片')
  function browse(change: boolean) {
    replace.current = change
    upload.current?.click()
  }
  return <div className="manual-image-column">
    <div className="drama-manual-art">
      <button type="button" data-upload-image aria-label={action} onClick={() => browse(single)}
        onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
        onDrop={e => {
          e.preventDefault(); e.stopPropagation()
          if (e.dataTransfer.files.length && !busy) choose(sortedPictures(e.dataTransfer.files))
        }}>
        {single ? <><PicturePreview picture={pictures[0]} name={name} /><span>{assetText('更换图片')}</span></>
          : <><IconPhotoPlus size={28} stroke={1.5} aria-hidden="true" />{action}<small>{assetText('可多选或拖入图片')}</small></>}
      </button>
      {single && <button type="button" aria-label={assetText('移除图片')} title={assetText('移除图片')} onClick={clear}><IconX size={14} /></button>}
      <input type="file" hidden multiple ref={upload} aria-label={assetText('直接上传图片')} accept="image/*" onChange={e => {
        e.stopPropagation()
        const files = sortedPictures(e.target.files ?? [])
        e.target.value = ''
        if (files.length) choose(files, replace.current)
        replace.current = false
      }} />
    </div>
    {single && <button className="manual-image-library" type="button" onClick={() => browse(false)}>
      <IconPlus size={16} aria-hidden="true" />{assetText('继续添加图片')}
    </button>}
    <button className="manual-image-library" type="button" aria-label={assetText('选择图片')} onClick={e => openGallery(e.currentTarget)}>
      <IconPhoto size={16} aria-hidden="true" />{assetText('从素材中选择')}
    </button>
  </div>
}

export function CandidateOrder({ pictures, change }: { pictures: Picture[]; change: (next: Picture[]) => void }) {
  function move(from: number, to: number) {
    const next = pictures.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    change(next)
  }
  return <section className="manual-candidates" aria-label={assetText('候选图排序')}>
    <div><strong>{assetText('已选')} {pictures.length} {assetText('张')}</strong><small>{assetText('全部作为候选图，相同图片只保留一张')}</small>
      <button type="button" onClick={() => change([])}>{assetText('清空')}</button>
    </div>
    <ol>{pictures.map((picture, index) => {
      const label = assetText('第 ') + (index + 1) + assetText(' 张')
      return <li key={index} title={picture.name}>
        <PicturePreview picture={picture} name={picture.name} />
        <button type="button" aria-label={assetText('移除') + label} title={assetText('移除')} onClick={() => change(pictures.filter((_, i) => i !== index))}>
          <IconX size={14} />
        </button>
        <div>
          <button type="button" aria-label={assetText('前移') + label} title={assetText('前移')} disabled={!index} onClick={() => move(index, index - 1)}><IconChevronLeft size={15} /></button>
          <span>{index + 1}</span>
          <button type="button" aria-label={assetText('后移') + label} title={assetText('后移')} disabled={index === pictures.length - 1} onClick={() => move(index, index + 1)}><IconChevronRight size={15} /></button>
        </div>
      </li>
    })}</ol>
  </section>
}
