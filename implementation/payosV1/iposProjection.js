'use strict';
// Candidate only: this code is not an authorization to submit an iPOS order.
const CING_TENDER = Object.freeze({code:'PAYOS_OD_ONLINE',verified:false});
const isPayosOrder = order => [order?.payment_method,order?.payment_provider].some(x => typeof x==='string' && x.trim().toLowerCase()==='payos');
function fail(code){throw Object.assign(new Error(code),{code});}
function integer(value){
  if(typeof value==='number' && !Number.isSafeInteger(value))return null;
  if(typeof value!=='string' && typeof value!=='number')return null;
  const s=String(value);return /^[1-9][0-9]{0,18}$/.test(s)?s:null;
}
function previewPayosProjection(order, proof){
  if(order?.payment_method!=='payos'||(order.payment_provider!==undefined&&order.payment_provider!=='payos')||order.payment_status!=='paid')fail('PAYOS_IPOS_ORDER_IDENTITY');
  const id=integer(order.payment_transaction_id),amount=integer(order.total_amount);
  if(!id||!amount||!Number.isSafeInteger(Number(amount)))fail('PAYOS_IPOS_ORDER_AMOUNT_OR_ID');
  if(proof?.state!=='ACCEPTED_PROOF_PRESENT'||proof.paymentId!==id||proof.amount!==amount||typeof proof.transactionCode!=='string'||!proof.transactionCode||typeof proof.paymentLinkId!=='string'||!proof.paymentLinkId)fail('PAYOS_IPOS_PROOF_MISMATCH');
  // Proposed format based on the existing custom tender; confirm Payment_Info with iPOS.
  return {Payment_Method:CING_TENDER.code,Payment_Info:CING_TENDER.code,Amount:Number(amount),Trans_Verified:1};
}
function assertPayosIposDispatchAllowed(order){
  if(isPayosOrder(order))fail('PAYOS_IPOS_TENDER_UNVERIFIED');
}
module.exports={CING_TENDER,isPayosOrder,previewPayosProjection,assertPayosIposDispatchAllowed};
