'use strict';
// Candidate read-only service. Never creates a payment, binds a Zalo order or settles funds.
const {createRequest,normalizeCreated}=require('../../implementation/payosV1/contract');
const {verifyQuery}=require('../../implementation/payosV1/transport');
const {makeSessionGateway}=require('../../implementation/payosV1/sessionGateway');
const {makePayosStatusService}=require('../../implementation/payosV1/customerStatus');
const fail=code=>{throw Error(code)};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
function crc16(s){let crc=0xffff;for(const b of Buffer.from(s,'ascii')){crc^=b<<8;for(let i=0;i<8;i++)crc=(crc&0x8000)?((crc<<1)^0x1021)&0xffff:(crc<<1)&0xffff;}return crc.toString(16).toUpperCase().padStart(4,'0');}
function tlv(s){const out=Object.create(null);for(let i=0;i<s.length;){const h=s.slice(i,i+4);if(!/^\d{4}$/.test(h))fail('ZALO_QR_TLV');const id=h.slice(0,2),n=Number(h.slice(2));i+=4;if(!n||i+n>s.length||Object.hasOwn(out,id))fail('ZALO_QR_TLV');out[id]=s.slice(i,i+n);i+=n;}return out;}
// Deliberately conservative ASCII, single account-transfer profile, exact original QR.
// Unknown provider profiles go to review; never regenerate a QR from fields.
function validateVietQR(q,expected){
 if(typeof q!=='string'||q.length<40||q.length>512||!/^[\x20-\x7e]+$/.test(q)||q!==q.trim()||!/6304[0-9A-F]{4}$/.test(q)||crc16(q.slice(0,-4))!==q.slice(-4))fail('ZALO_QR_CRC_OR_FORMAT');
 const t=tlv(q);if(!exact(t,['00','01','38','53','54','58','62','63'])||!q.startsWith('000201010212')||t['00']!=='01'||t['01']!=='12'||t['53']!=='704'||t['58']!=='VN')fail('ZALO_QR_PROFILE');
 const merchant=tlv(t['38']);if(!exact(merchant,['00','01','02'])||merchant['00']!=='A000000727'||merchant['02']!=='QRIBFTTA')fail('ZALO_QR_SERVICE');
 const recipient=tlv(merchant['01']),extra=tlv(t['62']);
 if(!exact(recipient,['00','01'])||!/^\d{6}$/.test(recipient['00'])||!/^[A-Za-z0-9]{1,30}$/.test(recipient['01'])||!exact(extra,['08']))fail('ZALO_QR_RECIPIENT_PROFILE');
 if(!positive(expected?.amount)||t['54']!==String(expected.amount)||recipient['00']!==expected.bin||recipient['01']!==expected.accountNumber||extra['08']!==expected.description)fail('ZALO_QR_IDENTITY');
 return q;
}
const sameStatus=(a,b)=>['requestId','purpose','paymentId','transactionCode','amount','currency','expiredAt','state','paymentUrl','bonusAmount'].every(k=>a[k]===b[k]);
function makeZaloPopupPresentation({supabase,scope,purpose,resolveUserId,api,checksumKey,method,approvedBankBin,enabled=false,walletApproved=false,now=()=>Math.floor(Date.now()/1000)}={}){
 const ready=()=>{if(enabled!==true||purpose==='wallet_topup'&&walletApproved!==true)fail('ZALO_POPUP_RELEASE_BLOCKED');if(!['BANK','BANK_SANDBOX'].includes(method)||!/^\d{6}$/.test(approvedBankBin||'')||typeof checksumKey!=='string'||!checksumKey||typeof api?.query!=='function')fail('ZALO_POPUP_CONFIG');};
 return Object.freeze({async read({customer,requestId}={}){
  ready();if(!uuid(requestId))fail('ZALO_POPUP_REQUEST');
  const status=makePayosStatusService({supabase,scope,purpose,resolveUserId,enabled:true});
  const store=makeSessionGateway({supabase,scope,purpose});
  const s=await status.read({customer,requestId});
  const current=()=>{const n=now();if(!positive(n)||!s||s.state!=='AWAITING_PAYMENT'||s.expiredAt<=n||s.expiredAt>n+900||s.purpose!==purpose||!positive(s.amount)||!s.paymentId||BigInt(s.paymentId)>9223372036854775807n)fail('ZALO_POPUP_NOT_PAYABLE');return n;};
  current();const b=await store.resolveAuthority({tenant:scope.tenant,channel:scope.channel,purpose,transactionCode:s.transactionCode});
  if(!b.attempted||!identifier(b.paymentLinkId)||b.amount!==s.amount||b.expiredAt!==s.expiredAt||s.paymentUrl!==`https://pay.payos.vn/web/${b.paymentLinkId}`)fail('ZALO_POPUP_BINDING');
  const envelope=await store.readPresentation(b);if(!envelope?.data||Object.values(envelope.data).some(v=>typeof v==='string'&&v.includes('&')))fail('ZALO_POPUP_PRESENTATION');
  const request=createRequest({binding:b,returnUrl:b.returnUrl,cancelUrl:b.cancelUrl,now:current(),expiredAt:b.expiredAt},checksumKey);
  const c=normalizeCreated({binding:b,request,envelope,key:checksumKey});
  if(c.providerTransactionId!==b.paymentLinkId||c.paymentUrl!==s.paymentUrl||c.raw.bin!==approvedBankBin)fail('ZALO_POPUP_BINDING');
  const qrContent=validateVietQR(c.qrContent,c.raw);
  let observation;try{observation=await api.query(b.orderCode);}catch{fail('ZALO_POPUP_QUERY_UNAVAILABLE');}
  const obs=verifyQuery(observation,checksumKey,b);
  if(obs.disposition!=='LINK_ID_OBSERVED'||obs.paymentLinkId!==b.paymentLinkId||obs.amount!==s.amount||obs.orderCode!==b.orderCode)fail('ZALO_POPUP_NOT_PAYABLE');
  const fresh=await status.read({customer,requestId});if(!fresh||!sameStatus(s,fresh))fail('ZALO_POPUP_STATUS_CHANGED');current();
  // No payment ID, account fields, provider envelope, checkout URL or secret returned.
  return Object.freeze({requestId,purpose,amount:s.amount,expiredAt:s.expiredAt,orderDescription:c.raw.description,qrContent,method});
 }});
}
module.exports={validateVietQR,makeZaloPopupPresentation};
