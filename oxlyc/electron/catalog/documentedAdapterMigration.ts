import { apimartAdapter } from '../providerAdapter/apimartAdapter';
import type { CatalogState } from './types';

/** Offline upgrade of existing imports. Never enables a disabled model or replaces custom calls. */
export function migrateDocumentedAdapters(state: CatalogState, now = new Date().toISOString()): CatalogState {
  const mappings = [...state.mappings];
  const models = state.models.map(model => {
    const vendor = state.vendors.find(item => item.key === model.vendorKey);
    if (!vendor || model.customCall?.script) return model;
    const draft = apimartAdapter(vendor, [model]);
    const candidate = draft?.models[0];
    if (!candidate) return model;
    const meta = model.meta && typeof model.meta === 'object' ? model.meta as Record<string, unknown> : {};
    const routes = mappings.filter(item => item.vendorKey === model.vendorKey && (!item.modelKey || item.modelKey === model.modelKey));
    const hasCustomRoute = routes.some(route => {
      const documented = candidate.modes.find(mode => mode.taskKind === route.taskKind);
      return !documented || route.create.method !== documented.create.method || route.create.path !== documented.create.path;
    });
    if (hasCustomRoute) return model;
    const keepControls = routes.length > 0 && (Array.isArray(meta.parameters) || Array.isArray(meta.parameterControls));
    // User-authored/curated routes remain authoritative. Repair only missing routes,
    // plus the exact shared query path which used to discard extra images.
    let added = false;
    for (const mode of candidate.modes) {
      const existing = mappings.find(item => item.vendorKey === model.vendorKey && item.taskKind === mode.taskKind && (!item.modelKey || item.modelKey === model.modelKey));
      if (existing) {
        let upgraded = existing;
        if (existing.query?.path === '/v1/tasks/{{providerMeta.task_id}}' && existing.query.response_mapping?.image_url === 'data.result.images.0.url.0') {
          upgraded = { ...upgraded, query: { ...existing.query, response_mapping: { ...existing.query.response_mapping, image_url: 'data.result.images[*].url' } }, updatedAt: now };
        }
        const body = existing.create.body as Record<string, unknown> | undefined;
        if (existing.taskKind === 'image_edit' && body?.image_urls === '{{request.params.image_urls}}') {
          upgraded = { ...upgraded, create: { ...existing.create, body: { ...body, image_urls: '{{request.params.reference_images}}' } }, updatedAt: now };
        }
        mappings[mappings.indexOf(existing)] = upgraded;
        continue;
      }
      if (keepControls) continue;
      mappings.push({
        id: 'documented-' + model.vendorKey + '-' + model.modelKey + '-' + mode.taskKind,
        vendorKey: model.vendorKey, modelKey: model.modelKey, taskKind: mode.taskKind,
        name: candidate.labelZh + ' · ' + mode.taskKind, enabled: true,
        create: mode.create, query: mode.query, statusMapping: mode.statusMapping, createdAt: now, updatedAt: now,
      });
      added = true;
    }
    const oldAdapter = meta.adapter && typeof meta.adapter === 'object' ? meta.adapter as Record<string, unknown> : {};
    // Existing custom controls and routes are not silently rewritten by this upgrade.
    if (!added && (Array.isArray(meta.parameters) || Array.isArray(meta.parameterControls))) return model;
    return { ...model, updatedAt: now, meta: {
      ...meta, parameters: candidate.parameters,
      ...(candidate.fixedOutputCount ? { fixedOutputCount: candidate.fixedOutputCount } : {}),
      ...(Array.isArray(meta.parameterControls) ? { parameterControls: candidate.parameters } : {}),
      imageOptions: { ...(meta.imageOptions as object || {}), supportsReferenceImages: candidate.modes.some(mode => mode.taskKind === 'image_edit') },
      adapter: {
        ...oldAdapter, state: oldAdapter.activeRevision ? oldAdapter.state : 'configured',
        configuredRevision: 'documented-apimart-images-v1', parameterSources: draft!.sources.map(source => source.url),
        ...(oldAdapter.state === 'failed' ? { lastVerification: oldAdapter } : {}),
        modes: oldAdapter.activeRevision ? oldAdapter.modes : candidate.modes.map(mode => ({ taskKind: mode.taskKind, state: 'configured', attempts: 0 })),
        updatedAt: now,
      },
    } };
  });
  return { ...state, models, mappings };
}

/** Refresh only the controls owned by our documented MJ adapter. No network or route changes. */
export function migrateDocumentedParameterControls(state: CatalogState, now = new Date().toISOString()): CatalogState {
  return { ...state, models: state.models.map(model => {
    if (model.modelKey !== 'midjourney' || model.customCall?.script) return model;
    const vendor = state.vendors.find(item => item.key === model.vendorKey);
    if (!vendor) return model;
    const candidate = apimartAdapter(vendor, [model])?.models[0];
    if (!candidate?.parameters) return model;
    const meta = model.meta as Record<string, unknown> | undefined;
    const adapter = meta?.adapter as Record<string, unknown> | undefined;
    if (!meta || !adapter || !(Array.isArray(adapter.parameterSources) && adapter.parameterSources.includes('https://docs.apimart.ai/en/api-reference/images/midjourney/imagine'))) return model;
    const old = meta.parameters as Array<{ key: string }> | undefined;
    if (!Array.isArray(old) || old.length !== candidate.parameters.length || old.some(control => !candidate.parameters!.some(next => next.key === control.key))) return model;
    // A separate custom control set or custom protocol remains authoritative.
    if (meta.parameterControls && JSON.stringify(meta.parameterControls) !== JSON.stringify(old)) return model;
    const routes = state.mappings.filter(route => route.vendorKey === model.vendorKey && (!route.modelKey || route.modelKey === model.modelKey));
    if (!routes.length || routes.some(route => route.create.method !== 'POST' || route.create.path !== '/v1/midjourney/generations'
      || candidate.parameters!.some(control => (route.create.body as Record<string, unknown> | undefined)?.[control.key] !== `{{request.params.${control.key}}}`))) return model;
    if (meta.fixedOutputCount === candidate.fixedOutputCount && JSON.stringify(old) === JSON.stringify(candidate.parameters)) return model;
    return { ...model, updatedAt: now, meta: { ...meta, parameters: candidate.parameters,
      ...(Array.isArray(meta.parameterControls) ? { parameterControls: candidate.parameters } : {}),
      fixedOutputCount: candidate.fixedOutputCount,
    } };
  }) };
}
