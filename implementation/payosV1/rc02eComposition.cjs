'use strict';
// Review-only composition. No server startup, environment secrets or network.
// The release authority, real provider attester and DB login provisioning are
// explicitly separate prerequisites; this factory never enables intake.
const {createRoleClients}=require('./roleClients.cjs');
const {createAuthority}=require('../../services/auth/financial.cjs');
const {createFinancialIssuer}=require('../../services/auth/financialIssuer.cjs');
const {orderAuthority}=require('./orderAuthority.js');
function prepareFinancialDependencies({pools,logins,database,scope,credentials,provider,popup,
 authenticateAdmin,fetchImpl,onError,health,alert}={}){
 if(typeof provider?.fetchImpl!=='function'||
    typeof provider.secret!=='string'||!provider.secret||!provider.appId||provider.appId!==popup?.appId||
    !['clientId','apiKey','checksumKey'].every(k=>typeof credentials?.[k]==='string'&&credentials[k])||
    ![authenticateAdmin,fetchImpl,onError,health,alert].every(f=>typeof f==='function'))
   throw Error('RC02E_MISSING_APPROVED_DEPENDENCIES');
 const s=Object.freeze({tenant:scope?.tenant,channel:scope?.channel});
 const clients=createRoleClients({pools,logins,database,scope:s});
 const issuer=createFinancialIssuer({
   issuerPool:clients.issuerPool,
   appId:provider.appId,
   secret:provider.secret,
   fetchImpl:provider.fetchImpl
 });
 const walletDependencies=Object.freeze({
   pool:clients.pool,issuerPool:clients.issuerPool,reviewPool:clients.reviewPool,
   recoveryClient:clients.recoveryClient,scope:s,credentials:Object.freeze({...credentials}),
   provider:issuer,
   popup:Object.freeze({...popup}),
   authenticateAdmin,fetchImpl,onError,health,alert,
   proofRoute:Object.freeze({enabled:false}),
   flags:Object.freeze({intake:false,presentation:false,settlement:false,walletApproved:false})
 });
 return Object.freeze({
   financialStartup:Object.freeze({enabled:false,dependencies:walletDependencies}),
   financialAuthority:createAuthority({pool:clients.issuerPool,requestPool:clients.pool,provider:issuer}),
   authorizeOrder:orderAuthority(clients.orderPool,s)
 });
}
module.exports={prepareFinancialDependencies};
