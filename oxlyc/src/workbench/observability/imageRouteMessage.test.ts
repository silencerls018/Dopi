import { describe, expect, it } from 'vitest'
import { chatImageFallbackOperation } from '../../../electron/catalog/imageRouteFallback'
import { NEWAPI_IMAGE_CREATE_OP, NEWAPI_IMAGE_EDIT_OP } from '../../../electron/catalog/newapiTransport'
import { categorizeVendorFailure, encodeVendorErrorMessage, VendorRequestError } from '../../../electron/vendor/vendorHttp'
import i18n from '../../i18n'
import { classifyGenerationError } from './classifyError'

function checkFailure(httpStatus: number, upstreamMsg: string) {
  const error = new VendorRequestError('Provider request failed', {
    vendorKey: 'relay', url: 'https://relay.invalid/v1/images/generations', method: 'POST',
    httpStatus, upstreamMsg, ...categorizeVendorFailure(httpStatus),
  })
  return {
    fallback: chatImageFallbackOperation(error, NEWAPI_IMAGE_CREATE_OP, 'text_to_image'),
    report: classifyGenerationError(encodeVendorErrorMessage(error)),
  }
}

describe('image endpoint failures across the desktop bridge', () => {
  it.each(['zh-CN', 'en'])('reports access restrictions without claiming a retry in %s', async locale => {
    const previous = i18n.language
    try {
      await i18n.changeLanguage(locale)
      for (const message of ['该分组未开通生图接口', 'Image generation is not enabled for this group']) {
        for (const status of [403, 500]) {
          const { fallback, report } = checkFailure(status, message)
          expect(fallback).toBe(status === 403 ? NEWAPI_IMAGE_EDIT_OP : null)
          expect(report).toMatchObject({ kind: 'image-route-disabled', primary: 'open-model-access', providerMessage: message })
          expect(report.hint).toMatch(locale === 'en' ? /group/i : /分组/)
          expect(report.hint).not.toMatch(/已自动|改走|已重试|retried|switched|Ark/i)
        }
      }
    } finally {
      await i18n.changeLanguage(previous)
    }
  })

  it.each([['模型未开通', 'model-not-open'], ['invalid api key', 'auth']])('does not switch routes for %s', (message, kind) => {
    const { fallback, report } = checkFailure(403, message)
    expect(fallback).toBeNull()
    expect(report.kind).toBe(kind)
  })
})
