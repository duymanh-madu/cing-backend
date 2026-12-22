'use strict';
// Staged provider transport. No settlement authority.
const {createHmac,timingSafeEqual}=require('node:crypto');
const ORIGIN='https://api-merchant.payos.vn';
const BASE='/v2/payment-requests';
const fail=(code)=>{throw new Error(code)};
const {createRequest,normalizeCreated}=require('./contract');
const isObj=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const nonneg=x=>Number.isSafeInteger(x)&&x>=0;
const linkId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const scalar=x=>x===null||typeof x==='boolean'||typeof x==='string'||Number.isSafeInteger(x);
function sortedFlat(obj){
  if(!isObj(obj))fail('SIGNED_SHAPE_UNSUPPORTED');
  return Object.fromEntries(Object.keys(obj).sort().map(k=>{
    if(!/^[A-Za-z][A-Za-z0-9]*$/.test(k)||!scalar(obj[k]))fail('SIGNED_SHAPE_UNSUPPORTED');
    return [k,obj[k]];
  }));
}
function canonical(data){
  if(!isObj(data))fail('SIGNED_SHAPE_UNSUPPORTED');
  return Object.keys(data).sort().map(k=>{
    if(!/^[A-Za-z][A-Za-z0-9]*$/.test(k))fail('SIGNED_SHAPE_UNSUPPORTED');
    let v=data[k];
    if(Array.isArray(v))v=JSON.stringify(v.map(sortedFlat));
    else if(!scalar(v))fail('SIGNED_SHAPE_UNSUPPORTED');
    if(v===null||v==='null'||v==='undefined')v='';
    // Reject delimiter ambiguity conservatively; legitimate unfamiliar formats go to review.
    if(typeof v==='string'&&v.includes('&'))fail('SIGNED_DELIMITER_UNSUPPORTED');
    return `${k}=${v}`;
  }).join('&');
}
function sign(d,key){return createHmac('sha256',key).update(canonical(d)).digest('hex')}
function verifyQuery(envelope,key,binding){
  if(!isObj(envelope)||envelope.code!=='00'||typeof envelope.signature!=='string'||!/^[a-f0-9]{64}$/i.test(envelope.signature))fail('QUERY_UNVERIFIED');
  const d=envelope.data;
  if(!timingSafeEqual(Buffer.from(sign(d,key),'hex'),Buffer.from(envelope.signature,'hex')))fail('QUERY_SIGNATURE_INVALID');
  if(!positive(binding.orderCode)||!positive(binding.amount)||d.orderCode!==binding.orderCode||d.amount!==binding.amount||!linkId(d.id)||(binding.paymentLinkId!=null&&binding.paymentLinkId!==d.id))fail('QUERY_IDENTITY_MISMATCH');
  if((Object.hasOwn(d,'currency')&&d.currency!=='VND')||
     (Object.hasOwn(binding,'currency')&&binding.currency!=='VND')||
     (Array.isArray(d.transactions)&&d.transactions.some(t=>Object.hasOwn(t,'currency')&&t.currency!=='VND')))fail('QUERY_CURRENCY_MISMATCH');
  if(!nonneg(d.amountPaid)||!nonneg(d.amountRemaining)||!Array.isArray(d.transactions)||typeof d.status!=='string')fail('QUERY_SHAPE_REVIEW');
  // GET lacks QR, receiver and checkout URL. No fabrication and no settlement authority.
  const clean=d.status==='PENDING'&&d.amountPaid===0&&d.amountRemaining===d.amount&&d.transactions.length===0;
  return Object.freeze({orderCode:d.orderCode,paymentLinkId:d.id,providerStatus:d.status,amount:d.amount,amountPaid:d.amountPaid,amountRemaining:d.amountRemaining,disposition:clean?'LINK_ID_OBSERVED':'PAYMENT_REVIEW_REQUIRED'});
}
function transport({clientId,apiKey,fetchImpl=globalThis.fetch,timeoutMs=10000,maxBytes=131072}){
  if(typeof clientId!=='string'||!clientId||typeof apiKey!=='string'||!apiKey||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||!Number.isSafeInteger(maxBytes)||maxBytes<1)fail('TRANSPORT_CONFIG_INVALID');
  async function send(method,code,body){
    if(method==='GET'&&!positive(code))fail('ORDER_CODE_INVALID');
    const url=ORIGIN+BASE+(method==='GET'?'/'+code:'');
    const controller=new AbortController();
    let timer;
    const operation=async()=>{
      const res=await fetchImpl(url,{method,redirect:'error',cache:'no-store',signal:controller.signal,headers:{'x-client-id':clientId,'x-api-key':apiKey,'content-type':'application/json','accept':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
      if(res.status!==200){controller.abort();fail('HTTP_'+res.status)}
      const length=res.headers.get('content-length');
      if(length!==null&&Number(length)>maxBytes){controller.abort();fail('RESPONSE_TOO_LARGE')}
      if(!res.body)fail('RESPONSE_BODY_MISSING');
      let size=0;const chunks=[];
      for await(const chunk of res.body){size+=chunk.length;if(size>maxBytes){controller.abort();fail('RESPONSE_TOO_LARGE')}chunks.push(Buffer.from(chunk));}
      let result;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{fail('RESPONSE_JSON_INVALID')}
      if(!isObj(result)||result.code!=='00')fail('PROVIDER_RESPONSE_REVIEW');
      return result;
    };
    // Bound the whole operation including body consumption, even with broken injected fetch.
    try{return await Promise.race([operation(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('TRANSPORT_TIMEOUT'))},timeoutMs)})]);}
    finally{clearTimeout(timer)}
  }
  return Object.freeze({create:body=>send('POST',null,body),query:code=>send('GET',code)});
}
// Store contract: read returns a committed mapping; claim atomically commits a one-way
// create-attempt marker and returns true only to one caller. attach commits verified id.
// The caller must supply the committed database store; not wired to production.
function coordinator({store,api,key,channel,now}){
  return async function advance(identity){
    const b=await store.read(identity);
    if(!b||b.tenant!==identity.tenant||b.transactionCode!==identity.transactionCode||b.channel!==channel||!positive(b.orderCode)||!positive(b.amount)||b.currency!=='VND')fail('COMMITTED_BINDING_REQUIRED');
    const recovery=async()=>{
      try{
        const q=verifyQuery(await api.query(b.orderCode),key,b);
        await store.attach(b,q.paymentLinkId);
        return {state:q.disposition,observation:q};
      }catch{return {state:'RECOVERY_REVIEW_REQUIRED'};}
    };
    if(b.attempted||b.paymentLinkId)return recovery();
    if(b.expiredAt<=now())return {state:'EXPIRED_WITHOUT_CREATE'};
    const body=createRequest({binding:b,returnUrl:b.returnUrl,cancelUrl:b.cancelUrl,now:now(),expiredAt:b.expiredAt},key);
    if(!await store.claim(b))return {state:'CREATE_ALREADY_CLAIMED'};
    // No retry of POST, even on 401, 429, duplicate, or ambiguous not-found.
    try{
      const raw=await api.create(body);
      canonical(raw.data); // reject delimiter ambiguity before P03A normalization
      const created=normalizeCreated({binding:b,request:body,envelope:raw,key});
      await store.attach(b,created.providerTransactionId);
      return {state:'LINK_CREATED',created};
    }catch{return recovery();}
  }
}
module.exports={transport,verifyQuery,coordinator};
