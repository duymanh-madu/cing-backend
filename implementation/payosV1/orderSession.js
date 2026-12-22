"use strict";
const {isDeepStrictEqual}=require('node:util');
const {makeBoundSessionService}=require('./sessionGateway');
const fail=(code,statusCode=409)=>{throw Object.assign(new Error(code),{code,statusCode});};
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
const ident=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const pos=n=>Number.isSafeInteger(n)&&n>0;
// Composition is explicitly server-owned. No request supplies scope, credentials or enablement.
function makePayosOrderSession({supabase,scope,api,checksumKey,now,enabled=false,createTransaction,reservePaymentPoints}){
 if(!ident(scope?.tenant)||!ident(scope?.channel)||typeof now!=='function'||typeof createTransaction!=='function'||typeof reservePaymentPoints!=='function')fail('PAYOS_ORDER_CONFIG',503);
 const tenant=scope.tenant,channel=scope.channel;
 const bound=makeBoundSessionService({supabase,scope:{tenant,channel},purpose:'order',api,checksumKey,now,enabled});
 async function preflight(p=null){
  if(enabled!==true)fail('PAYOS_RELEASE_BLOCKED',503);
  let r;try{r=await supabase.rpc('cing_payos_order_preflight_v1',{p_tenant:tenant,p_channel:channel,p_user:p?.user_id??null,p_request:p?.checkout_request_id??null,p_fingerprint:p?.checkout_fingerprint??null,p_amount:p?.total_amount??null,p_snapshot:p?.cart_snapshot??null});}catch{fail('PAYOS_ORDER_PREFLIGHT_DENIED',503);}
  if(!r||r.error||r.data!==true)fail('PAYOS_ORDER_PREFLIGHT_DENIED',503);
 }
 return Object.freeze({assertAvailable:()=>preflight(),async createPaymentSession(p){
  if(enabled!==true)fail('PAYOS_RELEASE_BLOCKED',503);
  if(!p||p.payment_provider!=='payos'||p.payment_method!=='payos'||p.payment_purpose!=='order'||typeof p.user_id!=='string'||!p.user_id.trim()||!uuid(p.checkout_request_id)||!(/^[a-f0-9]{64}$/).test(p.checkout_fingerprint)||!pos(p.total_amount)||!p.cart_snapshot||p.cart_snapshot.voucher_discount!==0||p.cart_snapshot.manual_shipping_quote_required!==false)fail('PAYOS_ORDER_INPUT');
  // Normalize JSON exactly as it is serialized to PostgreSQL. Capture before awaits.
  p=JSON.parse(JSON.stringify(p));
  await preflight(p);
  const ts=now();if(!pos(ts)||ts>2147482747)fail('PAYOS_ORDER_CLOCK',503);
  const expired_at=new Date((ts+900)*1000).toISOString();
  const row=await createTransaction({user_id:p.user_id,payment_provider:'payos',payment_method:'payos',payment_purpose:'order',amount:p.total_amount,cart_snapshot:p.cart_snapshot,expired_at,checkout_request_id:p.checkout_request_id,checkout_fingerprint:p.checkout_fingerprint});
  if(!row||!pos(row.id)||row.user_id!==p.user_id||row.payment_provider!=='payos'||row.payment_method!=='payos'||row.payment_purpose!=='order'||row.payment_status!=='pending'||row.checkout_request_id!==p.checkout_request_id.toLowerCase()||row.checkout_fingerprint!==p.checkout_fingerprint||!(row.amount===p.total_amount||row.amount===String(p.total_amount))||!isDeepStrictEqual(row.cart_snapshot,p.cart_snapshot)||typeof row.transaction_code!=='string'||!/^PAY-[0-9]+-[0-9A-F]{8}$/.test(row.transaction_code)||!Number.isFinite(Date.parse(row.expired_at))||Date.parse(row.expired_at)<=now()*1000)fail('PAYOS_ORDER_TRANSACTION_REVIEW');
  const hold=await reservePaymentPoints({paymentTransactionId:row.id});
  const pts=p.cart_snapshot.points_used;
  if(!Number.isSafeInteger(pts)||pts<0||!hold||hold.payment_transaction_id!==row.id||hold.user_id!==p.user_id||hold.points_reserved!==pts||hold.reservation_status!==(pts===0?'not_required':'reserved'))fail('PAYOS_ORDER_POINTS_REVIEW');
  const link=await bound.createForTransaction({paymentId:row.id,userId:p.user_id,transactionCode:row.transaction_code,amount:p.total_amount});
  return {success:true,payment:{id:row.id,user_id:row.user_id,transaction_code:row.transaction_code,payment_provider:'payos',payment_method:'payos',payment_purpose:'order',payment_status:'pending',amount:p.total_amount,expired_at:row.expired_at},pointReservation:hold,paymentUrl:link.paymentUrl,qrContent:link.qrContent,deeplink:null,deeplinkMiniApp:null,zaloOrder:null,expired_at:row.expired_at,replayed:row._checkout_replayed===true};
 }});
}
module.exports={makePayosOrderSession};
