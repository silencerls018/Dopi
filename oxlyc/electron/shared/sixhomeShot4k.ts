import { readSixhomeImageWireParam } from '../catalog/sixhomeImageContract'

/** Only an explicitly bound Sixhome shot edit, or its saved query, has a delivery-size contract. */
export function sixhomeShot4kDelivery(vendorKey: string | undefined, request: { kind: string; extras?: Record<string, unknown> }) {
  const extras = request.extras
  return vendorKey === 'sixhome' && request.kind === 'image_edit' && (extras?.shotBlocking4kDelivery === true ||
    (extras?.shotBlockingWhiteBase === true && readSixhomeImageWireParam(extras, 'quality') === '2160p' &&
      readSixhomeImageWireParam(extras, 'aspectRatio') === '16:9'))
}
