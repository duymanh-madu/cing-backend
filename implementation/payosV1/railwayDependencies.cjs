'use strict';
const target='https://graph.zalo.me/v2.0/me?fields=id';
function createIdentityTransport({origin,key,send=globalThis.fetch}={}){
 if(typeof origin!=='string'||!/^https:\/\/[a-z0-9.-]+$/.test(origin)||
    new URL(origin).origin!==origin||!new URL(origin).hostname.includes('.')||
    /(^|\.)zalo\.me$/.test(new URL(origin).hostname)||
    typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||typeof send!=='function')throw Error('IDENTITY_CONFIG');
 const endpoint=origin+'/internal/payos/v1/zalo-identity';
 return async function fetchImpl(url,options){
  const token=options?.headers?.access_token, proof=options?.headers?.appsecret_proof;
  if(url!==target||options?.method!=='GET'||typeof token!=='string'||!/^[!-~]{16,4096}$/.test(token)||
     token.includes(',')||typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof))throw Error('IDENTITY_INPUT');
  const response=await send(endpoint,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',
    signal:options.signal||AbortSignal.timeout(8000),
    headers:{authorization:'Bearer '+key,'content-type':'application/json',accept:'application/json'},
    body:JSON.stringify({token,proof})});
  if(response.redirected||response.status!==200||
     !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw Error('IDENTITY_UNAVAILABLE');
  const data=await response.json();
  if(data?.error!==0||typeof data.id!=='string'||!/^[1-9][0-9]{0,31}$/.test(data.id))throw Error('IDENTITY_REJECTED');
  return {ok:true,status:200,json:async()=>({error:0,id:data.id})};
 };
}

function railwayDependencies({env=process.env,scope,authenticateAdmin,onError,health,alert,shellOrigin,identityOrigin}={}){
 const required=['PAYOS_API_KEY','PAYOS_CLIENT_ID','PAYOS_CHECKSUM_KEY','ZALO_APP_SECRET','ZALO_APP_ID','MADU_PAYOS_IDENTITY_KEY'];
 if(!required.every(k=>typeof env[k]==='string'&&env[k].trim()===env[k]&&env[k].length)||
    !/^[1-9][0-9]{0,31}$/.test(env.ZALO_APP_ID)||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||
    identityOrigin!=='https://game.madu.com.vn'||typeof shellOrigin!=='string'||!/^https:\/\/[a-z0-9.-]+$/.test(shellOrigin)||
    new URL(shellOrigin).origin!==shellOrigin||![authenticateAdmin,onError,health,alert].every(f=>typeof f==='function'))
   throw Error('RAILWAY_FINANCIAL_CONFIG');
 const approvedBankBin=env.PAYOS_APPROVED_BANK_BIN;
 if(typeof approvedBankBin!=='string'||approvedBankBin.length!==6||!/^[0-9]{6}$/.test(approvedBankBin))
   throw Error('BANK_BIN_HOLD');
 const appId=env.ZALO_APP_ID;
 const fetchImpl=createIdentityTransport({origin:identityOrigin,key:env.MADU_PAYOS_IDENTITY_KEY});
 return Object.freeze({scope,authenticateAdmin,onError,health,alert,
   fetchImpl:globalThis.fetch,
   credentials:Object.freeze({clientId:env.PAYOS_CLIENT_ID,apiKey:env.PAYOS_API_KEY,checksumKey:env.PAYOS_CHECKSUM_KEY}),
   provider:Object.freeze({appId,secret:env.ZALO_APP_SECRET,fetchImpl}),
   popup:Object.freeze({appId,shellOrigin,approvedBankBin,method:'BANK'})});
}
module.exports={createIdentityTransport,railwayDependencies};
