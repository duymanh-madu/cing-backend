'use strict';
// Only a backend financial principal may be supplied. All identity fields
// are compared with the current SQL session and scoped owner on every call.
function orderAuthority(pool,{tenant,channel}){
  return async({customer:c,session:s},id)=>{
    const fail=()=>{throw Error('PAYOS_ORDER_SCOPE');};
    if(!s.customerId||c.id!==s.customerId||s.platform!=='zalo'||!Number.isSafeInteger(s.generation))fail();
    const params=[tenant,channel,c.id,c.phone,c.zalo_id,s.sessionId,s.generation,id];
    const execute=async(op,args={})=>{
      const q='SELECT public.cing_payos_owned_order_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS data';
      const {rows}=await pool.query(q,[...params,op,JSON.stringify(args)]);
      if(rows.length!==1)fail();
      return rows[0];
    };
    return {
      current:async()=> (await execute('current')).data===true,
      rpc(name,p){
        if(p.p_tenant!==tenant||p.p_channel!==channel)fail();
        if(name==='cing_payos_session_v1'&&p.p_purpose==='order')
          return execute('session',{action:p.p_action,args:p.p_args});
        if(p.p_request!==id||p.p_user!==c.phone)fail();
        if(name==='cing_payos_customer_status_v1'&&p.p_purpose==='order')return execute('status');
        if(name==='cing_payos_order_preflight_v1')
          return execute('preflight',{amount:p.p_amount,snapshot:p.p_snapshot,fingerprint:p.p_fingerprint});
        fail();
      }
    };
  };
}
module.exports={orderAuthority};
