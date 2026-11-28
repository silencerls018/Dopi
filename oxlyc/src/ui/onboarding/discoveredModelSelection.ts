type CatalogModel = {
  vendorKey: string
  modelKey: string
  kind?: string
  meta?: unknown
}

/** Failed/pending discovered entries must pass verification before they can be enabled. */
export function needsDiscoveredModelVerification(existing: CatalogModel[], vendorKey: string, modelKey: string): boolean {
  const model = existing.find(item => item.vendorKey === vendorKey && item.modelKey === modelKey)
  if (!model) return true
  const meta = model.meta as { adapter?: { activeRevision?: string; configuredRevision?: string }; parameters?: unknown[]; parameterControls?: unknown[]; modelListMetadata?: unknown } | undefined
  // Upgrade the two models imported before parameter-aware discovery, even through the legacy add path.
  if (vendorKey === 'apimart' && /^gpt-image-2\.5-(flare|sunburst)$/.test(modelKey) && !meta?.modelListMetadata) return true
  return Boolean(meta?.adapter && ((!meta.adapter.activeRevision && !meta.adapter.configuredRevision) ||
    (model.kind !== 'text' && !meta.parameters?.length && !meta.parameterControls?.length)))
}
