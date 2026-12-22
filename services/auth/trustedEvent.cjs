'use strict';
const {createHash}=require('node:crypto');
const digest=x=>createHash('sha256').update(x).digest('hex');
const deny=()=>{throw Object.assign(Error('DENIED'),{statusCode:401})};
const opaque=x=>typeof x==='string'&&/^[\x21-\x7e]{16,4096}$/.test(x)&&!x.includes(',');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
// The event proof is a separate short-lived authority artifact, not a cached
// Zalo SDK token. The configured provider MUST independently verify signatures,
// audience, device possession and globally ordered event claims at source.
async function attest(provider,token,purpose,subject,requestId,request){
  const proof=request?.headers?.['x-financial-event'];
  if(!opaque(token)||!opaque(proof)||!['issue','popup','switch','end'].includes(purpose)||
     !provider?.appId||typeof provider.attest!=='function')deny();
  const usesAccessToken=purpose==='issue'||purpose==='popup';
  if(usesAccessToken?proof===token:proof!==token)deny();
  const proofDigest=digest(proof);
  const accessTokenDigest=usesAccessToken?digest(token):null;
  const x=await provider.attest(token,request);
  const now=Date.now();
  if(!x || x.bound!==true || x.appId!==provider.appId ||
     x.proofDigest!==proofDigest || x.accessTokenDigest!==accessTokenDigest ||
     x.purpose!==purpose || !Number.isSafeInteger(x.issuedAt) || x.issuedAt>now ||
     now-x.issuedAt>120000 || !Number.isSafeInteger(x.expiresAt)||x.expiresAt<=now ||
     x.expiresAt<=x.issuedAt||x.expiresAt-x.issuedAt>120000 ||
     (subject!==undefined && (!/^[1-9][0-9]*$/.test(subject)||x.subject!==subject)) ||
     (requestId!==undefined && x.requestId!==requestId))deny();
  if(purpose!=='popup' && (!['ios','android','zalo'].includes(x.platform) ||
     !Number.isSafeInteger(x.seq)||x.seq<1||!uuid(x.customer)||!uuid(x.device)||
     (purpose==='end'&&(!Number.isSafeInteger(x.prior)||x.prior<1||x.prior>=x.seq))))deny();
  return Object.freeze({...x,proofDigest});
}
module.exports={attest};
