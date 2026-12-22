const {createHmac} = require('node:crypto');
const URL = 'https://graph.zalo.me/v2.0/me?fields=id';
const validId = v => typeof v === 'string' && /^\d{1,32}$/.test(v);
const validToken = v => typeof v === 'string' && v.length > 0 && v.length <= 8192 && /^[\x21-\x7e]+$/.test(v);
function createZaloIdentityVerifier({fetchImpl = globalThis.fetch, secret = process.env.ZALO_APP_SECRET} = {}) {
  return async function verifyZaloIdentity({accessToken} = {}) {
    if (!validToken(accessToken)) return {success:false, code:'INVALID_ZALO_PROOF'};
    if (typeof secret !== 'string' || !secret.trim() || typeof fetchImpl !== 'function') return {success:false,code:'ZALO_IDENTITY_UNAVAILABLE'};
    try {
      const response = await fetchImpl(URL, {method:'GET', redirect:'error', signal:AbortSignal.timeout(8000), headers:{access_token:accessToken,appsecret_proof:createHmac('sha256',secret).update(accessToken).digest('hex'),accept:'application/json'}});
      if (!response.ok) return {success:false,code:response.status === 401 || response.status === 403 ? 'INVALID_ZALO_PROOF':'ZALO_IDENTITY_UNAVAILABLE'};
      const data = await response.json();
      if (data?.error !== 0 || !validId(data.id)) return {success:false,code:'INVALID_ZALO_PROOF'};
      return {success:true,zaloId:data.id};
    } catch { return {success:false,code:'ZALO_IDENTITY_UNAVAILABLE'}; }
  };
}
async function verifyZaloIdentity(input) {return createZaloIdentityVerifier()(input);}
// Explicit staged boundary. Never call legacy login automatically.
function createVerifiedZaloInput({verify = verifyZaloIdentity} = {}) {
  return async function verifiedZaloInput(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return {success:false,code:'INVALID_ZALO_PROOF'};
    const tokens = ['mini_access_token','miniAccessToken'].filter(k=>Object.hasOwn(body,k)).map(k=>body[k]);
    if (!tokens.length || tokens.some(t=>!validToken(t)||t!==tokens[0])) return {success:false,code:'INVALID_ZALO_PROOF'};
    const ids = ['zalo_id','id','zaloId'].filter(k=>Object.hasOwn(body,k)).map(k=>body[k]);
    if (ids.some(i=>!validId(i)||i!==ids[0])) return {success:false,code:'INVALID_ZALO_PROOF'};
    let result;
    try { result = await verify({accessToken:tokens[0]}); } catch { return {success:false,code:'ZALO_IDENTITY_UNAVAILABLE'}; }
    if (result?.success !== true || !validId(result.zaloId)) return {success:false,code:result?.code === 'ZALO_IDENTITY_UNAVAILABLE'?'ZALO_IDENTITY_UNAVAILABLE':'INVALID_ZALO_PROOF'};
    if (ids.some(i=>i!==result.zaloId)) return {success:false,code:'INVALID_ZALO_PROOF'};
    return {success:true,zaloUser:{...body,zalo_id:result.zaloId,id:result.zaloId,zaloId:result.zaloId,mini_access_token:tokens[0],miniAccessToken:tokens[0]}};
  };
}
module.exports = {verifyZaloIdentity,createZaloIdentityVerifier,createVerifiedZaloInput};
