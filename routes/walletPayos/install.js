'use strict';
// Explicit composition by the reviewed bootstrap only. No environment switch or automatic startup.
const {compose}=require('./wallet');
const {transport}=require('../../implementation/payosV1/transport');
function install(app,{reviewPool,authenticateAdmin,health,alert,issuerPool,pool,recoveryClient,normalizeTopupAmount:normalize,scope,flags,credentials,provider,popup,onError,fetchImpl,proofRoute}){
  if(app.locals.walletPayos)throw Error('WALLET_ALREADY_INSTALLED');
  if(!reviewPool?.query || ![authenticateAdmin,health,alert].every(f=>typeof f==="function") || !popup?.appId || provider?.appId!==popup.appId || typeof provider.attest!=='function' || !issuerPool?.query || !pool?.query || !recoveryClient?.rpc ||
     new Set([issuerPool,pool,recoveryClient,reviewPool]).size!==4 || typeof fetchImpl!=='function' ||
     typeof provider?.fetchImpl!=='function')throw Error('FINANCIAL_DEPENDENCIES');
  const authority=require('../../services/auth/financial.cjs').createAuthority({pool:issuerPool,requestPool:pool,provider});
  const normalizeTopupAmount=normalize || require('../../services/wallet/cingWalletTopupSessionService').normalizeTopupAmount;
  const api=transport({clientId:credentials.clientId,apiKey:credentials.apiKey,fetchImpl});
  const service=compose({authority,pool,scope,flags,api,checksumKey:credentials.checksumKey,
    provider,popup,normalizeTopupAmount,recoveryClient,onError});
  const authRouter=require('express').Router();
  if(proofRoute?.enabled===true){
    if(typeof provider.mountIssue!=='function')
      throw Error('FINANCIAL_ISSUER_REQUIRED');
    provider.mountIssue(authRouter,{
      enabled:true,
      origin:proofRoute.origin
    });
  }
  require('../../services/auth/financial.cjs').mount(authRouter,{enabled:true,authority});
  authRouter.get('/financial/admin',require('./review.cjs')({reviewPool,authenticateAdmin,scope,health,alert}));
  app.locals.financialLifecycleEvent=async(req,op,customer)=>{
    // An ordinary session alone has no authority. The verifier authenticates
    // a distinct event and checks installation possession on this request.
    const token=req.headers?.['x-financial-event'];
    if(!token)return;
    if(!customer || !['switch','end'].includes(op))throw Error('FINANCIAL_EVENT');
    try{await authority.run(op,token,req,customer)}
    catch{throw Error('FINANCIAL_EVENT_DENIED')}
  };
  app.locals.financialRoutes=authRouter;
  app.locals.walletPayos=service;
  return service;
}
module.exports={install};
