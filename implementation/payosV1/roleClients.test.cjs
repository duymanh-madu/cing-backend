'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRoleClients}=require('./roleClients.cjs');
const roles=['fin_request','fin_issuer','fin_reader','fin_recovery','fin_order_request'];
const scope={tenant:'qa_tenant',channel:'qa_channel'};
function setup({badRole=false,badTls=false,commitLost=false,conflict=false}={}){
 const calls=[],released=[];
 const logins=Object.fromEntries(roles.map(r=>[r,'login_'+r]));
 const pools=Object.fromEntries(roles.map(r=>[r,{async connect(){
   let active=false;
   return {async query(sql,args){
     calls.push({r,sql,args});
     if(sql.startsWith('SELECT session_user'))return {rows:[{login:logins[r],effective:logins[r],db:'qa',tls:!badTls,restricted:true,membership:true,isolated:!badRole}]};
     if(sql==='SET LOCAL ROLE '+r)active=true;
     if(sql==='SELECT current_user::text AS role')return {rows:[{role:active?r:logins[r]}]};
     if(sql==='COMMIT'&&commitLost)throw Error('disconnected');
     if(sql.startsWith('SELECT public.')){
       assert.equal(active,true);
       if(conflict)throw Object.assign(Error('serialization'),{code:'40001'});
       return {rows:[{data:true,principal:{ok:true},report:{},ok:true}]};
     }
     return {rows:[]};
   },release(destroy){released.push(destroy);}};
 }}]));
 return {calls,released,clients:createRoleClients({pools,logins,database:'qa',scope})};
}
test('construction, deny raw SQL, deny cross-scope, deny unfenced cursor advance: zero connection calls',async()=>{
 const {clients,calls}=setup();
 await assert.rejects(clients.pool.query('DELETE FROM customers',[]),/ROLE_QUERY_DENIED/);
 await assert.rejects(clients.orderPool.query('SELECT public.cing_payos_owned_order_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS data',['other','qa_channel',null,null,null,null,null,null,null,null]),/ROLE_SCOPE_DENIED/);
 await assert.rejects(clients.recoveryClient.rpc('cing_payos_runtime_runtime_advance_v1',{p_tenant:scope.tenant,p_channel:scope.channel,p_after:0,p_revision:'0'}),/ROLE_RPC_DENIED/);
 assert.equal(calls.length,0);
});
test('role-restricted financial check and parameterized recovery',async()=>{
 const {clients,calls,released}=setup();
 await clients.pool.query('SELECT public.financial_check($1) AS principal',['opaque']);
 const v=await clients.recoveryClient.rpc('cing_payos_runtime_lease_check_v1',{p_tenant:scope.tenant,p_channel:scope.channel,p_token:'opaque'});
 assert.equal(v.data,true);
 assert.ok(calls.some(c=>c.r==='fin_request'&&c.sql.includes('financial_check($1::text)')));
 assert.ok(calls.some(c=>c.r==='fin_recovery'&&c.sql.includes('lease_check_v1($1::text,$2::text,$3::text)')));
 assert.deepEqual(released,[false,false]);
});
test('invalid role/TLS: no application RPC',async()=>{
 for(const cfg of [{badRole:true},{badTls:true}]){
   const {clients,calls}=setup(cfg);
   await assert.rejects(clients.pool.query('SELECT public.financial_check($1) AS principal',['opaque']),/ROLE_OPERATION_HOLD/);
   assert.equal(calls.some(c=>c.sql.startsWith('SELECT public.')),false);
 }
});
test('unknown commit: discard connection, no automatic retry',async()=>{
 const {clients,calls,released}=setup({commitLost:true});
 await assert.rejects(clients.pool.query('SELECT public.financial_check($1) AS principal',['opaque']),/ROLE_COMMIT_OUTCOME_UNKNOWN/);
 assert.equal(calls.filter(c=>c.sql.startsWith('SELECT public.')).length,1);
 assert.deepEqual(released,[true]);
});
test('definitive rolled-back serialization conflict retains SQLSTATE',async()=>{
 const {clients,released}=setup({conflict:true});
 await assert.rejects(clients.pool.query('SELECT public.financial_check($1) AS principal',['opaque']),e=>e.code==='40001');
 assert.deepEqual(released,[false]);
});
