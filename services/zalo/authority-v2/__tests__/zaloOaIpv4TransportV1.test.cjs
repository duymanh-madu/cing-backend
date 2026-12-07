"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const {createProviderAdapter, OAUTH_URL, IDENTITY_URL} = require('../zaloOaProviderAdapterV2.cjs');
const {createOaAuthority} = require('../zaloOaAuthorityV2.cjs');
const tokenResponse = JSON.stringify({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:90000});
function fixture(fn = async () => ({status:200,data:tokenResponse})) {
  const calls=[];
  const provider=createProviderAdapter({appId:'fixture-app',secretKey:'fixture-secret',http:{request:async c=>{calls.push(c);return fn(c);}}});
  return {calls,provider};
}
for(const [method,input,grant] of [['refresh',{refreshToken:'fixture-old'},'refresh_token'],['exchangeCode',{code:'fixture-code',verifier:'fixture-verifier'},'authorization_code']]) {
  test(method+' uses IPv4 only, unchanged safety boundaries',async()=>{
    const {calls,provider}=fixture();const r=await provider[method](input);
    assert.equal(r.ok,true);assert.equal(calls.length,1);const c=calls[0];
    assert.equal(c.family,4);assert.equal(c.url,OAUTH_URL);assert.equal(c.method,'POST');
    assert.equal(c.timeout,12000);assert.equal(c.maxRedirects,0);assert.equal(c.maxContentLength,262144);assert.equal(c.maxBodyLength,16384);
    assert.equal(c.responseType,'text');assert.equal(new URLSearchParams(c.data).get('grant_type'),grant);
    assert.equal(c.headers.secret_key,'fixture-secret');assert.equal(c.httpsAgent,undefined);
  });
  test(method+' uncertain POST is never repeated',async()=>{
    const {calls,provider}=fixture(async()=>{throw Object.assign(new Error('fixture-private'),{code:'ETIMEDOUT'});});
    await assert.rejects(provider[method](input),{message:'OA_PROVIDER_TRANSPORT_UNCERTAIN'});assert.equal(calls.length,1);
  });
}
test('identity retains existing route and exact OA identity',async()=>{
 const {calls,provider}=fixture(async()=>({status:200,data:'{"error":0,"data":{"oa_id":"4341283871868668950"}}'}));
 assert.deepEqual(await provider.verifyIdentity({accessToken:'fixture-access'}),{ok:true,oaId:'4341283871868668950'});
 assert.equal(calls[0].url,IDENTITY_URL);assert.equal(calls[0].family,undefined);assert.equal(calls[0].method,'GET');
});
test('provider rejection never retries',async()=>{
 const {calls,provider}=fixture(async()=>({status:200,data:'{"error":-123}'}));
 assert.deepEqual(await provider.refresh({refreshToken:'fixture-old'}),{ok:false});assert.equal(calls.length,1);
});
test('uncertain refresh remains HOLD; no credential commit',async()=>{
 const {calls,provider}=fixture(async()=>{throw Object.assign(new Error('fixture-private'),{code:'ETIMEDOUT'});});
 let holds=0;const store={claim:async()=>({acquired:true,attemptId:'fixture-attempt',version:2,refreshToken:'fixture-old'}),hold:async x=>{holds++;assert.equal(x.reason,'PROVIDER_OUTCOME_UNKNOWN');return {held:true};},commit:async()=>{throw new Error('must not commit');}};
 const result=await createOaAuthority({store,provider}).refreshIfDue();assert.equal(result.status,'HOLD');assert.equal(holds,1);assert.equal(calls.length,1);
});
