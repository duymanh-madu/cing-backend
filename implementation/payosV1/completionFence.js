'use strict';
// Staged completion fence. Never allow generic legacy completion of payOS.
const rail=x=>typeof x==='string'?x.trim().toLowerCase():'';
function isPayos(payment){return rail(payment?.payment_provider)==='payos'||rail(payment?.payment_method)==='payos';}
function fail(code){throw Object.assign(new Error(code),{code});}
function integer(x){if(typeof x==='number'&&!Number.isSafeInteger(x))return null; if(typeof x!=='number'&&typeof x!=='string')return null;const s=String(x);return /^[1-9][0-9]*$/.test(s)&&s.length<=19?s:null;}
async function fencePayosCompletion({supabase,payment}){
 if(!isPayos(payment))return;
 if(payment.payment_provider!=='payos'||payment.payment_method!=='payos'||payment.payment_purpose!=='order'||payment.currency!=='VND')fail('PAYOS_COMPLETION_IDENTITY');
 const id=integer(payment.id),amount=integer(payment.amount);
 if(!id||!amount||payment.payment_status!=='paid'||payment.settlement_verification_method!=='payos_signed_query_v1'||!payment.settlement_verified_at||!payment.provider_transaction_id||payment.settlement_reference!==payment.provider_transaction_id||typeof payment.transaction_code!=='string')fail('PAYOS_COMPLETION_PROOF_REQUIRED');
 let r;try{r=await supabase.rpc('cing_payos_read_order_acceptance_v1',{p_payment_id:id});}catch{fail('PAYOS_COMPLETION_PROOF_UNAVAILABLE');}
 const d=r?.data;
 if(r?.error||!d||d.state!=='ACCEPTED_PROOF_PRESENT'||d.paymentId!==id||d.amount!==amount||d.transactionCode!==payment.transaction_code||d.paymentLinkId!==payment.provider_transaction_id)fail('PAYOS_COMPLETION_PROOF_UNAVAILABLE');
 // Hard gate: no environment flag or caller can enable completion in this version.
 fail('PAYOS_COMPLETION_IPOS_NOT_READY');
}
module.exports={fencePayosCompletion};
