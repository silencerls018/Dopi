import { confirmDialog } from '../../../design/confirmDialogStore'
import i18n from '../../../i18n'

/** One decision for the entire retry gesture, before issuing any spending grants. */
export function confirmRefundRetry() {
  return confirmDialog({
    title: i18n.t('generationCommon.observability.error.creditRefund.confirmTitle'),
    message: i18n.t('generationCommon.observability.error.creditRefund.confirmMessage'),
    confirmLabel: i18n.t('generationCommon.observability.error.creditRefund.confirmAction'),
  })
}
