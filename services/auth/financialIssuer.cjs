'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {createZaloIdentityVerifier}=require('../../implementation/accepted/zaloAuthService');
const digest=x=>createHash('sha256').update(x).digest('hex');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const token=x=>typeof x==='string'&&/^[\x21-\x7e]{16,4096}$/.test(x)&&!x.includes(',');
const deny=()=>{throw Object.assign(Error('DENIED'),{statusCode:401})};
function createFinancialIssuer({issuerPool,appId,secret,fetchImpl}={}){
 if(!issuerPool?.query||typeof appId!=='string'||!appId||typeof secret!=='string'||!secret.trim()||typeof fetchImpl!=='function')throw Error('ISSUER_CONFIG');
 const verify=createZaloIdentityVerifier({secret,fetchImpl});
 async function issue({accessToken,bindingId,credential,purpose,requestId=null}={}){
  const c=typeof credential==='string'&&credential.match(/^dr1\.([a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/);
  if(!c||!token(accessToken)||typeof bindingId!=='string'||!/^[a-f0-9]{64}$/.test(bindingId)||
    !['issue','popup'].includes(purpose)||(purpose==='popup'?!uuid(requestId):requestId!==null))deny();
  const v=await verify({accessToken});
  if(v.success!==true||!/^[1-9][0-9]{0,31}$/.test(v.zaloId))deny();
  const proof='fp1_'+randomBytes(32).toString('hex');
  const result=await issuerPool.query('SELECT public.financial_issue_proof_v1($1,$2,$3,$4,$5,$6,$7,$8) AS ok',
    [c[1],digest(c[2]),bindingId,v.zaloId,digest(accessToken),digest(proof),purpose,requestId]);
  if(result.rows.length!==1||result.rows[0].ok!==true)deny();
  return {proof};
 }
 async function attest(accessToken,req){
  const proof=req?.headers?.['x-financial-event'];
  if(!token(accessToken)||typeof proof!=='string'||!/^fp1_[a-f0-9]{64}$/.test(proof)||proof===accessToken)deny();
  const result=await issuerPool.query('SELECT public.financial_read_proof_v1($1,$2) AS claims',[digest(proof),digest(accessToken)]);
  const claims=result.rows.length===1&&result.rows[0].claims;
  if(!claims||claims.bound!==true||claims.accessTokenDigest!==digest(accessToken)||claims.proofDigest!==digest(proof)||!['issue','popup'].includes(claims.purpose))deny();
  return Object.freeze({...claims,appId});
 }
 // Deliberately not installed by this build. No secret/client credential logging.
 function mountIssue(router,{enabled,origin}={}){
  if(enabled!==true)return;
  if(typeof origin!=='string'||!/^https:\/\/[^/]+$/.test(origin))throw Error('ISSUER_ORIGIN');
  router.post('/financial/proof',async(req,res)=>{
   res.set('Cache-Control','no-store');
   try{
    const h=req.headers.authorization;
    const b=req.body;
    if(req.headers.origin!==origin||typeof h!=='string'||!h.startsWith('Bearer ')||
      !req.is('application/json')||!b||Array.isArray(b)||Object.keys(b).sort().join(',')!=='bindingId,credential,purpose,requestId')deny();
    return res.json(await issue({accessToken:h.slice(7),bindingId:b.bindingId,credential:b.credential,purpose:b.purpose,requestId:b.requestId}));
   }catch(e){return res.status(e.statusCode===401?401:503).json({success:false});}
  });
 }
 return Object.freeze({appId,secret,fetchImpl,issue,attest,mountIssue});
}
module.exports={createFinancialIssuer};
