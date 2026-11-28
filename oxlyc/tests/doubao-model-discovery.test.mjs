import { test } from 'vitest';
import assert from 'node:assert/strict';
import { accountModelsFromClient, normalizeAccountModels } from '../resources/doubao-bridge/models.mjs';

const rows = [ ['9','自动',9], ['0','快速',0], ['3','专家',3], ['seed-lite-7b','豆包 2.1 Lite',10001] ];
function fixture(initialOpen = false) {
  let open=initialOpen, clicks=0, escapes=0;
  const config={model_list:{item_list:rows.map(([key,name,id])=>({model_item_key:key,name,item_id:id}))}};
  const item={__reactFiberTest:{memoizedProps:{config}}};
  const menu={querySelector:()=>open?item:null};
  const trigger={innerText:'自动\n高',getBoundingClientRect:()=>({width:30,height:20}),getAttribute:key=>key==='data-state'?(open?'open':'closed'):'menu'};
  const document={querySelector:()=>trigger,querySelectorAll:()=>[trigger],getElementById:()=>menu};
  return {client:{evaluate:async expression=>Function('document',`return ${expression}`)(document),click:async()=>{clicks++;open=true;},pressEscape:async()=>{escapes++;open=false;}},counts:()=>({open,clicks,escapes})};
}
test('returns models across modes without reading the visible conversation historical model',async()=>{
  const f=fixture();const models=await accountModelsFromClient(f.client);
  assert.deepEqual(models.map(row=>row.name),rows.map(row=>row[1]));
  assert.equal(models.find(row=>row.id==='9').isDefault,true);
  assert.equal(models.find(row=>row.id==='0').protocol.ndt,0);
  assert.deepEqual(f.counts(),{open:false,clicks:1,escapes:1});
});
test('preserves a menu the user already had open',async()=>{
  const f=fixture(true);await accountModelsFromClient(f.client);
  assert.deepEqual(f.counts(),{open:true,clicks:0,escapes:0});
});
test('does not invent a default when the current view points at a removed model',()=>{
  const models=normalizeAccountModels({current:'old-model',models:rows.map(([id,name,ndt])=>({id,name,protocol:{key:id,ndt,provider:''}}))});
  assert.equal(models.some(row=>row.isDefault),false);
  assert.throws(()=>normalizeAccountModels({models:[{id:'0',name:'快速',protocol:{key:'0'}}]}),/不完整/);
  assert.throws(()=>normalizeAccountModels({models:[models[0],models[0]]}),/重复/);
});
test('preserves object and JSON-encoded routing metadata for new models',()=>{
  for (const extraParams of [{provider_id:'provider',memory_profile:'256k'}, '{"provider_id":"provider","memory_profile":"256k"}']) {
    const [model]=normalizeAccountModels({models:[{id:'new-model',name:'新模型',protocol:{key:'new-model',ndt:10002,extraParams}}]});
    assert.equal(model.protocol.provider,'provider');
    assert.deepEqual(model.protocol.extraParams,{provider_id:'provider',memory_profile:'256k'});
  }
  for (const extraParams of ['not-json','null','[]',[],{provider_id:1}]) {
    assert.throws(()=>normalizeAccountModels({models:[{id:'new-model',name:'新模型',protocol:{key:'new-model',ndt:10002,extraParams}}]}),/不兼容/);
  }
});
