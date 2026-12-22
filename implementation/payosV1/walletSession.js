'use strict';
const {makeBoundSessionService}=require('./sessionGateway');
const fail=(code,statusCode=409)=>{throw Object.assign(new Error(code),{code,statusCode});};
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
const pos=n=>Number.isSafeInteger(n)&&n>0;
function makePayosWalletSession({supabase,scope,api,checksumKey,now,enabled=false,resolveWalletUserId,normalizeTopupAmount}){
 if(typeof resolveWalletUserId!=='function'||typeof normalizeTopupAmount!=='function'||typeof now!=='function')fail('PAYOS_WALLET_CONFIG',503);
 const {tenant,channel}=scope;
 const bound=makeBoundSessionService({supabase,scope:{tenant,channel},purpose:'wallet_topup',api,checksumKey,now,enabled});
 return Object.freeze({async create({customer,amount,requestId}){
  if(enabled!==true)fail('PAYOS_RELEASE_BLOCKED',503);
  if(!uuid(requestId))fail('PAYOS_WALLET_REQUEST_REQUIRED',400);
  requestId=requestId.toLowerCase();const userId=resolveWalletUserId(customer),n=normalizeTopupAmount(amount);
  if(typeof userId!=='string'||!userId||userId!==userId.trim()||!pos(n))fail('PAYOS_WALLET_INPUT',400);
  let r;try{r=await supabase.rpc('cing_payos_wallet_request_v1',{p_tenant:tenant,p_channel:channel,p_user:userId,p_request:requestId,p_amount:n});}catch{fail('PAYOS_WALLET_REQUEST_REVIEW');}
  const v=r?.data;
  if(r?.error||!v||!pos(v.paymentId)||v.userId!==userId||v.requestId!==requestId||v.amount!==n||v.purpose!=='wallet_topup'||v.provider!=='payos'||v.status!=='pending'||!pos(v.expiredAt)||v.expiredAt<=now()||v.expiredAt>2147483647||typeof v.replayed!=='boolean'||typeof v.transactionCode!=='string'||!/^PAY-[0-9]+-[0-9A-F]{8}$/.test(v.transactionCode))fail('PAYOS_WALLET_REQUEST_REVIEW');
  const link=await bound.createForTransaction({paymentId:v.paymentId,userId,transactionCode:v.transactionCode,amount:n});
  const expired_at=new Date(v.expiredAt*1000).toISOString();
  return {amount:n,payment:{success:true,payment:{id:v.paymentId,user_id:userId,transaction_code:v.transactionCode,payment_provider:'payos',payment_method:'payos',payment_purpose:'wallet_topup',payment_status:'pending',amount:n,expired_at},paymentUrl:link.paymentUrl,qrContent:link.qrContent,deeplink:null,deeplinkMiniApp:null,zaloOrder:null,expired_at,replayed:v.replayed}};
 }});
}
// Explicit opt-in composition; default route never creates transactions.
function makePayosWalletHandler(session=null){return async(req,res)=>{
 try{if(!session)fail('PAYOS_RELEASE_BLOCKED',503);const b=req.body;
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['amount','request_id'].includes(k)))fail('PAYOS_WALLET_REQUEST_ARGS',400);
  const data=await session.create({customer:req.customer,amount:b.amount,requestId:b.request_id});return res.json({success:true,data});
 }catch(e){return res.status(Number(e.statusCode)||409).json({success:false,code:e.code||'PAYOS_WALLET_REQUEST_REVIEW',message:'Không thể tạo phiên nạp payOS. Vui lòng kiểm tra giao dịch trước khi thử lại.'});}
};}
module.exports={makePayosWalletSession,makePayosWalletHandler};
