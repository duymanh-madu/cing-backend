'use strict';
const {previewPayosProjection}=require('./iposProjection');
function fail(code){throw Object.assign(new Error(code),{code});}
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const money=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const nonblank=v=>typeof v==='string'&&v.trim().length>0;
function prepareDraft(data,paymentId){
 if(!object(data))fail('PAYOS_PREPARE_RESPONSE');
 if(['EXISTING_EFFECT_REVIEW','POINTS_REVIEW'].includes(data.state)){
  if(data.paymentId!==paymentId)fail('PAYOS_PREPARE_ID');
  return {state:data.state,paymentId,dispatchEnabled:false};
 }
 const {proof,snapshot:s}=data;
 if(data.state!=='PREVIEW_ONLY'||!object(proof)||proof.state!=='ACCEPTED_PROOF_PRESENT'||proof.paymentId!==paymentId||!object(s)||!nonblank(data.userId)||s.user_id!==data.userId||!nonblank(data.checkoutRequestId)||s.checkout_request_id!==data.checkoutRequestId||!nonblank(data.checkoutFingerprint)||s.checkout_fingerprint!==data.checkoutFingerprint)fail('PAYOS_PREPARE_IDENTITY');
 const fields=['subtotal','shipping_fee','tier_discount','pre_points_payable','points_used','point_value_vnd','points_discount','remaining_payable','total_amount'];
 if(fields.some(k=>!money(s[k]))||s.points_used>2147483647||s.total_amount<=0||String(s.total_amount)!==proof.amount)fail('PAYOS_PREPARE_MONEY');
 // Current checkout snapshot omits voucher_discount. Never guess unexplained reductions.
 if(!Number.isSafeInteger(s.subtotal+s.shipping_fee)||s.subtotal+s.shipping_fee-s.tier_discount!==s.pre_points_payable||s.pre_points_payable-s.points_discount!==s.remaining_payable||s.remaining_payable!==s.total_amount||!Number.isSafeInteger(s.points_used*s.point_value_vnd)||s.points_used*s.point_value_vnd!==s.points_discount||(s.points_used>0&&s.point_value_vnd===0))fail('PAYOS_PREPARE_PRICE_REVIEW');
 if(!Array.isArray(s.items)||s.items.length===0)fail('PAYOS_PREPARE_ITEMS');
 let total=0,cups=0;
 for(const item of s.items){
  if(!object(item)||!nonblank(item.item_id)||item.item_id!==item.store_item_id||item.id!==item.item_id||!nonblank(item.name)||!money(item.quantity)||item.quantity===0||item.qty!==item.quantity||!money(item.price)||item.price!==item.unit_price||!money(item.line_total)||item.line_total!==item.price*item.quantity||!Number.isSafeInteger(item.price*item.quantity))fail('PAYOS_PREPARE_ITEM_INVALID');
  total+=item.line_total;cups+=item.quantity;
  if(!Number.isSafeInteger(total)||!Number.isSafeInteger(cups))fail('PAYOS_PREPARE_ITEM_OVERFLOW');
 }
 if(total!==s.subtotal)fail('PAYOS_PREPARE_SUBTOTAL');
 if(!nonblank(s.customer_phone)||s.customer_phone!==data.userId)fail('PAYOS_PREPARE_PHONE_REVIEW');
 if(!['delivery','pickup','DELI','STORE','deli','store'].includes(s.order_type))fail('PAYOS_PREPARE_ORDER_TYPE');
 const delivery=['delivery','DELI','deli'].includes(s.order_type),lat=s.delivery_latitude,lng=s.delivery_longitude;
 if(delivery&&(!nonblank(s.shipping_address)||typeof lat!=='number'||typeof lng!=='number'||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||lat!==s.destination_latitude||lng!==s.destination_longitude))fail('PAYOS_PREPARE_DELIVERY');
 if(!delivery&&(lat!=null||lng!=null))fail('PAYOS_PREPARE_PICKUP_LOCATION');
 const draft={payment_transaction_id:paymentId,payment_method:'payos',payment_status:'paid',user_id:data.userId,customer_phone:s.customer_phone,customer_name:s.customer_name||'Khách hàng',items:JSON.parse(JSON.stringify(s.items)),subtotal:s.subtotal,shipping_fee:s.shipping_fee,total_amount:s.total_amount,points_used:s.points_used,tier_discount:s.tier_discount,points_discount:s.points_discount,order_type:s.order_type,shipping_address:s.shipping_address||'',note:s.note||'',delivery_latitude:lat??null,delivery_longitude:lng??null,delivery_address_detail:s.delivery_address_detail??null,delivery_location_source:s.delivery_location_source??null};
 // Not an order, no generated order_code or status; never dispatch this preview.
 return {state:'PREVIEW_ONLY',paymentId,dispatchEnabled:false,cups,draft,paymentInfo:previewPayosProjection(draft,proof)};
}
async function prepareOrderCompletion({supabase,paymentId}){
 if(!id(paymentId))fail('PAYOS_PREPARE_ID');
 let result;try{result=await supabase.rpc('cing_payos_prepare_order_completion_v1',{p_payment_id:paymentId});}catch{fail('PAYOS_PREPARE_RPC_FAILED');}
 if(result?.error)fail('PAYOS_PREPARE_RPC_FAILED');
 return prepareDraft(result?.data,paymentId);
}
async function listAcceptedOrders({supabase,after='0',limit=100}){
 if(!(after==='0'||id(after))||!Number.isInteger(limit)||limit<1||limit>100)fail('PAYOS_DISCOVERY_INPUT');
 let r;try{r=await supabase.rpc('cing_payos_list_accepted_orders_v1',{p_after:after,p_limit:limit});}catch{fail('PAYOS_DISCOVERY_RPC_FAILED');}
 if(r?.error||!Array.isArray(r?.data)||r.data.length>limit)fail('PAYOS_DISCOVERY_RPC_FAILED');
 let last=BigInt(after);for(const x of r.data){if(!id(x)||BigInt(x)<=last)fail('PAYOS_DISCOVERY_ORDER');last=BigInt(x);}
 return {paymentIds:r.data,nextAfter:String(last),dispatchEnabled:false};
}
module.exports={prepareOrderCompletion,listAcceptedOrders};
