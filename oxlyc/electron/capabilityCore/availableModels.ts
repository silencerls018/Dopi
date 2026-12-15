import { readCatalog } from '../catalog/catalogStore'
import { imageTaskKindsForModel } from '../catalog/imageTaskKinds'
import { filterLibtvImageDirectory } from '../catalog/libtvImageDirectory'
import { projectRunningHubModelAccess } from '../catalog/runninghubAccess'
import { shotBlockingChoicesForModel } from '../shared/shotBlockingModelChoice'
import { isCatalogVendorConnected } from '../shared/catalogVendorConnection'
import type { BillingModelKind } from '../catalog/types'
import type { ImageTaskKind } from '../catalog/imageTaskKinds'

type AvailableModel={vendor:string;vendorName:string;modelKey:string;kind:BillingModelKind;label:string;
  imageTaskKinds?:ImageTaskKind[];shotBlockingChoices?:ReturnType<typeof shotBlockingChoicesForModel>}

export function listAvailableModels(includeImageTaskKinds=true) {
  const state=readCatalog()
  const vendors=new Map(state.vendors.filter(isCatalogVendorConnected).map(v=>[v.key,v]))
  const models=vendors.has('runninghub') ? projectRunningHubModelAccess(state) : state.models
  const listed=includeImageTaskKinds ? filterLibtvImageDirectory(models,state) : models
  return listed.flatMap<AvailableModel>(model=>{
    const supplier=vendors.get(model.vendorKey)
    if (!model.enabled || !supplier) return []
    const row={vendor:model.vendorKey,vendorName:supplier.name || model.vendorKey,modelKey:model.modelKey,
      kind:model.kind,label:model.labelZh || model.modelKey}
    if (!includeImageTaskKinds || model.kind!=='image') return [row]
    const imageTaskKinds=imageTaskKindsForModel(model,state.mappings)
    return [{...row,imageTaskKinds,shotBlockingChoices:shotBlockingChoicesForModel({...row,imageTaskKinds})}]
  })
}
