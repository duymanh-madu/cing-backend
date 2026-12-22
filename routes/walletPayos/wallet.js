'use strict';
const {makePayosWalletSession}=require('../../implementation/payosV1/walletSession');
const {makePayosStatusService}=require('../../implementation/payosV1/customerStatus');
const {makeLeasedRuntime}=require('../../implementation/payosV1/leasedRuntime');
const {makeSupabaseGateway}=require('../../implementation/payosV1/supabaseGateway');
const {makeZaloPopupPresentation}=require('./zaloPopupPresentation.cjs');
const {makeZaloPopupTransport}=require('./zaloPopupTransport.cjs');
const {createZaloIdentityVerifier}=require('../../implementation/accepted/zaloAuthService');
const purpose='wallet_topup';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
function check(ok,statusCode=409){
  if(!ok)throw Object.assign(Error('WALLET_DENIED'),{statusCode});
}
function exact(v,fields){
  return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
}
// Only a trusted backend principal can construct this request-scoped SQL adapter.
function owned(pool,scope,principal,requestId){
  const {customer:c,session:s}=principal;
  check(uuid(requestId)&&c.id===s.customerId&&s.platform==='zalo'&&Number.isSafeInteger(s.generation),401);
  return {async rpc(name,p){
    check(p.p_tenant===scope.tenant&&p.p_channel===scope.channel);
    if('p_user' in p)check(p.p_user===c.phone);
    if('p_request' in p)check(p.p_request===requestId);
    if('p_purpose' in p)check(p.p_purpose===purpose);
    let operation,args={};
    switch(name){
      case 'cing_payos_wallet_request_v1':operation='request';args={amount:p.p_amount};break;
      case 'cing_payos_customer_status_v1':operation='status';break;
      case 'cing_payos_session_v1':operation='session';args={action:p.p_action,args:p.p_args};break;
      case 'cing_payos_zalo_popup_journal_v1':operation='journal';args={action:p.p_action,args:p.p_args,app:p.p_app,method:p.p_method};break;
      default:check(false);
    }
    const q='SELECT public.cing_z01_wallet_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS data';
    const params=[scope.tenant,scope.channel,c.id,c.phone,c.zalo_id,s.sessionId,s.generation,
      requestId,operation,JSON.stringify(args)];
    // Each invocation is one standalone SQL transaction. Never retry a provider
    // operation, transport error or ambiguous commit.
    for(let attempt=0;;attempt++){
      try{return (await pool.query(q,params)).rows[0];}
      catch(error){
        if(attempt>=2||!['55P03','40P01','40001'].includes(error.code))throw error;
        await new Promise(resolve=>setTimeout(resolve,20*(attempt+1)));
      }
    }
  }};
}
function compose({authority,pool,scope,flags={},api,checksumKey,provider,popup,normalizeTopupAmount,
                  recoveryClient,onError,now=()=>Math.floor(Date.now()/1000)}){
  const resolveUserId=c=>c.phone;
  const enabled=k=>flags[k]===true;
  const present=()=>enabled('walletApproved')&&enabled('presentation')&&enabled('settlement');
  const intake=()=>enabled('intake')&&present();
  const verify=createZaloIdentityVerifier(provider);
  const gateway=makeSupabaseGateway(recoveryClient,scope);
  // Restrict this worker and webhook to Wallet. The database policy also keeps orders off.
  const walletGateway={async call(name,args){
    if(name==='recovery_lookup_v1'){
      const value=await gateway.call(name,args);
      return value?.purpose===purpose?value:null;
    }
    return gateway.call(name,args);
  }};
  const runtime=makeLeasedRuntime({gateway:walletGateway,api,scope,checksumKey,enabled:true,onError});
  const auth=req=>authority.authenticate(/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1]);
  function config(principal,id){
    return {scope,api,checksumKey,now,resolveUserId,enabled:true,supabase:owned(pool,scope,principal,id)};
  }
  async function popupRequest(req,res,path){
    const body=req.body;
    check(body?.purpose===purpose&&uuid(body.requestId),400);
    const prepare=path==='/prepare';
    if(prepare)check(present(),503);
    check(req.headers.origin===popup.shellOrigin,403);
    const proof=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];
    const identity=await verify({accessToken:proof});
    check(identity.success===true,401);
    // SDK identity must match the originating exclusive session, never the most recent arbitrary login.
    async function current(){
      const {rows}=await pool.query(`SELECT * FROM public.financial_popup($1,$2,$3,$4)`,
        [identity.zaloId,body.requestId,scope.tenant,scope.channel]);
      check(rows.length===1,401);return rows[0];
    }
    const row=await current();
    const event=await require('../../services/auth/trustedEvent.cjs').attest(provider,proof,'popup',identity.zaloId,body.requestId,req);
    const digest=event.proofDigest;
    check((await pool.query('select public.consume_popup($1,$2,$3) ok',[digest,body.requestId,prepare])).rows[0]?.ok===true,401);
    const customer={id:row.customer_id,phone:row.user_id,zalo_id:identity.zaloId};
    const session={platform:'zalo',sessionId:row.session_id,customerId:customer.id,generation:Number(row.generation)};
    const cfg={...popup,...config({customer,session},body.requestId),purpose,
      walletApproved:enabled('walletApproved'),intakeEnabled:enabled('presentation')};
    const presentation=makeZaloPopupPresentation(cfg);
    const service=makeZaloPopupTransport({...cfg,readPresentation:presentation.read,
      verifyShellSession:async input=>{
        check(input.proof===proof);
        return {customer,sessionId:session.sessionId,appId:popup.appId,platform:'zalo',expiresAt:Number(row.expires)};
      },
      guardSession:async()=>{
        const v=await current();
        return v.session_id===row.session_id&&v.generation===row.generation&&(!prepare||present());
      }});
    const reply=await service.handle({path,body,method:req.method,origin:req.headers.origin,
      contentType:req.headers['content-type'],authorization:req.headers.authorization});
    return res.status(reply.status).json(reply.data);
  }
  return Object.freeze({
    async create(req,res){
      check(intake(),503);
      const b=req.body;
      check(exact(b,['amount','request_id'])&&uuid(b.request_id)&&Number.isSafeInteger(b.amount)&&b.amount>0,400);
      const p=await auth(req);
      const cfg=config(p,b.request_id);
      // Re-check at the last reversible step. An in-flight POST must still save its result.
      cfg.api={query:code=>api.query(code),create:body=>{
        check(intake()&&body.expiredAt>now(),503);
        return api.create(body);
      }};
      const svc=makePayosWalletSession({...cfg,resolveWalletUserId:resolveUserId,normalizeTopupAmount});
      const out=await svc.create({customer:p.customer,amount:b.amount,requestId:b.request_id});
      // No QR, bearer, provider envelope or checkout URL to the iframe.
      return res.json({success:true,data:{requestId:b.request_id,purpose,amount:out.amount}});
    },
    async status(req,res){
      check(exact(req.query,['request_id'])&&uuid(req.query.request_id),400);
      const p=await auth(req),requestId=req.query.request_id;
      const result=await makePayosStatusService({...config(p,requestId),purpose}).read({customer:p.customer,requestId});
      if(!result)return res.status(404).json({success:false});
      if(result.state==='AWAITING_PAYMENT'&&!present()){
        result.state='PAYMENT_PAUSED';result.paymentUrl=null;
      }
      return res.json({success:true,data:{...result,paymentUrl:null}});
    },
    prepare:(req,res)=>popupRequest(req,res,'/prepare'),
    observe:(req,res)=>popupRequest(req,res,'/observe'),
    webhook(req,res){check(enabled('settlement'),503);return runtime.webhook(req,res);},
    tick(){check(enabled('settlement'),503);return runtime.tick();},
    stop:runtime.stop
  });
}
module.exports={compose,owned};
