'use strict';
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
const states=new Set(['REVIEW_REQUIRED','PAYMENT_ACCEPTED','ORDER_CREATED_PENDING_POS','WALLET_CREDITED','EXPIRED_UNCONFIRMED','PAYMENT_PAUSED','LINK_NOT_STARTED','LINK_OUTCOME_UNKNOWN','AWAITING_PAYMENT']);
const fail=(code,statusCode)=>{throw Object.assign(new Error(code),{code,statusCode});};
const pos=n=>Number.isSafeInteger(n)&&n>0;
function makePayosStatusService({supabase,scope,purpose,resolveUserId,enabled=false}){
 const {tenant,channel}=scope||{};
 if(!['order','wallet_topup'].includes(purpose)||typeof resolveUserId!=='function'||!supabase||typeof supabase.rpc!=='function'||!/^[-\w]{1,128}$/.test(tenant||'')||!/^[-\w]{1,128}$/.test(channel||''))fail('PAYOS_STATUS_CONFIG',503);
 return Object.freeze({async read({customer,requestId}){
  if(enabled!==true)fail('PAYOS_RELEASE_BLOCKED',503);
  if(!uuid(requestId))fail('PAYOS_STATUS_ARGS',400);
  requestId=requestId.toLowerCase();const user=resolveUserId(customer);
  if(typeof user!=='string'||!user||user!==user.trim()||user.length>128)fail('PAYOS_STATUS_AUTH_REQUIRED',401);
  let r;try{r=await supabase.rpc('cing_payos_customer_status_v1',{p_tenant:tenant,p_channel:channel,p_user:user,p_purpose:purpose,p_request:requestId});}catch{fail('PAYOS_STATUS_UNAVAILABLE',503);}
  if(!r||r.error||!Object.hasOwn(r,'data'))fail('PAYOS_STATUS_UNAVAILABLE',503);
  const v=r.data;if(v===null)return null;
  if(!v||v.requestId!==requestId||v.purpose!==purpose||typeof v.paymentId!=='string'||!(/^[1-9][0-9]{0,18}$/.test(v.paymentId))||typeof v.transactionCode!=='string'||!/^PAY-[0-9]+-[0-9A-F]{8}$/.test(v.transactionCode)||!pos(v.amount)||v.currency!=='VND'||!pos(v.expiredAt)||v.expiredAt>2147483647||!states.has(v.state))fail('PAYOS_STATUS_CONTRACT',503);
  if((purpose==='order'&&v.state==='WALLET_CREDITED')||(purpose==='wallet_topup'&&['PAYMENT_ACCEPTED','ORDER_CREATED_PENDING_POS'].includes(v.state)))fail('PAYOS_STATUS_CONTRACT',503);
  if(v.state==='AWAITING_PAYMENT'?typeof v.paymentUrl!=='string'||!/^https:\/\/pay\.payos\.vn\/web\/[A-Za-z0-9_-]{1,128}$/.test(v.paymentUrl):v.paymentUrl!==null)fail('PAYOS_STATUS_CONTRACT',503);
  if(v.state==='WALLET_CREDITED'?(!Number.isSafeInteger(v.bonusAmount)||v.bonusAmount<0):v.bonusAmount!==null)fail('PAYOS_STATUS_CONTRACT',503);
  const {paymentId,transactionCode,amount,currency,expiredAt,state,paymentUrl,bonusAmount}=v;
  return {requestId,purpose,paymentId,transactionCode,amount,currency,expiredAt,state,paymentUrl,bonusAmount};
 }});
}
function makePayosStatusHandler(service=null){return async(req,res)=>{
 res.set('Cache-Control','no-store');
 try{if(!service)fail('PAYOS_RELEASE_BLOCKED',503);const q=req.query;
  if(!q||Object.keys(q).length!==1||!Object.hasOwn(q,'request_id')||!uuid(q.request_id))fail('PAYOS_STATUS_ARGS',400);
  const data=await service.read({customer:req.customer,requestId:q.request_id});
  if(data===null)return res.status(404).json({success:false,code:'PAYOS_STATUS_NOT_FOUND',message:'Chưa tìm thấy giao dịch. Không tự tạo yêu cầu mới nếu đã chuyển tiền.'});
  return res.json({success:true,data});
 }catch(e){const status=[400,401,503].includes(e?.statusCode)?e.statusCode:503;return res.status(status).json({success:false,code:['PAYOS_RELEASE_BLOCKED','PAYOS_STATUS_ARGS','PAYOS_STATUS_AUTH_REQUIRED'].includes(e?.code)?e.code:'PAYOS_STATUS_UNAVAILABLE',message:'Chưa thể kiểm tra giao dịch. Vui lòng thử kiểm tra lại.'});}
};}
module.exports={makePayosStatusService,makePayosStatusHandler};
