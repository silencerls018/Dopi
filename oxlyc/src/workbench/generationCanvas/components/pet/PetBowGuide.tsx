import React from 'react'
import type { WorkLook } from './petWardrobe'

/** Shares the illustration's 308-unit coordinate space, even while mirrored
 * or tilted. Keep it inside the element that actually displays the picture. */
export function PetBowGuide({ work }: { work?: WorkLook }) {
  return <svg data-pet-bow-guide="" data-outfit={work?.outfit} data-action={work?.action}
    viewBox="0 0 308 308" aria-hidden="true" focusable="false" />
}
