import { Drawer, Modal, type DrawerProps, type ModalProps } from '@mantine/core'
import { cn } from '../utils/cn'
import { DotMatrixIcon } from '../ui/app-shell/DotMatrixIcon'
import './feedback.css'

export type DesignModalProps = ModalProps
export type DesignDrawerProps = DrawerProps

export function DesignModal({ className, classNames, closeButtonProps, radius = 'md', ...props }: DesignModalProps): React.JSX.Element {
  const rootClassName = cn('tc-design-modal', 'font-oxlyc-sans text-oxlyc-ink', className)

  return <Modal
    {...props}
    className={rootClassName}
    radius={radius}
    closeButtonProps={{ icon: <DotMatrixIcon name="close" size={18} />, ...closeButtonProps }}
    classNames={{
      ...classNames,
      content: cn('oxlyc-modal__content', classNames?.content),
      header: cn('oxlyc-modal__header', classNames?.header),
      title: cn('oxlyc-modal__title', classNames?.title),
      body: cn('oxlyc-modal__body', classNames?.body),
      close: cn('oxlyc-feedback__close', classNames?.close),
      overlay: cn('oxlyc-modal__overlay', classNames?.overlay),
    }}
  />
}

export function DesignDrawer({ className, ...props }: DesignDrawerProps): React.JSX.Element {
  const rootClassName = cn('tc-design-drawer', 'font-oxlyc-sans text-oxlyc-ink', className)

  return <Drawer {...props} className={rootClassName} />
}
