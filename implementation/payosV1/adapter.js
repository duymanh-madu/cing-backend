'use strict';
// Staged adapter core. Registry deliberately blocked until settlement is implemented.
const {coordinator,verifyQuery} = require('./transport');
const {createRequest,normalizeCreated} = require('./contract');
function reject(code,statusCode=409){const e=new Error(code);e.code=code;e.statusCode=statusCode;throw e;}
const positive=n=>Number.isSafeInteger(n)&&n>0;
const identifier=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const txCode=s=>typeof s==='string'&&/^PAY-[0-9]+-[0-9A-F]{8}$/.test(s);
const bindingFields=['tenant','channel','transactionCode','orderCode','amount','purpose','currency','returnUrl','cancelUrl','expiredAt'];
// resolveAuthority MUST be a trusted server-side lookup by transaction code and
// authenticated server scope. It must not derive its result from client input.
// The injected store must implement committed reads, durable claim and link attach.
// Provisioning the mapping, authenticating scope, loading per-channel secrets,
// and the actual durable presentation RPC are outside this staged module.
function makePayosProvider({scope,resolveAuthority,store,api,checksumKey,now,enabled=false,purpose='order'}){
 if(!['order','wallet_topup'].includes(purpose)||typeof enabled!=='boolean'||!scope||!identifier(scope.tenant)||!identifier(scope.channel)||typeof resolveAuthority!=='function'||!store||typeof store.savePresentation!=='function'||typeof store.readPresentation!=='function'||!api||typeof now!=='function'||typeof checksumKey!=='string'||!checksumKey)reject('PAYOS_ADAPTER_CONFIG_INVALID',503);
 const tenant=scope.tenant, channel=scope.channel;
 return Object.freeze({async createPayment(input){
  if(!enabled)reject('PAYOS_DISABLED',503);
  if(!input||!txCode(input.transactionCode)||!positive(input.amount))reject('PAYOS_REQUEST_INVALID',400);
  // Existing orchestrator passes these fields, not a tenant or provider identity.
  // Reject additional scope selectors rather than accidentally trusting them.
  if(Object.keys(input).some(k=>!['transactionCode','amount','description','cartSnapshot'].includes(k)))reject('PAYOS_REQUEST_SCOPE_FORBIDDEN',400);
  const {transactionCode,amount}=input;
  const authority=await resolveAuthority({tenant,channel,transactionCode});
  if(!authority||authority.tenant!==tenant||authority.channel!==channel||authority.transactionCode!==transactionCode||authority.provider!=='payos'||authority.amount!==amount||authority.currency!=='VND'||!positive(authority.orderCode)||!positive(authority.expiredAt))reject('PAYOS_AUTHORITY_MISMATCH');
  // Explicitly block wallet topups pending provider approval and settlement audit.
  if(authority.purpose!==purpose)reject('PAYOS_PURPOSE_DISABLED');
  if(purpose==='order'?authority.pointsReservationReady!==true:authority.walletFundingReady!==true)reject('PAYOS_FUNDING_NOT_READY');
  const snapshot=Object.freeze({...authority});
  const guardedStore={
   async read(identity){const b=await store.read(identity);if(!b||bindingFields.some(k=>b[k]!==snapshot[k]))reject('PAYOS_BINDING_MISMATCH');return Object.freeze({...b});},
   claim:b=>store.claim(b),attach:(b,id)=>store.attach(b,id)
  };
  // Save the original verified envelope and link in ONE committed operation.
  // The future RPC store must enforce this atomically. Never return uncommitted QR.
  const checked=(b,envelope)=>{
   if(!envelope||!envelope.data||Object.values(envelope.data).some(v=>typeof v==='string'&&v.includes('&')))reject('PAYOS_PRESENTATION_SHAPE');
   const request=createRequest({binding:b,returnUrl:b.returnUrl,cancelUrl:b.cancelUrl,now:now(),expiredAt:b.expiredAt},checksumKey);
   const c=normalizeCreated({binding:b,request,envelope,key:checksumKey});
   if(b.paymentLinkId&&b.paymentLinkId!==c.providerTransactionId)reject('PAYOS_PRESENTATION_LINK_MISMATCH');
   return c;
  };
  const identity={tenant,transactionCode};
  const wrapped={query:code=>api.query(code),create:async body=>{
   const envelope=await api.create(body);
   const c=checked(snapshot,envelope);
   await store.savePresentation(snapshot,c.providerTransactionId,envelope);
   return envelope;
  }};
  const r=await coordinator({store:guardedStore,api:wrapped,key:checksumKey,channel,now})(identity);
  if(!['LINK_CREATED','LINK_ID_OBSERVED'].includes(r.state))reject('PAYOS_'+r.state);
  const fresh=await guardedStore.read(identity);
  if(now()>=fresh.expiredAt)reject('PAYOS_PRESENTATION_EXPIRED');
  const envelope=await store.readPresentation(fresh);
  if(!envelope||!fresh.paymentLinkId)reject('PAYOS_PRESENTATION_REVIEW_REQUIRED');
  const c=checked(fresh,envelope);
  const obs=r.state==='LINK_ID_OBSERVED'?r.observation:verifyQuery(await api.query(fresh.orderCode),checksumKey,fresh);
  if(!obs||obs.disposition!=='LINK_ID_OBSERVED'||obs.paymentLinkId!==c.providerTransactionId||obs.orderCode!==fresh.orderCode||obs.amount!==fresh.amount)reject('PAYOS_PAYMENT_REVIEW_REQUIRED');
  if(now()>=fresh.expiredAt)reject('PAYOS_PRESENTATION_EXPIRED');
  return {provider:'payos',providerTransactionId:c.providerTransactionId,paymentUrl:c.paymentUrl,qrContent:c.qrContent,raw:{...c.raw}};

 }});
}
module.exports={makePayosProvider};
