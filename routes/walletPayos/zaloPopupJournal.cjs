'use strict';
// Server-only. A caller-supplied Zalo order ID is never a verified association.
const fail=code=>{throw Error(code)};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const big=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
const states=['HANDOFF_OBSERVED','ORDER_ID_MISSING','POPUP_CLOSED','SDK_UNSUPPORTED','OUTCOME_UNKNOWN'];
const purposes=['order','wallet_topup'];
const validObservation=(s,id)=>states.includes(s)&&(s==='HANDOFF_OBSERVED'?ident(id):id===null);
function makeZaloPopupJournal({supabase,scope,appId,method,resolveUserId,readPresentation,guard,enabled=false,intakeEnabled=false,walletApproved=false,now=()=>Math.floor(Date.now()/1000)}={}){
 function config(){if(enabled!==true)fail('ZALO_POPUP_JOURNAL_DISABLED');if(!ident(scope?.tenant)||!ident(scope?.channel)||typeof appId!=='string'||!/^\d{1,32}$/.test(appId)||!['BANK','BANK_SANDBOX'].includes(method)||typeof supabase?.rpc!=='function'||[resolveUserId,guard].some(f=>typeof f!=='function'))fail('ZALO_POPUP_JOURNAL_CONFIG');}
 async function authority(customer,input,keys){config();if(!exact(input,keys)||!uuid(input.requestId)||!purposes.includes(input.purpose))fail('ZALO_POPUP_JOURNAL_ARGS');const user=resolveUserId(customer);if(typeof user!=='string'||!user||user!==user.trim()||user.length>128)fail('ZALO_POPUP_JOURNAL_AUTH');if(await guard(customer)!==true||resolveUserId(customer)!==user)fail('ZALO_POPUP_JOURNAL_AUTH');return user;}
 async function rpc(user,input,action,args){let r;try{r=await supabase.rpc('cing_payos_zalo_popup_journal_v1',{p_tenant:scope.tenant,p_channel:scope.channel,p_user:user,p_purpose:input.purpose,p_request:input.requestId,p_app:appId,p_method:method,p_action:action,p_args:args});}catch{fail('ZALO_POPUP_JOURNAL_UNAVAILABLE');}if(!r||r.error||!Object.hasOwn(r,'data'))fail('ZALO_POPUP_JOURNAL_UNAVAILABLE');const v=r.data;if(v===null&&action==='read')return null;
  if(!exact(v,['requestId','purpose','paymentId','orderCode','paymentLinkId','amount','appId','method','acquired','observedState','candidateOrderId','conflict','duplicateCandidate','verified'])||v.requestId!==input.requestId||v.purpose!==input.purpose||v.appId!==appId||v.method!==method||!big(v.paymentId)||!big(v.orderCode)||BigInt(v.orderCode)>9007199254740991n||!ident(v.paymentLinkId)||!pos(v.amount)||typeof v.acquired!=='boolean'||(action!=='claim'&&v.acquired)||v.verified!==false||typeof v.conflict!=='boolean'||typeof v.duplicateCandidate!=='boolean'||!(v.observedState===null&&v.candidateOrderId===null||validObservation(v.observedState,v.candidateOrderId)))fail('ZALO_POPUP_JOURNAL_RESPONSE');
  return Object.freeze({...v});
 }
 return Object.freeze({
  async claim({customer,input}={}){config();if(intakeEnabled!==true)fail('ZALO_POPUP_INTAKE_DISABLED');const user=await authority(customer,input,['requestId','purpose']);if(input.purpose==='wallet_topup'&&walletApproved!==true)fail('ZALO_POPUP_WALLET_BLOCKED');if(typeof readPresentation!=='function')fail('ZALO_POPUP_JOURNAL_CONFIG');const v=await readPresentation({customer,requestId:input.requestId,purpose:input.purpose});if(!exact(v,['requestId','purpose','amount','expiredAt','orderDescription','qrContent','method'])||v.requestId!==input.requestId||v.purpose!==input.purpose||v.method!==method||!pos(v.amount)||!pos(v.expiredAt)||v.expiredAt<=now()||typeof v.qrContent!=='string'||v.qrContent.length>512||!/^000201010212[\x20-\x7e]+6304[0-9A-F]{4}$/.test(v.qrContent))fail('ZALO_POPUP_JOURNAL_PRESENTATION');if(await guard(customer)!==true||resolveUserId(customer)!==user)fail('ZALO_POPUP_JOURNAL_AUTH');const r=await rpc(user,input,'claim',{amount:v.amount,expiredAt:v.expiredAt,qrContent:v.qrContent});if(r.amount!==v.amount)fail('ZALO_POPUP_JOURNAL_RESPONSE');if(await guard(customer)!==true||resolveUserId(customer)!==user)fail('ZALO_POPUP_JOURNAL_AUTH');return r.acquired===true;},
  async read({customer,input}={}){const user=await authority(customer,input,['requestId','purpose']);const r=await rpc(user,input,'read',{});if(await guard(customer)!==true||resolveUserId(customer)!==user)fail('ZALO_POPUP_JOURNAL_AUTH');return r;},
  async observe({customer,input}={}){const user=await authority(customer,input,['requestId','purpose','state','candidateOrderId']);if(!validObservation(input.state,input.candidateOrderId))fail('ZALO_POPUP_JOURNAL_OBSERVATION');const r=await rpc(user,input,'observe',{state:input.state,candidateOrderId:input.candidateOrderId});if(await guard(customer)!==true||resolveUserId(customer)!==user)fail('ZALO_POPUP_JOURNAL_AUTH');return r;}
 });
}
module.exports={makeZaloPopupJournal};
