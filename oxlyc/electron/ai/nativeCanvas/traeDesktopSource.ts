import { TRAE_CN_DESKTOP_VERSIONS } from '../../shared/canvasClientSetup';

/** The renderer's module identifiers are release-specific. Never guess mappings for an unknown version. */
const rendererModules = {
  '3.4.18': { container: 49091, service: 57216, api: 58240, model: 35960 },
  '3.4.44': { container: 249091, service: 257216, api: 858240, model: 935960, effort: 294050 },
} satisfies Record<typeof TRAE_CN_DESKTOP_VERSIONS[number], Record<string, number>>;

export function traeDesktopExtensionSource(endpoint: string, wsModulePath: string, renderer: string): string {
  return `'use strict'; const endpoint=${JSON.stringify(endpoint)}, wsModulePath=${JSON.stringify(wsModulePath)}, renderer=${JSON.stringify(renderer)};\n` + String.raw`
const vscode=require('vscode'), WebSocket=require(wsModulePath);
let socket, registrations=new Map(), closing=false, registrationEpoch=0;
function close(){ if(closing)return; closing=true; for(const d of registrations.values())d.dispose(); registrations.clear(); socket?.close(); void vscode.commands.executeCommand('workbench.action.closeWindow'); }
exports.activate=async context=>{
 socket=new WebSocket(endpoint); context.subscriptions.push({dispose:()=>{closing=true; for(const d of registrations.values())d.dispose();socket?.close();}});
 socket.on('error',()=>{});socket.on('close',()=>{if(!closing)close();});
 socket.on('message',async bytes=>{let frame;try{frame=JSON.parse(bytes.toString('utf8'));const p=frame.params||{};let result={};
  if(frame.method==='registerMcp'){
   if(typeof p.id!=='string'||!p.id.startsWith('oxlyc-')||registrations.has(p.id)||!/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(p.url))throw Error('Invalid scoped MCP registration');
   const epoch=registrationEpoch,d=await vscode.trae.registerMcpServerDefinition(p.id,'Dopi Canvas',{url:p.url,headers:p.headers||{}});if(closing||epoch!==registrationEpoch){d.dispose();throw Error('Scoped MCP registration expired');}registrations.set(p.id,d);result={serverId:'mcp.config.ext.'+p.id};
  }else if(frame.method==='releaseMcp'){
   registrationEpoch++;for(const [id,d] of registrations){d.dispose();registrations.delete(id);}result={released:registrations.size===0};
  }else if(frame.method==='mcpCatalog'){
   if(typeof p.id!=='string'||!registrations.has(p.id))throw Error('Unknown scoped MCP registration');
   const id='mcp.config.ext.'+p.id;const catalog=await vscode.commands.executeCommand('icube.common.commands.tooling.getAllAgentExtensions',{whiteList:[id],timeout:10000,includeWithoutTools:true});
   if(catalog?.code!==0||!Array.isArray(catalog.data))throw Error('Native scoped MCP catalog unavailable');
   result={servers:catalog.data.filter(s=>s.id===id).map(s=>({id:s.id,tools:(s.tools||[]).map(t=>({name:t.name,description:t.description,inputSchema:t.inputSchema}))}))};
  }else if(frame.method==='close'){close();return;}else throw Error('Unsupported companion operation');
  if(socket.readyState===1)socket.send(JSON.stringify({id:frame.id,result}));
 }catch(error){if(socket.readyState===1)socket.send(JSON.stringify({id:frame?.id,error:String(error?.message||'Companion failure').slice(0,240)}));}});
 await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
 if(typeof vscode.trae?.registerMcpServerDefinition!=='function'||typeof vscode.icube?.defineComponent!=='function'){socket.send(JSON.stringify({ready:true,compatible:false}));return;}
 socket.send(JSON.stringify({ready:true,compatible:true}));
 await vscode.icube.defineComponent(renderer,{});
}; exports.deactivate=close;
`;
}

export function traeDesktopRendererSource(endpoint: string, workspace: string, version = '3.4.18'): string {
  if (!TRAE_CN_DESKTOP_VERSIONS.some(supported => supported === version)) throw new Error('此 TRAE CN 版本没有可用的桌面连接');
  const modules = rendererModules[version as keyof typeof rendererModules];
  return `(async()=>{const endpoint=${JSON.stringify(endpoint)}, workspace=${JSON.stringify(workspace)}, modules=${JSON.stringify(modules)};\n` + String.raw`
const socket=new WebSocket(endpoint),owned=new Map(),streams=new Map(),models=new Map(),agents=new Set(),turnIds=new Map(),active=new Set(),inflight=new Map();let client,api,req,container,nativeWindow,releasing=false,releasePromise,turnEpoch=0;
const send=value=>{if(socket.readyState===1)socket.send(JSON.stringify(value));};
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const safeError=e=>'TRAE CN native request failed'+(typeof e?.code==='number'?' ('+e.code+')':'');
const call=async(service,method,data,context={})=>{const result=await client.request({service,method,data,context,timeout:30000});if(result?.code!==0)throw Object.assign(Error('Native request failed'),{code:result?.code});return result.data;};
const context=id=>({workspace_folder:workspace,project_id:owned.get(id),chat_session_id:id,confirm_config:{mode:'default',auto_run:{command:{deny_list:[]},protect_delete_file:true},auto_review:{mode:'default'}}});
const check=id=>{if(typeof id!=='string'||!owned.has(id))throw Error('Session is not owned by this companion');};
const buildModel=(m,effort)=>req(modules.model).j(m,m.name,effort,false);
const readEffort=custom=>custom?.reasoning_effort_level??custom?.reasoning_effort;
const effortConfig=m=>{
 const native=modules.effort?req(modules.effort):undefined,config=m.reasoning_effort_config;
 const options=native?native.VZ(m):config?.support_thinking===true?config.options:undefined;
 if(!Array.isArray(options)||!options.length)return;
 const allowed=options.filter(value=>typeof value==='string'&&readEffort(buildModel(m,value))===value);
 const default_level=native?native.qz(m,undefined):config.default_level;
 if(allowed.includes(default_level))return{support_thinking:true,options:allowed,default_level};
};
const sanitizeModel=m=>{const id=[m.config_source,m.provider||'-',m.name].join('|');models.set(id,m);return{id,name:m.name,display_name:m.display_name,status:m.status,config_source:m.config_source,provider:m.provider,is_default:m.is_default,reasoning_effort_config:effortConfig(m)};};
const catalog=async()=>{models.clear();const auth=container.resolveOrUndefined('IICubeAuthService');const status=auth?.getCurrentLoginStatusSync?.();if(status!=='trae'&&status!=='bytedance')return{loggedIn:false,models:[]};const data=await call('model','model_list',{});const result=[];const walk=(v,depth)=>{if(depth>6)return;if(Array.isArray(v)){for(const item of v)walk(item,depth+1);}else if(object(v)){if(typeof v.name==='string'&&('config_source'in v||'provider'in v)){const m=sanitizeModel(v);if(!result.some(x=>x.id===m.id))result.push(m);}else for(const value of Object.values(v))walk(value,depth+1);}};walk(data?.model_list??data,0);return{loggedIn:true,models:result};};
const unwrap=value=>{if(typeof value?.code==='number'){if(value.code!==0)throw Object.assign(Error('Native operation failed'),{code:value.code});return value.data;}return value;};
const terminal=s=>[4,5,6].includes(s);
const newestUser=items=>{const users=(items||[]).filter(m=>m.role==='user');if(users.every(m=>Number.isFinite(m.message_index)))users.sort((a,b)=>a.message_index-b.message_index);else if(users.every(m=>Number.isFinite(Number(m.created_at))))users.sort((a,b)=>Number(a.created_at)-Number(b.created_at));return users.at(-1);};
const getProject=async()=>{const project=unwrap(await api.project.createProject({name:'Dopi Canvas',project_kind:'workspace',workspace_type:'single_root',single_root_workspace_folder:workspace,workspace_folders:[workspace]}));const id=project?.local_project_id;if(typeof id!=='string'||!id)throw Error('Invalid native project');return id;};
const stop=async id=>{check(id);const stream=streams.get(id);streams.delete(id);try{if(active.has(id)){unwrap(await api.chat.stopSession({chat_session_id:id,user_message_id:turnIds.get(id)}));const session=unwrap(await api.chat.getSession({chat_session_id:id}));if(session?.chat_session_id!==id||session.local_project_id!==owned.get(id))throw Error('Native stop ownership mismatch');if(terminal(session.status))active.delete(id);send({event:'native_stop',sessionId:id,data:{messageId:turnIds.get(id),acknowledged:true,confirmed:!active.has(id),status:session.status}});}return !active.has(id);}finally{stream?.cancel();}};
const release=()=>{if(releasePromise)return releasePromise;releasing=true;turnEpoch++;releasePromise=(async()=>{await Promise.allSettled([...active].map(stop));await Promise.allSettled([...inflight.values()]);await Promise.allSettled([...active].map(stop));for(const stream of streams.values()){try{stream.cancel();}catch{}}streams.clear();await Promise.allSettled([...agents].map(async agent_id=>{await call('agent','delete',{agent_id});agents.delete(agent_id);}));const released=active.size===0&&inflight.size===0&&agents.size===0;if(released)await nativeWindow?.setBackgroundThrottling(true);return{released,pendingSessions:[...active],pendingAgents:agents.size,pendingAgentIds:[...agents]};})();return releasePromise;};
const event=(sessionId,data)=>{
 const p=object(data.data)?data.data:{};if(p.reply_to_message_id&&p.reply_to_message_id!==turnIds.get(sessionId))return;const out={event:data.event,sessionId};
 if(data.event==='metadata')out.data={session_id:p.session_id,message_id:p.message_id,reply_to_message_id:p.reply_to_message_id,model_smart_selection_meta:p.model_smart_selection_meta,status:p.status};
 else if(data.event==='text_message')out.data={content:p.content};
 else if(data.event==='plan_item'){const tool=object(p.tool_call_info)?p.tool_call_info:{};out.data={id:p.id,task_id:p.task_id,agent_id:p.agent_id,parent_agent_run_ids:p.parent_agent_run_ids,hide:p.hide,tool_call_info:{id:tool.id,name:tool.name,params:tool.params,result:tool.result},confirm_info:p.confirm_info,hooks_permission_result:p.hooks_permission_result,hooks_status:p.hooks_status};}
 else if(data.event==='done'){active.delete(sessionId);out.data={status:p.status,reply_to_message_id:p.reply_to_message_id,stop_info:p.stop_info};}
 else if(data.event==='token_usage')out.data=p;
 else if(data.event==='queuing')out.data={};
 else if(data.event==='error')out.data={code:p.code};
 else return;send(out);
};
socket.addEventListener('message',async e=>{let frame;try{frame=JSON.parse(e.data);const p=frame.params||{};let result={};
 if(frame.method==='models')result=await catalog();
 else if(frame.method==='windowState')result={windowId:nativeWindow.windowId,visibility:document.visibilityState,focused:document.hasFocus()};
 else if(frame.method==='create'){
  const nativeProject=await getProject();
  const session=unwrap(await api.chat.createSession({local_project_id:nativeProject,session_type:'side_chat',main_folder:workspace}));
  const id=session?.chat_session_id;if(typeof id!=='string'||!id)throw Error('Invalid native session');owned.set(id,nativeProject);result={sessionId:id,projectId:nativeProject};
 }else if(frame.method==='bind'){if(typeof p.sessionId!=='string'||!/^[\w:-]{1,200}$/.test(p.sessionId))throw Error('Invalid stored session');const projectId=await getProject();const session=unwrap(await api.chat.getSession({chat_session_id:p.sessionId}));if(session?.chat_session_id!==p.sessionId||session.local_project_id!==projectId)throw Error('Stored session ownership mismatch');owned.set(p.sessionId,projectId);result={sessionId:p.sessionId,projectId};}
 else if(frame.method==='recover'){check(p.sessionId);const read=async()=>{const s=unwrap(await api.chat.getSession({chat_session_id:p.sessionId}));if(s?.chat_session_id!==p.sessionId||s.local_project_id!==owned.get(p.sessionId))throw Error('Stored session ownership mismatch');return s;};let session=await read();if(!terminal(session.status)){const messages=unwrap(await api.chat.getMessages({chat_session_id:p.sessionId,page_size:50}));const user=newestUser(messages?.items);if(typeof user?.message_id!=='string')throw Error('Cannot identify the pending native user turn');turnIds.set(p.sessionId,user.message_id);active.add(p.sessionId);await stop(p.sessionId);session=await read();}const remaining=[];if(terminal(session.status)){for(const agent_id of p.agentIds||[]){if(typeof agent_id!=='string'||!/^[\w:-]{1,200}$/.test(agent_id))throw Error('Invalid owned cleanup record');try{await call('agent','delete',{agent_id});}catch{remaining.push(agent_id);}}}result={recovered:terminal(session.status),status:session.status,pendingAgentIds:remaining};}
 else if(frame.method==='prompt'){
  check(p.sessionId);if(releasing)throw Error('Companion is closing');if(streams.has(p.sessionId)||inflight.has(p.sessionId))throw Error('Session already running');const epoch=turnEpoch;let finishPrompt;inflight.set(p.sessionId,new Promise(resolve=>{finishPrompt=resolve;}));try{await nativeWindow.setBackgroundThrottling(false);if(!models.size)await catalog();if(releasing)throw Error('Companion is closing');const model=models.get(p.modelId);if(!model)throw Error('Model unavailable');
  if(p.effort!==undefined&&!effortConfig(model)?.options.includes(p.effort))throw Error('Unsupported reasoning effort');
  const custom=buildModel(model,p.effort);
  if(custom?.config_name!==model.name||(p.effort!==undefined&&readEffort(custom)!==p.effort))throw Error('Unconfirmed native model configuration');
  const agent={type:'custom',name:'Dopi Canvas '+p.sessionId.slice(-8),prompt:p.instructions,built_in_tool_list:[],mcp_list:p.serverId?[{name:p.serverId,type_:'Whitelist',disabled_tools:[]}]:[],can_be_sub_agent:false,model:{name:model.name}};
  const created=await call('agent','create',agent,context(p.sessionId));const agentId=created?.agent_id;if(typeof agentId!=='string'||!agentId)throw Error('Invalid native agent');agents.add(agentId);if(releasing)throw Error('Companion is closing');
  const query=[{type:'text',data:{content:p.message}}];
  active.add(p.sessionId);const response=unwrap(await api.chat.sendMessage({chat_session_id:p.sessionId,content:[],query:JSON.stringify(query),model_name:model.name,custom_model:custom,agent_type:'custom',agent_id:agentId,model_selection_strategy:'manual',common_params:{},session_type:'side_chat',permission_profile_id:'manual_approval',ide:{scene_location:2,workspace_folders:[workspace],is_in_plan_mode:false,is_in_spec_mode:false}}));
  const userId=response?.message_id;if(typeof userId!=='string'||!userId)throw Error('Invalid native user message');turnIds.set(p.sessionId,userId);if(releasing){active.add(p.sessionId);await stop(p.sessionId);throw Error('Companion is closing');}
  const stream=await api.chat.subscribe(p.sessionId,undefined,{reply_to_message_id:userId});streams.set(p.sessionId,stream);if(releasing){await stop(p.sessionId);throw Error('Companion is closing');}
  stream.onEvent(data=>{if(epoch===turnEpoch)event(p.sessionId,data);}).onComplete(()=>{if(epoch!==turnEpoch)return;streams.delete(p.sessionId);send({event:'stream_complete',sessionId:p.sessionId});}).onError(error=>{if(epoch!==turnEpoch)return;streams.delete(p.sessionId);send({event:'stream_error',sessionId:p.sessionId,error:safeError(error)});});result={started:true,modelId:p.modelId,effort:p.effort,messageId:userId,agentId};
  }finally{inflight.delete(p.sessionId);finishPrompt();}
 }else if(frame.method==='stop'){result={stopped:await stop(p.sessionId)};}
 else if(frame.method==='decision'){check(p.sessionId);result=unwrap(await api.chat.sendUserDecision({...p.decision,chat_session_id:p.sessionId}));}
 else if(frame.method==='messages'){check(p.sessionId);const data=unwrap(await api.chat.getMessages({chat_session_id:p.sessionId,page_size:50}));result={messages:(data?.items||[]).map(m=>({message_id:m.message_id,reply_to_message_id:m.reply_to_message_id,role:m.role,status:m.status,message_type:m.message_type}))};}
 else if(frame.method==='release')result=await release();
 else if(frame.method==='releaseTurn'){result=await release();if(result.released){turnIds.clear();releasePromise=undefined;releasing=false;}}
 else if(frame.method==='close'){void release().catch(()=>{});return;}
 else throw Error('Unsupported native operation');send({id:frame.id,result});
 }catch(error){send({id:frame?.id,error:safeError(error)});}});
socket.addEventListener('close',()=>{void release().catch(()=>{});});
await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
try{const mod=await import('@byted-icube/ai-modules-chat/dist/index.mjs');req=mod.__webpack_require__;container=req(modules.container).m.getInstance();if(!container.isInitialized())throw Error('Container not initialized');
// The native service is scoped to THIS companion window. Never enumerate/minimize the user's other TRAE windows.
nativeWindow=container.resolveOrUndefined('nativeHostService');if(!Number.isInteger(nativeWindow?.windowId)||nativeWindow.windowId<=0||typeof nativeWindow.minimizeWindow!=='function'||typeof nativeWindow.setBackgroundThrottling!=='function')throw Error('Background window control unavailable');
await nativeWindow.setBackgroundThrottling(false);await nativeWindow.minimizeWindow({targetWindowId:nativeWindow.windowId});
if(typeof container.resolveOrUndefined('IICubeAuthService')?.getCurrentLoginStatusSync!=='function'){send({ready:true,compatible:false,reason:'login-unavailable'});return;}
const connection=container.resolveOrUndefined('IICubeAiChatConnectionService');client=await connection.getDefaultClient();api=req(modules.service).mc.getInstance().resolve(req(modules.api).u).getClient();
const requiredChatMethods=['createSession','getSession','getMessages','sendMessage','subscribe','stopSession','sendUserDecision'];
if(typeof client.request!=='function'||requiredChatMethods.some(method=>typeof api.chat?.[method]!=='function')||typeof api.project?.createProject!=='function'||typeof req(modules.model).j!=='function'||(modules.effort&&(typeof req(modules.effort).VZ!=='function'||typeof req(modules.effort).qz!=='function')))throw Error('Protocol unavailable');
send({ready:true,compatible:true});}catch{send({ready:true,compatible:false});}
})().catch(()=>{});`;
}
