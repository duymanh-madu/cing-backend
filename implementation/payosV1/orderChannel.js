'use strict';
// Explicit composition only. The checkout caller supplies canonical server pricing.
// No raw request, provider response or local POS success can authorize fulfillment.
const {makePayosOrderSession}=require('./orderSession');
const {makePayosStatusService}=require('./customerStatus');
const {makeZaloPopupPresentation}=require('../../routes/walletPayos/zaloPopupPresentation.cjs');
const {listAcceptedOrders,prepareOrderCompletion}=require('./completionPreparation');
const {isDeepStrictEqual}=require('node:util');

function check(ok){
  if(!ok)throw Object.assign(Error('PAYOS_ORDER_DENIED'),{statusCode:503});
}
function orderChannel({scope,api,checksumKey,now,flags={},authorize,createTransaction,reservePaymentPoints,popup}){
  check(typeof authorize==='function'&&typeof now==='function');
  const present=()=>flags.orderApproved===true&&flags.orderPresentation===true&&flags.orderSettlement===true;
  const intake=()=>present()&&flags.orderIntake===true;
  // authorize must open an owner/request-scoped gateway with SQL session
  // generation checks on each call. Never pass a general service-role client.
  async function context(principal,requestId){
    const user=principal?.customer?.phone;
    check(typeof user==='string'&&user.length>0&&user.trim()===user&&
      !!principal.customer.id&&principal.customer.id===principal.session?.customerId&&
      principal.session.platform==='zalo'&&Number.isSafeInteger(principal.session.generation)&&
      typeof requestId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId));
    const identity=structuredClone(principal);
    const {rpc,current}=await authorize(identity,requestId);
    async function guard(){
      check(isDeepStrictEqual(identity,principal)&&await current()===true);
    }
    await guard();
    const supabase={async rpc(name,args){
      await guard();
      check(args.p_tenant===scope.tenant&&args.p_channel===scope.channel&&
        (!('p_user' in args)||args.p_user===user)&&(!('p_request' in args)||args.p_request===requestId)&&
        (!('p_purpose' in args)||args.p_purpose==='order'));
      return rpc(name,args);
    }};
    const cfg={scope,supabase,now,checksumKey,enabled:true,purpose:'order',resolveUserId:()=>user,
      api:{query:code=>api.query(code),async create(body){
        await guard();
        check(intake()&&body.expiredAt>now());
        return api.create(body);
      }}};
    return {user,guard,cfg,customer:identity.customer};
  }
  return Object.freeze({
    async assertAvailable(principal,requestId){
      check(intake());
      const {guard}=await context(principal,requestId);
      await guard();
      check(intake());
    },
    async create(principal,canonical){
      check(intake());
      const p=structuredClone(canonical);
      const requestId=p.checkout_request_id;
      const {user,guard,cfg}=await context(principal,requestId);
      check(p.user_id===user&&intake()&&p.cart_snapshot);
      check(!(p.cart_snapshot.user_id!==p.user_id||p.cart_snapshot.customer_phone!==p.user_id||
    p.cart_snapshot.checkout_request_id!==p.checkout_request_id||p.cart_snapshot.checkout_fingerprint!==p.checkout_fingerprint||
    p.cart_snapshot.total_amount!==p.total_amount||p.cart_snapshot.remaining_payable!==p.total_amount||
    !Number.isSafeInteger(p.cart_snapshot.points_used)||p.cart_snapshot.points_used<0||
    !['pickup','delivery'].includes(p.cart_snapshot.order_type)));
      const session=makePayosOrderSession({...cfg,
        async createTransaction(args){await guard();check(intake());return createTransaction(args);},
        async reservePaymentPoints(args){await guard();check(intake());return reservePaymentPoints(args);}
      });
      await session.createPaymentSession(p);
      await guard();
      return {requestId,purpose:'order',amount:p.total_amount};
    },
    async status(principal,requestId){
      const {guard,cfg,customer}=await context(principal,requestId);
      const s=await makePayosStatusService(cfg).read({customer,requestId});
      await guard();
      if(!s)return null;
      // Popup-only. A pending payment is never a transferable checkout URL.
      if(s.state==='AWAITING_PAYMENT'&&!present())s.state='PAYMENT_PAUSED';
      return {...s,paymentUrl:null};
    },
    async presentation(principal,requestId){
      check(present());
      const {guard,cfg,customer}=await context(principal,requestId);
      const qr=await makeZaloPopupPresentation({...popup,...cfg}).read({customer,requestId});
      await guard();
      check(present()&&qr.expiredAt>now());
      return qr;
    }
  });
}

// Scheduled separately from intake. Only read accepted orders and inspect
// immutable claims. The private inspection function requires a reviewed adapter.
async function reconcileOrders({supabase,inspect,after='0',limit=20}){
  const page=await listAcceptedOrders({supabase,after,limit});
  const results=[];
  for(const paymentId of page.paymentIds){
    let state='REVIEW_REQUIRED';
    try{
      const outcome=await inspect(paymentId);
      check(outcome?.paymentId===paymentId&&outcome.dispatchEnabled===false&&
        outcome.completionEnabled===false&&outcome.remoteVerified===false);
      if(outcome.state==='NO_ATTEMPT'){
        const draft=await prepareOrderCompletion({supabase,paymentId});
        state=draft.state;
      }else if(outcome.state==='POS_OUTCOME_UNKNOWN')state='POS_OUTCOME_UNKNOWN';
      else if(outcome.state==='LOCAL_ACK_CANDIDATE')state='REMOTE_READBACK_REQUIRED';
    }catch{state='RETRY_OR_REVIEW_REQUIRED';}
    results.push({paymentId,state});
  }
  return {results,nextAfter:results.length===limit?page.nextAfter:'0',dispatchEnabled:false};
}
module.exports={orderChannel,reconcileOrders};
