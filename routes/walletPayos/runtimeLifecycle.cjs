'use strict';
// Composition boundary, not an automatic server bootstrap. Caller must establish
// deployment/schema/identity readiness and drain HTTP before close().
const {createWalletRecoveryWorker}=require('./recoveryWorker.cjs');
function createWalletPayosLifecycle({app, installWallet, onError=()=>{}}={}) {
  if (!app?.locals || typeof onError!=='function') throw Error('WALLET_LIFECYCLE_CONFIG');
  const install=installWallet || ((...args)=>require('./install').install(...args));
  let current=null, closing=null;
  function start({enabled=false, dependencies, intervalMs=15000}={}) {
    if(enabled!==true)return false;
    if(!installWallet && dependencies?.policy!=='isolated-synthetic')throw Error('FINANCIAL_DISABLED');
    if(current||closing||app.locals.walletPayos)throw Error('WALLET_LIFECYCLE_ALREADY_STARTED');
    const source=dependencies?.flags;
    if(!source||!['intake','presentation','settlement','walletApproved'].every(k=>typeof source[k]==='boolean')||
      source.settlement!==true|| (source.intake&&(!source.presentation||!source.walletApproved))||
      (source.presentation&&!source.walletApproved)||!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>3600000)
      throw Error('WALLET_LIFECYCLE_POLICY');
    // Initial release may be recovery-only. Do not allow callers to mutate flags by reference.
    const flags={intake:source.intake,presentation:source.presentation,settlement:true,walletApproved:source.walletApproved};
    const service=install(app,{...dependencies,flags,health:snapshot,alert:onError});
    if(app.locals.walletPayos!==service)throw Error('WALLET_LIFECYCLE_INSTALL_CONTRACT');
    const worker=createWalletRecoveryWorker({service,settlementEnabled:()=>flags.settlement,intervalMs,onError});
    current={worker,service,flags};
    if(!worker.start())throw Error('WALLET_LIFECYCLE_START');
    return true;
  }
  function pauseIntake(){if(!current)return false;current.flags.intake=false;current.flags.presentation=false;return true;}
  function close(){
    if(closing)return closing;
    if(!current)return Promise.resolve(false);
    const entry=current;pauseIntake();
    delete app.locals.financialRoutes;
    delete app.locals.financialLifecycleEvent;
    // The server must stop accepting and drain requests before invoking this.
    // A failed stop must remain observable, not pretend the runtime is closed.
    closing=Promise.resolve().then(()=>entry.worker.stop()).then(()=>{
      entry.flags.settlement=false;
      if(app.locals.walletPayos===entry.service)delete app.locals.walletPayos;
      current=null;return true;
    }).finally(()=>{closing=null;});
    return closing;
  }
  function snapshot(){return current?{...current.worker.snapshot(),intake:current.flags.intake,presentation:current.flags.presentation,settlement:current.flags.settlement,closing:!!closing}:{running:false,closing:false};}
  return Object.freeze({start,pauseIntake,close,snapshot});
}
module.exports={createWalletPayosLifecycle};
