"use strict";
const {createHash}=require("node:crypto");
// Temporary incident-specific operator authorization. No default approval.
// Not a general Foodbook ID contract or automatic cancellation authority.
function parseC04CancelApprovalV1(value){
 if(value===undefined||value===null||value==="")return null;
 let a;try{a=typeof value==="string"?JSON.parse(value):value;}catch{a=null;}
 const keys=["pos_parent","pos_id","tran_id","foodbook_order_id","event_sha256","decision"];
 const valid=a&&typeof a==="object"&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k))
  &&typeof a.pos_parent==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(a.pos_parent)
  &&typeof a.pos_id==="string"&&/^[1-9][0-9]{0,19}$/.test(a.pos_id)
  &&typeof a.tran_id==="string"&&/^[A-Za-z0-9_-]{1,200}$/.test(a.tran_id)
  &&typeof a.foodbook_order_id==="string"&&/^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{5}$/.test(a.foodbook_order_id)
  &&a.tran_id.endsWith(a.foodbook_order_id)
  &&typeof a.event_sha256==="string"&&/^[a-f0-9]{64}$/.test(a.event_sha256)
  &&a.decision==="OPERATOR_CONFIRMED_CANCELLED_UNPAID_UNPREPARED";
 if(!valid)throw Object.assign(new Error("KDS_PAID_CANCEL_APPROVAL_INVALID"),{code:"KDS_PAID_CANCEL_APPROVAL_INVALID"});
 return Object.freeze({...a});
}
function matchesC04CancelApprovalV1({approval,raw,branch,id,c03Complete}){
 return !!approval&&c03Complete===true&&raw?.log_type==="CANCEL_ORDER_ONLINE"
  &&branch?.pos_parent===approval.pos_parent&&String(branch?.pos_id)===approval.pos_id
  &&id===approval.tran_id&&raw.tran_id===id&&raw.change_data?.tran_id===id
  &&raw.change_data?.foodbook_order_id===approval.foodbook_order_id
  &&createHash("sha256").update(JSON.stringify(raw)).digest("hex")===approval.event_sha256;
}
module.exports={parseC04CancelApprovalV1,matchesC04CancelApprovalV1};
