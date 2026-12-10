'use strict';
// Review adapter only. Never releases, commits or retries an old token.
function createReceiptGuard({rpc,observe}) {
 if(typeof rpc!=='function'||typeof observe!=='function')throw Error('RECEIPT_GUARD_CONFIG');
 const fail=()=>Object.assign(Error('Receipt review required'),{code:'KDS_PAID_RECEIPT_REVIEW_REQUIRED'});
 return async (op,body,signal)=>{
  if(op!=='claim')return rpc(op,body,signal);
  if(signal?.aborted)throw fail();
  const r=await observe(signal);
  if(signal?.aborted||r?.outcome!=='ready'||!Number.isSafeInteger(r.observed)||r.observed<0||r.observed>4||!Number.isSafeInteger(r.committed)||!Number.isSafeInteger(r.fenced)||r.committed<0||r.fenced<0||r.committed+r.fenced!==r.observed||r.observed===4)throw fail();
  return rpc(op,body,signal);
 };
}
module.exports={createReceiptGuard};
