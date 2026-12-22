'use strict';
// Candidate only: NOT routed. Explicit trusted server HMAC boundary.
const {verifyQuery}=require('./transport');
const fail=s=>{throw Error(s)};
const ident=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
function makeOrderAcceptance({supabase,api,scope,checksumKey,enabled=false}){
 if(!supabase||typeof supabase.rpc!=='function'||!api||typeof api.query!=='function'||!ident(scope?.tenant)||!ident(scope?.channel)||typeof checksumKey!=='string'||!checksumKey)fail('PAYOS_ACCEPT_CONFIG');
 const {tenant,channel}=scope;
 async function rpc(name,args){let r;try{r=await supabase.rpc(name,{p_tenant:tenant,p_channel:channel,...args})}catch{fail('PAYOS_ACCEPT_RPC')};if(!r||r.error||r.data===undefined)fail('PAYOS_ACCEPT_RPC');return r.data;}
 return Object.freeze({accept:async code=>{
   if(enabled!==true)fail('PAYOS_ACCEPT_DISABLED');
   if(!positive(code))fail('PAYOS_ACCEPT_CODE');
   const b=await rpc('cing_payos_lookup_observation_v1',{p_code:code});
   if(b===null)return {state:'UNKNOWN_MAPPING'};
   if(b.tenant!==tenant||b.channel!==channel||b.orderCode!==code||!positive(b.amount)||b.purpose!=='order'||b.currency!=='VND'||b.attempted!==true||typeof b.transactionCode!=='string'||!/^PAY-[0-9]+-[0-9A-F]{8}$/.test(b.transactionCode)||!(b.paymentLinkId===null||ident(b.paymentLinkId)))fail('PAYOS_ACCEPT_BINDING');
   const e=await api.query(code);if(Buffer.byteLength(JSON.stringify(e))>131072)fail('PAYOS_ACCEPT_SIZE');
   const q=verifyQuery(e,checksumKey,b);
   const saved=await rpc('cing_payos_record_observation_v1',{p_code:code,p_envelope:e});
   if(!saved||saved.recorded!==true||saved.orderCode!==code||saved.paymentLinkId!==q.paymentLinkId||saved.providerStatus!==q.providerStatus)fail('PAYOS_ACCEPT_EVIDENCE_NOT_COMMITTED');
   const t=e.data.transactions[0];
   if(q.providerStatus!=='PAID'||q.amountPaid!==b.amount||q.amountRemaining!==0||!ident(b.paymentLinkId)||e.data.transactions.length!==1||!t||t.amount!==b.amount||typeof t.reference!=='string'||!/^[A-Za-z0-9._:/-]{1,128}$/.test(t.reference))return {state:'REVIEW_REQUIRED'};
   const r=await rpc('cing_payos_accept_order_v1',{p_code:code,p_signature:e.signature.toLowerCase()});
   if(!r||r.state!=='PAYMENT_ACCEPTED'||r.orderCode!==code||r.paymentLinkId!==b.paymentLinkId||typeof r.replayed!=='boolean')fail('PAYOS_ACCEPT_NOT_COMMITTED');
   return {state:r.state,replayed:r.replayed};
 }});
}
module.exports={makeOrderAcceptance};
