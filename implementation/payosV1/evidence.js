'use strict';
// Staged only. No HTTP route, settlement mutation or Wallet authorization.
const {createHmac,timingSafeEqual}=require('node:crypto');
const {verifyQuery}=require('./transport');
const fail=(s)=>{throw new Error(s)};
const positive=n=>Number.isSafeInteger(n)&&n>0;
const ident=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const object=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
function verifyWebhook(e,key){
 if(!object(e)||!object(e.data)||typeof e.signature!=='string'||!/^[0-9a-f]{64}$/i.test(e.signature))fail('PAYOS_WEBHOOK_INVALID');
 const d=e.data;
 const canonical=Object.keys(d).sort().map(k=>{
   const v=d[k];
   if(!/^[A-Za-z][A-Za-z0-9]*$/.test(k)||!(v===null||typeof v==='boolean'||typeof v==='string'||Number.isSafeInteger(v))|| (typeof v==='string'&&v.includes('&')))fail('PAYOS_WEBHOOK_SHAPE');
   return `${k}=${v===null||v==='null'||v==='undefined'?'':v}`;
 }).join('&');
 if(!timingSafeEqual(Buffer.from(e.signature,'hex'),createHmac('sha256',key).update(canonical).digest()))fail('PAYOS_WEBHOOK_SIGNATURE');
 if(d.code!=='00'||d.currency!=='VND'||!positive(d.orderCode)||!positive(d.amount)||!ident(d.paymentLinkId)||typeof d.reference!=='string'||!d.reference.trim())fail('PAYOS_WEBHOOK_REVIEW');
 return {orderCode:d.orderCode,paymentLinkId:d.paymentLinkId,amount:d.amount,reference:d.reference};
}
function makeEvidenceCollector({supabase,api,scope,checksumKey}){
 if(!supabase||typeof supabase.rpc!=='function'||!api||typeof api.query!=='function'||!ident(scope?.tenant)||!ident(scope?.channel)||typeof checksumKey!=='string'||!checksumKey)fail('PAYOS_EVIDENCE_CONFIG');
 const {tenant,channel}=scope;
 async function rpc(name,args){let r;try{r=await supabase.rpc(name,{p_tenant:tenant,p_channel:channel,...args})}catch{fail('PAYOS_EVIDENCE_RPC')};if(!r||r.error||r.data===undefined)fail('PAYOS_EVIDENCE_RPC');return r.data;}
 async function observe(code,hint=null){
   if(!positive(code))fail('PAYOS_EVIDENCE_CODE');
   const b=await rpc('cing_payos_lookup_observation_v1',{p_code:code});
   if(b===null)return {state:'UNKNOWN_MAPPING'};
   if(!object(b)||b.tenant!==tenant||b.channel!==channel||b.orderCode!==code||!positive(b.amount)||b.currency!=='VND'||b.purpose!=='order'||b.attempted!==true||typeof b.transactionCode!=='string'||!/^PAY-[0-9]+-[0-9A-F]{8}$/.test(b.transactionCode)||!(b.paymentLinkId===null||ident(b.paymentLinkId)))fail('PAYOS_EVIDENCE_BINDING');
   const envelope=await api.query(code);
   if(Buffer.byteLength(JSON.stringify(envelope))>131072)fail('PAYOS_EVIDENCE_SIZE');
   const q=verifyQuery(envelope,checksumKey,b);
   if(hint&&(hint.amount!==b.amount||hint.paymentLinkId!==q.paymentLinkId))fail('PAYOS_WEBHOOK_QUERY_CONFLICT');
   // Record verified query only. A signed callback is a wakeup, never settlement.
   const saved=await rpc('cing_payos_record_observation_v1',{p_code:code,p_envelope:envelope});
   if(!object(saved)||saved.recorded!==true||saved.orderCode!==code||saved.paymentLinkId!==q.paymentLinkId||saved.providerStatus!==q.providerStatus)fail('PAYOS_EVIDENCE_NOT_COMMITTED');
   return {state:'OBSERVATION_RECORDED',providerStatus:q.providerStatus,amountPaid:q.amountPaid,amountRemaining:q.amountRemaining};
 }
 return Object.freeze({observe:code=>observe(code),onWebhook:async e=>{const h=verifyWebhook(e,checksumKey);return observe(h.orderCode,h)}});
}
module.exports={makeEvidenceCollector,verifyWebhook};
