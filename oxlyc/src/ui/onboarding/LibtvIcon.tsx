import React from 'react'
import logo from '../../assets/account-login/libtv.png'

// Official LibTV app icon: https://www.liblib.tv/pwa/libtv/apple-touch-icon-180.png
export function LibtvIcon({ size = 24, className = '' }: { size?: number; className?: string }): JSX.Element {
  return <img src={logo} alt="" aria-hidden="true" width={size} height={size}
    className={`shrink-0 rounded-oxlyc-sm object-contain ${className}`} />
}
