'use strict';
// Staged store: injected server-only Supabase client; no client creation,
// credentials, HTTP provider call or settlement. Never expose this factory
// or its RPC parameters to the browser. Scope is server-owned, single merchant.
function makeRpcStore({supabase,scope}){
 const ident=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
 const tx=s=>typeof s==='string'&&/^PAY-[0-9]+-[0-9A-F]{8}$/.test(s);
 const positive=n=>Number.isSafeInteger(n)&&n>0;
 const fail=code=>{throw new Error(code)};
 if(!supabase||typeof supabase.rpc!=='function'||!scope||!ident(scope.tenant)||!ident(scope.channel))fail('PAYOS_RPC_CONFIG');
 const {tenant,channel}=scope;
 async function call(name,params){
   let r;try{r=await supabase.rpc(name,{p_tenant:tenant,p_channel:channel,...params})}catch{fail('PAYOS_RPC_FAILED')}
   if(!r||r.error||r.data===undefined)fail('PAYOS_RPC_FAILED');
   return r.data;
 }
 function args(i){
   if(!i||i.tenant!==tenant||('channel'in i&&i.channel!==channel)||!tx(i.transactionCode))fail('PAYOS_RPC_SCOPE');
   return {p_tx:i.transactionCode};
 }
 function codeArgs(b){if(!positive(b?.orderCode))fail('PAYOS_RPC_CODE');return {...args(b),p_code:b.orderCode}}
 function checked(v,i,authority=false){
   if(v===null&&!authority)return null;
   if(!v||v.tenant!==tenant||v.channel!==channel||!tx(v.transactionCode)||
      (i&&v.transactionCode!==i.transactionCode)||!positive(v.orderCode)||!positive(v.amount)||
      !positive(v.expiredAt)||v.expiredAt>2147483647||v.currency!=='VND'||v.purpose!=='order'||
      typeof v.attempted!=='boolean'||(v.paymentLinkId!==null&&!ident(v.paymentLinkId))||
      (v.paymentLinkId!==null&&!v.attempted)||
      typeof v.returnUrl!=='string'||typeof v.cancelUrl!=='string'||
      (authority&&(v.provider!=='payos'||v.pointsReservationReady!==true)))fail('PAYOS_RPC_RESPONSE');
   return Object.freeze({...v});
 }
 function link(id){if(!ident(id))fail('PAYOS_RPC_LINK');return id}
 function boolean(v){if(typeof v!=='boolean')fail('PAYOS_RPC_RESPONSE');return v}
 return Object.freeze({
   async bind({paymentId,userId}){
     if(!positive(paymentId)||typeof userId!=='string'||!userId.trim())fail('PAYOS_RPC_ID');
     const b=checked(await call('cing_payos_bind_v1',{p_payment_id:paymentId,p_user_id:userId}),null);if(!b)fail('PAYOS_RPC_RESPONSE');return b;
   },
   async resolveAuthority(i){return checked(await call('cing_payos_authority_v1',args(i)),i,true)},
   async read(i){return checked(await call('cing_payos_read_v1',args(i)),i)},
   async claim(b){return boolean(await call('cing_payos_claim_v1',codeArgs(b)))},
   async attach(b,id){if(!boolean(await call('cing_payos_attach_v1',{...codeArgs(b),p_link:link(id)})))fail('PAYOS_RPC_NOT_COMMITTED')},
   async savePresentation(b,id,envelope){if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Buffer.byteLength(JSON.stringify(envelope))>65536)fail('PAYOS_RPC_ENVELOPE');if(!boolean(await call('cing_payos_save_presentation_v1',{...codeArgs(b),p_link:link(id),p_envelope:envelope})))fail('PAYOS_RPC_NOT_COMMITTED')},
   async readPresentation(b){const v=await call('cing_payos_read_presentation_v1',codeArgs(b));if(v!==null&&(typeof v!=='object'||Array.isArray(v)))fail('PAYOS_RPC_RESPONSE');return v}
 });
}
module.exports={makeRpcStore};
