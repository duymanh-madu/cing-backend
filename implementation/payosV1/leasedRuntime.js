"use strict";
const {randomUUID}=require('node:crypto');
const {makeRuntime}=require('./runtime');
// One lease per sweep, no renewal: a stalled process cannot retain a lease forever.
// Guard before remote query / RPC; cursor advance is fenced atomically by SQL.
function makeLeasedRuntime({gateway,api,scope,checksumKey,enabled=false,limit=5,intervalMs=15000,onError=()=>{}}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>5||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>3600000||typeof onError!=='function')throw Error('PAYOS_LEASE_CONFIG');
 const webhookRuntime=makeRuntime({gateway,api,scope,checksumKey,enabled,limit,intervalMs,onError});
 const call=(name,token,args={})=>gateway.call(name,{p_tenant:scope.tenant,p_channel:scope.channel,p_token:token,...args});
 let busy=null,timer=null,running=false,generation=0;
 function tick(){
  if(enabled!==true)return Promise.resolve({state:'DISABLED'});
  if(busy)return Promise.resolve({state:'BUSY'});
  busy=(async()=>{
   const token=randomUUID(), acquired=await call('lease_acquire_v1',token);
   if(acquired===false)return {state:'LEASE_BUSY'};
   if(acquired!==true)throw Error('PAYOS_LEASE_RESPONSE');
   const guard=async()=>{if(await call('lease_check_v1',token)!==true)throw Error('PAYOS_LEASE_LOST');};
   const fenced={async call(name,args){
    if(name==='runtime_advance_v1')return call('lease_advance_v1',token,{p_revision:args.p_revision,p_after:args.p_after});
    await guard();return gateway.call(name,args);
   }};
   const guardedApi={async query(code){await guard();return api.query(code);}};
   try{return await makeRuntime({gateway:fenced,api:guardedApi,scope,checksumKey,enabled:true,limit,intervalMs,onError}).tick();}
   finally{try{if(await call('lease_release_v1',token)!==true)onError('PAYOS_LEASE_RELEASE_NOT_CONFIRMED');}catch{try{onError('PAYOS_LEASE_RELEASE_FAILED')}catch{}}}
  })().finally(()=>{busy=null});return busy;
 }
 function schedule(g){if(!running||g!==generation)return;timer=setTimeout(async()=>{try{await tick()}catch{try{onError('PAYOS_LEASE_SWEEP_FAILED')}catch{}}finally{schedule(g)}},intervalMs);timer.unref?.();}
 function start(){if(enabled!==true||running)return false;running=true;schedule(++generation);return true;}
 async function stop(){running=false;generation++;if(timer)clearTimeout(timer);timer=null;if(busy)await busy.catch(()=>{});}
 return Object.freeze({tick,start,stop,webhook:webhookRuntime.webhook});
}
module.exports={makeLeasedRuntime};
