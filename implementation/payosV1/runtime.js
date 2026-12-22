'use strict';
const {makeRecovery}=require('./recovery');
const allowed=new Set(['PENDING','PAYMENT_ACCEPTED','WALLET_CREDITED','ALREADY_ACCEPTED','REVIEW_REQUIRED']);
const invalid=new Set(['PAYOS_WEBHOOK_INVALID','PAYOS_WEBHOOK_SHAPE','PAYOS_WEBHOOK_SIGNATURE','PAYOS_WEBHOOK_REVIEW']);
const validCursor=x=>x&&Number.isSafeInteger(x.after)&&x.after>=0&&typeof x.revision==='string'&&/^(0|[1-9][0-9]*)$/.test(x.revision);
// Explicit composition, no environment enable switch, no auto-start or server mount.
function makeRuntime({gateway,api,scope,checksumKey,enabled=false,limit=20,intervalMs=15000,onError=()=>{}}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>50||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>3600000||typeof onError!=='function')throw Error('PAYOS_RUNTIME_CONFIG');
 const recovery=makeRecovery({gateway,api,scope,checksumKey,enabled});
 const call=(name,args={})=>gateway.call(name,{p_tenant:scope.tenant,p_channel:scope.channel,...args});
 let busy=null,timer=null,running=false,generation=0;
 function tick(){
  if(enabled!==true)return Promise.resolve({state:'DISABLED'});
  if(busy)return Promise.resolve({state:'BUSY'});
  busy=(async()=>{
   const c=await call('runtime_cursor_v1');if(!validCursor(c))throw Error('PAYOS_RUNTIME_CURSOR');
   const page=await recovery.sweep({after:c.after,limit});
   const saved=await call('runtime_advance_v1',{p_revision:c.revision,p_after:page.nextAfter});
   if(typeof saved!=='boolean')throw Error('PAYOS_RUNTIME_CURSOR_WRITE');
   return {state:saved?'SWEEP_COMMITTED':'CURSOR_CONFLICT',...page};
  })().finally(()=>{busy=null});return busy;
 }
 function schedule(g){if(!running||g!==generation)return;timer=setTimeout(async()=>{try{await tick()}catch{try{onError('PAYOS_RUNTIME_SWEEP_FAILED')}catch{}}finally{schedule(g)}},intervalMs);timer.unref?.();}
 function start(){if(enabled!==true||running)return false;running=true;schedule(++generation);return true;}
 async function stop(){running=false;generation++;if(timer)clearTimeout(timer);timer=null;if(busy)await busy.catch(()=>{});}
 async function webhook(req,res){
  const send=(status,success)=>res.status(status).json({success});
  if(enabled!==true)return send(503,false);
  try{
   if(!req.body||Buffer.byteLength(JSON.stringify(req.body))>131072)return send(400,false);
   const r=await recovery.onWebhook(req.body);
   if(r.state==='UNKNOWN_MAPPING')return send(404,false);
   if(!allowed.has(r.state))return send(503,false);
   return send(200,true);
  }catch(e){return send(invalid.has(e?.message)?400:503,false);}
 }
 return Object.freeze({tick,start,stop,webhook});
}
module.exports={makeRuntime};
