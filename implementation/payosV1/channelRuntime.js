'use strict';
const {makeLeasedRuntime}=require('./leasedRuntime');
const {makeSupabaseGateway}=require('./supabaseGateway');

// A single lease/cursor per channel. Intake flags have no settlement authority.
function channelRuntime({recoveryClient,scope,flags={},api,checksumKey,onError}){
  const db=makeSupabaseGateway(recoveryClient,scope);
  const allowed=p=>p==='order'?flags.orderSettlement===true:p==='wallet_topup'&&flags.settlement===true;
  const enabled=()=>allowed('order')||allowed('wallet_topup');
  async function lookup(args){
    const row=await db.call('recovery_lookup_v1',{p_tenant:args.p_tenant,p_channel:args.p_channel,p_code:args.p_code});
    return allowed(row?.purpose)?row:null;
  }
  const gateway={async call(name,args){
    if(name==='recovery_lookup_v1')return lookup(args);
    if(name==='recovery_accept_v1'&&!await lookup(args))throw Error('PAYOS_SETTLEMENT_PAUSED');
    return db.call(name,args);
  }};
  const runtime=makeLeasedRuntime({gateway,api,scope,checksumKey,enabled:true,onError});
  return Object.freeze({
    tick:()=>enabled()?runtime.tick():Promise.resolve({state:'DISABLED'}),
    webhook:(req,res)=>enabled()?runtime.webhook(req,res):res.status(503).json({success:false}),
    stop:runtime.stop
  });
}
module.exports={channelRuntime};
