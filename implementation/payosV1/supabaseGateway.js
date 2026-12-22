"use strict";
const names=Object.freeze({recovery_lookup_v1:['p_code'],recovery_list_v1:['p_after','p_limit'],recovery_record_v1:['p_code','p_envelope'],recovery_accept_v1:['p_code','p_signature'],runtime_cursor_v1:[],runtime_advance_v1:['p_revision','p_after'],lease_acquire_v1:['p_token'],lease_check_v1:['p_token'],lease_advance_v1:['p_token','p_revision','p_after'],lease_release_v1:['p_token']});
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const num=x=>Number.isSafeInteger(x)&&x>=0;
function makeSupabaseGateway(client,scope){
 if(!client||typeof client.rpc!=='function'||!ident(scope?.tenant)||!ident(scope?.channel))throw Error('PAYOS_GATEWAY_CONFIG');
 const {tenant,channel}=scope;
 return Object.freeze({async call(name,args){
  if(!Object.hasOwn(names,name)||!args||typeof args!=='object'||Array.isArray(args)||args.p_tenant!==tenant||args.p_channel!==channel)throw Error('PAYOS_GATEWAY_SCOPE');
  const keys=['p_tenant','p_channel',...names[name]];if(Object.keys(args).length!==keys.length||!keys.every(k=>Object.hasOwn(args,k)))throw Error('PAYOS_GATEWAY_ARGS');
  for(const k of names[name]){const v=args[k];if(k==='p_envelope'){if(!v||typeof v!=='object'||Array.isArray(v)||Buffer.byteLength(JSON.stringify(v))>131072)throw Error('PAYOS_GATEWAY_ARGS');}else if(k==='p_signature'){if(typeof v!=='string'||v.length!==64||!/^[a-f0-9]{64}$/.test(v))throw Error('PAYOS_GATEWAY_ARGS');}else if(k==='p_token'){if(typeof v!=='string'||v.length!==36||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v))throw Error('PAYOS_GATEWAY_ARGS');}else if(k==='p_revision'){if(typeof v!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(v))throw Error('PAYOS_GATEWAY_ARGS');}else if(!num(v)||(k==='p_code'&&v===0)||(k==='p_limit'&&(v<1||v>50)))throw Error('PAYOS_GATEWAY_ARGS');}
  let result;try{result=await client.rpc('cing_payos_runtime_'+name,Object.fromEntries(keys.map(k=>[k,args[k]])));}catch{throw Error('PAYOS_GATEWAY_RPC_FAILED');}
  if(!result||result.error||!Object.hasOwn(result,'data')||result.data===undefined)throw Error('PAYOS_GATEWAY_RPC_FAILED');
  if(result.data===null&&name!=='recovery_lookup_v1')throw Error('PAYOS_GATEWAY_RPC_FAILED');
  return result.data;
 }});
}
module.exports={makeSupabaseGateway};
