'use strict';
module.exports=function review({reviewPool,authenticateAdmin,scope,health,alert}){
  return async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{
      const admin=await authenticateAdmin(req);
      if(!admin?.id || admin.role!=='financial_reviewer' ||
         admin.tenant!==scope.tenant || admin.channel!==scope.channel)
        return res.status(403).json({success:false});
      const {rows}=await reviewPool.query('select public.financial_review($1,$2,$3) report',
        [scope.tenant,scope.channel,admin.id]);
      const {cases:open,history}=rows[0].report;
      const recovery=health();
      if(open.length)alert('WALLET_OPEN_REVIEW');
      if(!recovery.running || recovery.lastState==='ERROR' || !recovery.lastCommittedAt ||
         Date.now()-Date.parse(recovery.lastCommittedAt)>300000)alert('WALLET_RECOVERY_CHECK');
      return res.json({cases:open.slice(0,100),more:open.length>100,history,recovery,actionsEnabled:false});
    }catch{
      return res.status(503).json({success:false});
    }
  };
};
