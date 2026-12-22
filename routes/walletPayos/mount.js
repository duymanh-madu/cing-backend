'use strict';
const router=require('express').Router();
function dispatch(action){
  return async(req,res)=>{
    res.set('Cache-Control','no-store');
    const service=req.app?.locals?.walletPayos;
    if(!service)return res.status(503).json({success:false,code:'WALLET_DISABLED'});
    try{return await service[action](req,res);}
    catch(e){
      const status=[400,401,403,409].includes(e.statusCode)?e.statusCode:503;
      return res.status(status).json({success:false,code:'WALLET_UNAVAILABLE'});
    }
  };
}
router.post('/wallet/topup/payos/session',dispatch('create'));
router.get('/wallet/topup/payos/status',dispatch('status'));
router.post('/payos/zalo-popup/v1/prepare',dispatch('prepare'));
router.post('/payos/zalo-popup/v1/observe',dispatch('observe'));
router.post('/payment/payos/webhook',dispatch('webhook'));
module.exports=router;
