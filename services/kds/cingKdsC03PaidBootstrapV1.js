"use strict";
function createC03PaidProductionWorkerV1() {
  // Only called after explicit operator activation. No shared Foodhub variables.
  const {parseC04CancelApprovalV1}=require("./cingKdsC04CancelApprovalV1");
  const cancelApproval=parseC04CancelApprovalV1(process.env.KDS_C04_CANCEL_APPROVAL_V1);
  const axios=require("axios");
  const {createClient}=require("@supabase/supabase-js");
  const {createKdsFabiIpv4TransportV1}=require("./cingKdsFabiIpv4TransportV1");
  const variant=process.env.KDS_C04_COLLECTOR_VARIANT;
  if(variant!==undefined && variant!=="h14" && variant!=="d2")
    throw new Error("KDS_PAID_COLLECTOR_VARIANT_INVALID");
  const {createC03PaidSourceV1}=variant==="d2"
    ?require("./cingKdsC03PaidSourceD2ReviewV1")
    :require("./cingKdsC03PaidSourceV1");
  const recovery=process.env.KDS_C04_RECEIPT_RECOVERY_VARIANT;
  if(recovery!==undefined && recovery!=="off" && recovery!=="i8h-review")
    throw new Error("KDS_PAID_RECEIPT_VARIANT_INVALID");
  if(recovery==="i8h-review" && variant!=="d2")
    throw new Error("KDS_PAID_RECEIPT_VARIANT_REQUIRES_D2");
  const {createC03PaidWorkerV1}=require("./cingKdsC03PaidWorkerV1");
  for(const name of ["SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","KDS_FABI_AUTHORIZATION","KDS_FABI_ACCESS_TOKEN"])
    if(!(process.env[name]||"").trim())throw new Error("KDS_PAID_CONFIGURATION_MISSING");
  const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
    {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const collect=createC03PaidSourceV1({requestFn:createKdsFabiIpv4TransportV1({request:input=>axios.request(input)}),
    authProvider:async()=>process.env.KDS_FABI_AUTHORIZATION,appAccessTokenProvider:async()=>process.env.KDS_FABI_ACCESS_TOKEN,cancelApproval});
  const rpc=async(operation,payload,signal)=>{
    const {data,error}=await client.rpc("cing_kds_paid_ingest_p11_v1",{p_operation:operation,p_payload:payload}).abortSignal(signal);
    if(error){const safe=/^KDS_PAID_[A-Z0-9_]+$/.test(error.message||"")?error.message:"KDS_PAID_DATABASE_FAILED";const e=new Error(safe);e.code=safe;throw e;}
    if(!data||typeof data!=="object")throw new Error("KDS_PAID_DATABASE_RECEIPT_INVALID");
    return data;
  };
  // Review-only: requires the separately installed I4/I8H review SQL chain.
  // OFF is exactly the existing H14/D2 RPC path.
  const guardedRpc=recovery==="i8h-review"?require("./receipt-guard.cjs").createReceiptGuard({rpc,observe:async signal=>{
    try {
      const {data,error}=await client.rpc("cing_kds_receipt_observe_i8h_review_v1",{}).abortSignal(signal);
      if(error)throw new Error("observe failed");
      return data;
    } catch (_) {throw Object.assign(new Error("Receipt observer failed"),{code:"KDS_PAID_RECEIPT_OBSERVER_FAILED"});}
  }}):rpc;
  return createC03PaidWorkerV1({rpc:guardedRpc,collect,report:result=>{
    if(result.status==="completed" && result.outcome==="committed" && (result.inserted_orders>0 || result.changed_orders>0))
      require("./cingKdsChangeEventsV1").notifyKdsChangedV1();
    console.log(JSON.stringify({component:"kds_c03_paid",...result}));
  }});
}
module.exports={createC03PaidProductionWorkerV1};
