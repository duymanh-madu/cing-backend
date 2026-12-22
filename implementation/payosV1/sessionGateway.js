"use strict";
const {makePayosProvider}=require('./adapter');
const ident=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const tx=s=>typeof s==='string'&&/^PAY-[0-9]+-[0-9A-F]{8}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const fail=code=>{throw Object.assign(new Error(code),{code});};
function makeSessionGateway({supabase,scope,purpose}){
 if(!supabase||typeof supabase.rpc!=='function'||!ident(scope?.tenant)||!ident(scope?.channel)||!['order','wallet_topup'].includes(purpose))fail('PAYOS_SESSION_CONFIG');
 const {tenant,channel}=scope;
 async function call(action,args){let r;try{r=await supabase.rpc('cing_payos_session_v1',{p_tenant:tenant,p_channel:channel,p_purpose:purpose,p_action:action,p_args:args});}catch{fail('PAYOS_SESSION_RPC_FAILED');}if(!r||r.error||r.data===undefined)fail('PAYOS_SESSION_RPC_FAILED');return r.data;}
 function checked(v,transactionCode,authority=false){
  if(!v||v.tenant!==tenant||v.channel!==channel||v.purpose!==purpose||!tx(v.transactionCode)||(transactionCode&&v.transactionCode!==transactionCode)||!positive(v.orderCode)||!positive(v.amount)||!positive(v.expiredAt)||v.expiredAt>2147483647||v.currency!=='VND'||typeof v.attempted!=='boolean'||(v.paymentLinkId!==null&&!ident(v.paymentLinkId))||(v.paymentLinkId!==null&&!v.attempted)||typeof v.returnUrl!=='string'||typeof v.cancelUrl!=='string'||(authority&&(v.provider!=='payos'||(purpose==='order'?v.pointsReservationReady!==true:v.walletFundingReady!==true))))fail('PAYOS_SESSION_RESPONSE');return Object.freeze({...v});
 }
 function args(i){if(!i||i.tenant!==tenant||('channel'in i&&i.channel!==channel)||('purpose'in i&&i.purpose!==purpose)||!tx(i.transactionCode))fail('PAYOS_SESSION_SCOPE');return {transactionCode:i.transactionCode};}
 function codeArgs(b){if(!positive(b?.orderCode))fail('PAYOS_SESSION_CODE');return {...args(b),orderCode:b.orderCode};}
 function linkArg(link){if(!ident(link))fail('PAYOS_SESSION_LINK');return link;}
 function bool(v){if(typeof v!=='boolean')fail('PAYOS_SESSION_RESPONSE');return v;}
 return Object.freeze({
  async bind({paymentId,userId}){if(!positive(paymentId)||typeof userId!=='string'||!userId.trim()||userId!==userId.trim())fail('PAYOS_SESSION_ID');return checked(await call('bind',{paymentId,userId}));},
  async resolveAuthority(i){return checked(await call('authority',args(i)),i.transactionCode,true);},
  async read(i){return checked(await call('read',args(i)),i.transactionCode);},
  async claim(b){return bool(await call('claim',codeArgs(b)));},
  async attach(b,link){if(!bool(await call('attach',{...codeArgs(b),link:linkArg(link)})))fail('PAYOS_SESSION_NOT_COMMITTED');},
  async savePresentation(b,link,envelope){if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Buffer.byteLength(JSON.stringify(envelope))>65536)fail('PAYOS_SESSION_ENVELOPE');if(!bool(await call('save',{...codeArgs(b),link:linkArg(link),envelope})))fail('PAYOS_SESSION_NOT_COMMITTED');},
  async readPresentation(b){const v=await call('presentation',codeArgs(b));if(v!==null&&(!v||typeof v!=='object'||Array.isArray(v)))fail('PAYOS_SESSION_RESPONSE');return v;}
 });
}
// Only for a server-created transaction, after canonical checkout/points hold or Wallet identity checks.
// This factory is not wired into any live registry/route. Default disabled.
function makeBoundSessionService({supabase,scope,purpose,api,checksumKey,now,enabled=false}){
 const store=makeSessionGateway({supabase,scope,purpose});
 const adapter=makePayosProvider({scope,resolveAuthority:store.resolveAuthority,store,api,checksumKey,now,enabled,purpose});
 return Object.freeze({async createForTransaction({paymentId,userId,transactionCode,amount}){
  if(!enabled)fail('PAYOS_SESSION_DISABLED');
  if(!positive(paymentId)||!tx(transactionCode)||!positive(amount))fail('PAYOS_SESSION_ID');
  const b=await store.bind({paymentId,userId});
  if(b.transactionCode!==transactionCode||b.amount!==amount)fail('PAYOS_SESSION_BINDING_MISMATCH');
  return adapter.createPayment({transactionCode,amount});
 }});
}
module.exports={makeSessionGateway,makeBoundSessionService};
