"use strict";
const {branchIdentity}=require('./cingKdsBranchAccessPolicyV1');
const keys=['schema_version','branch','sampled_at','last_success_at','success_age_ms','source_state','lease_state','source_error_present','read_gate_enabled','transition_gate_enabled','journal_state','journal_pending','journal_claimed','open_unconfirmed','count_cap','payment_source_state','runtime_variant','parity_state'];
const stamp=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT/.test(x)&&Number.isFinite(Date.parse(x));
const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=10001;
function normalize(d,b){
 if(!d||typeof d!=='object'||Array.isArray(d)||d.schema_version!==1||d.branch?.pos_parent!==b.pos_parent||d.branch?.pos_id!==b.pos_id||!stamp(d.sampled_at)||!(d.last_success_at===null||stamp(d.last_success_at))||!(d.success_age_ms===null||Number.isSafeInteger(d.success_age_ms))||(d.last_success_at===null)!==(d.success_age_ms===null)||!['inconsistent','recovery_hold','disabled','stale','error','fresh'].includes(d.source_state)||!['idle','active','expired','inconsistent'].includes(d.lease_state)||!['available','unavailable'].includes(d.journal_state)||!count(d.open_unconfirmed)||d.count_cap!==10001||d.payment_source_state!=='unknown'||d.runtime_variant!=='unknown'||d.parity_state!=='unverified'||!['source_error_present','read_gate_enabled','transition_gate_enabled'].every(k=>typeof d[k]==='boolean'))throw Error('INVALID');
 if(d.journal_state==='available'?(!count(d.journal_pending)||!count(d.journal_claimed)):(d.journal_pending!==null||d.journal_claimed!==null))throw Error('INVALID');
 if(d.source_state==='fresh'&&(d.success_age_ms===null||d.success_age_ms<0||d.success_age_ms>90000||d.source_error_present||d.lease_state==='inconsistent'))throw Error('INVALID');
 return {...Object.fromEntries(keys.map(k=>[k,d[k]])),branch:{pos_parent:b.pos_parent,pos_id:b.pos_id}};
}
function createKdsAdminHealthReviewV1({rpc,verifyToken}){
 if(typeof rpc!=='function'||typeof verifyToken!=='function')throw Error('DEPENDENCY');
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const fail=(status,error)=>res.status(status).json({success:false,error});
  const m=/^Bearer\s+(\S+)$/i.exec(req.headers?.authorization||'');let claims;
  if(!m)return fail(401,'KDS_ADMIN_HEALTH_UNAUTHORIZED');
  try{claims=await verifyToken(m[1]);}catch{return fail(401,'KDS_ADMIN_HEALTH_UNAUTHORIZED');}
  if(!claims||!['string','number'].includes(typeof claims.id)||!String(claims.id).trim())return fail(401,'KDS_ADMIN_HEALTH_UNAUTHORIZED');
  let b;try{b=branchIdentity(req.query);}catch{return fail(400,'KDS_ADMIN_HEALTH_INVALID_BRANCH');}
  if(b.pos_parent!=='BRAND-DQIR'||b.pos_id!=='109664')return fail(403,'KDS_ADMIN_HEALTH_FORBIDDEN');
  try{
   const r=await rpc('cing_kds_admin_health_i8l_review_v1',{p_actor_id:String(claims.id),p_branch:b});
   if(r?.error?.message==='KDS_ADMIN_HEALTH_FORBIDDEN')return fail(403,'KDS_ADMIN_HEALTH_FORBIDDEN');
   if(r?.error)throw Error('RPC');
   return res.status(200).json({success:true,data:normalize(r?.data,b)});
  }catch{return fail(503,'KDS_ADMIN_HEALTH_UNAVAILABLE');}
 };
}
module.exports={createKdsAdminHealthReviewV1,normalize};
