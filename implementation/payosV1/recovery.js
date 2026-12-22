'use strict';
// Staged orchestration: owner-only SQL gateway for scratch QA, no HTTP route or timer.
const {verifyQuery}=require('./transport');
const {verifyWebhook}=require('./evidence');
const positive=n=>Number.isSafeInteger(n)&&n>0;
// PostgreSQL cing_wallet_transactions.id is UUID; id::text is canonical lowercase.
const ledgerUuid=s=>typeof s==='string'&&s.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const ident=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const fail=s=>{throw Error(s)};
function makeRecovery({gateway,api,scope,checksumKey,enabled=false,now=()=>Math.floor(Date.now()/1000)}){
 if(!gateway||typeof gateway.call!=='function'||!api||typeof api.query!=='function'||!ident(scope?.tenant)||!ident(scope?.channel)||typeof checksumKey!=='string'||!checksumKey||typeof now!=='function')fail('PAYOS_RECOVERY_CONFIG');
 const {tenant,channel}=scope;
 const gate=()=>{if(enabled!==true)fail('PAYOS_RECOVERY_DISABLED')};
 const call=(fn,args)=>gateway.call(fn,{p_tenant:tenant,p_channel:channel,...args});
 const validate=(b,code)=>{if(!obj(b)||b.tenant!==tenant||b.channel!==channel||b.orderCode!==code||!positive(b.amount)||!positive(b.expiredAt)||b.currency!=='VND'||!['order','wallet_topup'].includes(b.purpose)||b.attempted!==true||typeof b.transactionCode!=='string'||!/^PAY-[0-9]+-[0-9A-F]{8}$/.test(b.transactionCode)||!(b.paymentLinkId===null||ident(b.paymentLinkId))||typeof b.accepted!=='boolean')fail('PAYOS_RECOVERY_BINDING');};
 async function observe(code,hint=null){
  gate();if(!positive(code))fail('PAYOS_RECOVERY_CODE');
  const b=await call('recovery_lookup_v1',{p_code:code});
  if(b===null)return {state:'UNKNOWN_MAPPING'};
  validate(b,code);
  if(hint&&(hint.amount!==b.amount||(b.paymentLinkId!==null&&hint.paymentLinkId!==b.paymentLinkId)))fail('PAYOS_WEBHOOK_BINDING_CONFLICT');
  // An accepted row does not re-credit; completion is separately owned by the order recovery process.
  if(b.accepted)return {state:'ALREADY_ACCEPTED',purpose:b.purpose};
  const e=await api.query(code);if(Buffer.byteLength(JSON.stringify(e))>131072)fail('PAYOS_RECOVERY_SIZE');
  const q=verifyQuery(e,checksumKey,b);
  if(hint&&hint.paymentLinkId!==q.paymentLinkId)fail('PAYOS_WEBHOOK_QUERY_CONFLICT');
  const saved=await call('recovery_record_v1',{p_code:code,p_envelope:e});
  if(!obj(saved)||saved.recorded!==true||saved.orderCode!==code||saved.paymentLinkId!==q.paymentLinkId||saved.providerStatus!==q.providerStatus)fail('PAYOS_RECOVERY_EVIDENCE_NOT_COMMITTED');
  const t=e.data.transactions[0];const time=now();if(!positive(time))fail('PAYOS_RECOVERY_CLOCK');
  if(q.providerStatus==='PENDING'&&q.amountPaid===0&&q.amountRemaining===b.amount&&e.data.transactions.length===0&&time<b.expiredAt)return {state:'PENDING',purpose:b.purpose};
  if(hint&&q.providerStatus==='PAID'&&t?.reference!==hint.reference)return {state:'REVIEW_REQUIRED',purpose:b.purpose};
  if(time>=b.expiredAt||q.providerStatus!=='PAID'||q.amountPaid!==b.amount||q.amountRemaining!==0||!ident(b.paymentLinkId)||e.data.transactions.length!==1||!obj(t)||t.amount!==b.amount||typeof t.reference!=='string'||!/^[A-Za-z0-9._:/-]{1,128}$/.test(t.reference))return {state:'REVIEW_REQUIRED',purpose:b.purpose};
  const a=await call('recovery_accept_v1',{p_code:code,p_signature:e.signature.toLowerCase()});
  if(!obj(a)||typeof a.replayed!=='boolean'||(b.purpose==='order'?(a.state!=='PAYMENT_ACCEPTED'||a.orderCode!==code||a.paymentLinkId!==b.paymentLinkId):(a.state!=='WALLET_CREDITED'||!ledgerUuid(a.ledgerId))))fail('PAYOS_RECOVERY_ACCEPT_NOT_COMMITTED');
  return {state:a.state,purpose:b.purpose,replayed:a.replayed};
 }
 async function sweep({after=0,limit=20}={}){
  gate();if(!Number.isSafeInteger(after)||after<0||!positive(limit)||limit>50)fail('PAYOS_RECOVERY_PAGE');
  const rows=await call('recovery_list_v1',{p_after:after,p_limit:limit});
  if(!Array.isArray(rows)||rows.length>limit)fail('PAYOS_RECOVERY_PAGE_RESULT');
  let prev=after;for(const code of rows){if(!positive(code)||code<=prev)fail('PAYOS_RECOVERY_PAGE_RESULT');prev=code;}
  const results=[];for(const code of rows){try{results.push({orderCode:code,...await observe(code)})}catch{results.push({orderCode:code,state:'RETRY_OR_REVIEW_REQUIRED'})}}
  // Caller must persist/rotate cursor; never claim a financial result from an exception.
  return {results,nextAfter:rows.length===limit?prev:0,cycleComplete:rows.length<limit};
 }
 return Object.freeze({observe:code=>observe(code),onWebhook:async envelope=>{gate();const hint=verifyWebhook(envelope,checksumKey);return observe(hint.orderCode,hint)},sweep});
}
module.exports={makeRecovery};
