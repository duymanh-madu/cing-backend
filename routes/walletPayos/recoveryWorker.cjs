'use strict';
// Explicit lifecycle; no automatic startup and no provider/database configuration.
function createWalletRecoveryWorker({service, settlementEnabled, intervalMs=15000, onError=()=>{}}={}) {
  if (!service || typeof service.tick !== 'function' || typeof service.stop !== 'function' ||
      typeof settlementEnabled !== 'function' || typeof onError !== 'function' ||
      !Number.isSafeInteger(intervalMs) || intervalMs<1000 || intervalMs>3600000) throw Error('WALLET_WORKER_CONFIG');
  let running=false, timer=null, active=null, stopping=null, generation=0;
  let lastState='NOT_STARTED', lastCommittedAt=null, lastTickAt=null, failures=0, reviewCount=0;
  const report=code=>{try{onError(code);}catch{}};
  const enabled=()=>settlementEnabled()===true;
  function schedule(g, delay) {
    if (!running || g!==generation) return;
    timer=setTimeout(()=>{
      timer=null;
      if (!running || g!==generation) return;
      active=Promise.resolve().then(async()=>{
        if (!enabled()) {lastState='SETTLEMENT_DISABLED';return;}
        lastTickAt=new Date().toISOString();
        const result=await service.tick();
        if (!result || !['SWEEP_COMMITTED','CURSOR_CONFLICT','LEASE_BUSY','BUSY'].includes(result.state)) throw Error('WALLET_WORKER_RESULT');
        lastState=result.state;
        if(result.state==='SWEEP_COMMITTED') {
          if(!Array.isArray(result.results)) throw Error('WALLET_WORKER_PAGE');
          lastCommittedAt=new Date().toISOString();
          reviewCount=result.results.filter(x=>['REVIEW_REQUIRED','RETRY_OR_REVIEW_REQUIRED'].includes(x?.state)).length;
          if(reviewCount) report('WALLET_RECOVERY_REVIEW_REQUIRED');
        }
      }).catch(()=>{lastState='ERROR';failures++;report('WALLET_RECOVERY_TICK_FAILED');})
        .finally(()=>{active=null;schedule(g,intervalMs);});
    },delay);
    timer.unref?.();
  }
  function start(){
    if(running||stopping||!enabled()) return false;
    running=true;lastState='STARTING';schedule(++generation,0);return true;
  }
  function stop(){
    if(stopping)return stopping;
    running=false;generation++;
    if(timer!==null)clearTimeout(timer);timer=null;
    const current=active;
    stopping=Promise.resolve().then(async()=>{if(current)await current;await service.stop();})
      .finally(()=>{stopping=null;});
    return stopping;
  }
  function snapshot(){return {running,stopping:stopping!==null,inFlight:active!==null,lastState,lastCommittedAt,lastTickAt,failures,reviewCount};}
  return Object.freeze({start,stop,snapshot});
}
module.exports={createWalletRecoveryWorker};
