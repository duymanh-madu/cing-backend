'use strict';
const {makeZaloPopupJournal}=require('./zaloPopupJournal.cjs');
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k.slice().sort().join(',');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const ident=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const purpose=x=>['order','wallet_topup'].includes(x);
const validToken=x=>typeof x==='string'&&/^[A-Za-z0-9._~+\/=-]{16,4096}$/.test(x);
const states=['HANDOFF_OBSERVED','ORDER_ID_MISSING','POPUP_CLOSED','SDK_UNSUPPORTED','OUTCOME_UNKNOWN'];
const fail=()=>{throw Error('PAYOS_POPUP_TRANSPORT_REJECTED')};
// Private staging boundary. Auth must independently verify Zalo proof, app,
// canonical customer and current exclusive MADU session. No cache/phone/user ID trust.
function makeZaloPopupTransport({enabled=false,intakeEnabled=false,walletApproved=false,scope,appId,method,shellOrigin,verifyShellSession,guardSession,resolveUserId,supabase,readPresentation,now=()=>Math.floor(Date.now()/1000)}={}){
 const reply=(status,data)=>({status,headers:{'Cache-Control':'no-store','Content-Type':'application/json','X-Content-Type-Options':'nosniff'},data});
 const validateSession=s=>exact(s,['customer','sessionId','appId','platform','expiresAt'])&&s.customer&&ident(s.sessionId)&&s.appId===appId&&s.platform==='zalo'&&Number.isSafeInteger(s.expiresAt)&&s.expiresAt>now();
 return Object.freeze({async handle({authorization,origin,method:httpMethod,path,body,contentType}={}){
  if(enabled!==true)return reply(503,{code:'POPUP_DISABLED'});
  if(!ident(scope?.tenant)||!ident(scope?.channel)||!/^\d{1,32}$/.test(appId||'')||!['BANK','BANK_SANDBOX'].includes(method)||typeof shellOrigin!=='string'||!/^https:\/\/[A-Za-z0-9.-]+$/.test(shellOrigin)||[verifyShellSession,guardSession,resolveUserId,readPresentation].some(f=>typeof f!=='function'))return reply(503,{code:'POPUP_DISABLED'});
  const prep=path==='/prepare',obs=path==='/observe';
  if(origin!==shellOrigin||httpMethod!=='POST'||contentType!=='application/json'||(!prep&&!obs))return reply(403,{code:'POPUP_REJECTED'});
  if(!exact(body,prep?['requestId','purpose']:['requestId','purpose','state','candidateOrderId'])||!uuid(body.requestId)||!purpose(body.purpose)||obs&&(!states.includes(body.state)||(body.state==='HANDOFF_OBSERVED'?!ident(body.candidateOrderId):body.candidateOrderId!==null)))return reply(400,{code:'POPUP_REJECTED'});
  if(prep&&(intakeEnabled!==true||body.purpose==='wallet_topup'&&walletApproved!==true))return reply(503,{code:'POPUP_DISABLED'});
  const token=typeof authorization==='string'&&authorization.startsWith('Bearer ')?authorization.slice(7):null;
  if(!validToken(token))return reply(401,{code:'POPUP_AUTH_REQUIRED'});
  try{
   const session=await verifyShellSession({proof:token,appId,scope});if(!validateSession(session))fail();
   const user=resolveUserId(session.customer);if(typeof user!=='string'||!user||user!==user.trim()||user.length>128)fail();
   const guard=async customer=>customer===session.customer&&validateSession(session)&&resolveUserId(customer)===user&&await guardSession({session,scope})===true&&validateSession(session)&&resolveUserId(customer)===user;
   if(!await guard(session.customer))fail();
   const input={requestId:body.requestId,purpose:body.purpose};
   // Bind exactly the one fresh, verified QR to the SQL claim. No second independent QR read.
   let v;
   if(prep){v=await readPresentation({customer:session.customer,...input});if(!exact(v,['requestId','purpose','amount','expiredAt','orderDescription','qrContent','method'])||v.requestId!==input.requestId||v.purpose!==input.purpose||v.method!==method||!Number.isSafeInteger(v.amount)||v.amount<=0||!Number.isSafeInteger(v.expiredAt)||v.expiredAt<=now()||v.expiredAt>now()+900||v.orderDescription!==(input.purpose==='order'?'CINGORDER':'CINGTOPUP')||typeof v.qrContent!=='string'||v.qrContent.length>512||!/^000201010212[\x20-\x7e]+6304[0-9A-F]{4}$/.test(v.qrContent))fail();v=Object.freeze({...v});}
   const journal=makeZaloPopupJournal({supabase,scope,appId,method,resolveUserId,readPresentation:async args=>{if(args.customer!==session.customer||args.requestId!==input.requestId||args.purpose!==input.purpose||!v)fail();return v;},guard,enabled:true,intakeEnabled,walletApproved,now});
   if(prep){if(await journal.claim({customer:session.customer,input})!==true||!await guard(session.customer)||v.expiredAt<=now())fail();return reply(200,v);}
   const r=await journal.observe({customer:session.customer,input:{...input,state:body.state,candidateOrderId:body.candidateOrderId}});
   if(r.verified!==false||!await guard(session.customer))fail();return reply(200,{requestId:input.requestId,purpose:input.purpose,recorded:true,verified:false});
  }catch{return reply(409,{code:'POPUP_REVIEW_REQUIRED'});}
 }});
}
module.exports={makeZaloPopupTransport};
