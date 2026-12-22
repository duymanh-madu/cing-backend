'use strict';
// RC02E: intentionally no env access, pool creation, startup or network calls.
// Each approved login must SET LOCAL ROLE to exactly one capability in a
// standalone transaction. Runtime wiring is still disabled.
const roleSQL = Object.freeze({
 fin_request:'SET LOCAL ROLE fin_request',
 fin_issuer:'SET LOCAL ROLE fin_issuer',
 fin_reader:'SET LOCAL ROLE fin_reader',
 fin_recovery:'SET LOCAL ROLE fin_recovery',
 fin_order_request:'SET LOCAL ROLE fin_order_request'
});
const scopeId = x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const fail=code=>Object.assign(Error(code),{name:'FinancialRoleError'});
const canonical=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
const ownerTypes=['text','text','uuid','text','text','uuid','bigint','uuid','text','jsonb'];
const rpcSQL=(name,types,alias)=>'SELECT public.'+name+'('+types.map((t,i)=>'$'+(i+1)+'::'+t).join(',')+') AS '+alias;
const params10='$1,$2,$3,$4,$5,$6,$7,$8,$9,$10';
const statements={
 fin_request:[
  ['SELECT public.financial_check($1) AS principal',rpcSQL('financial_check',['text'],'principal'),1],
  ['SELECT public.cing_z01_wallet_v1('+params10+') AS data',rpcSQL('cing_z01_wallet_v1',ownerTypes,'data'),10],
  ['SELECT * FROM public.financial_popup($1,$2,$3,$4)','SELECT * FROM public.financial_popup($1::text,$2::uuid,$3::text,$4::text)',4],
  ['select public.consume_popup($1,$2,$3) ok',rpcSQL('consume_popup',['text','uuid','boolean'],'ok'),3]
 ],
 fin_issuer:[['SELECT public.financial_event('+params10+') AS principal',rpcSQL('financial_event',['text','uuid','uuid','bigint','text','bigint','text','text','text','text'],'principal'),10],
  ['SELECT public.financial_issue_proof_v1($1,$2,$3,$4,$5,$6,$7,$8) AS ok',rpcSQL('financial_issue_proof_v1',['text','text','text','text','text','text','text','uuid'],'ok'),8],
  ['SELECT public.financial_read_proof_v1($1,$2) AS claims',rpcSQL('financial_read_proof_v1',['text','text'],'claims'),2]],
 fin_reader:[['select public.financial_review($1,$2,$3) report',rpcSQL('financial_review',['text','text','uuid'],'report'),3]],
 fin_order_request:[['SELECT public.cing_payos_owned_order_v1('+params10+') AS data',rpcSQL('cing_payos_owned_order_v1',ownerTypes,'data'),10]]
};
const recovery={
 recovery_lookup_v1:[['p_code','bigint']],
 recovery_list_v1:[['p_after','bigint'],['p_limit','integer']],
 recovery_record_v1:[['p_code','bigint'],['p_envelope','jsonb']],
 recovery_accept_v1:[['p_code','bigint'],['p_signature','text']],
 runtime_cursor_v1:[],
 lease_acquire_v1:[['p_token','text']],
 lease_check_v1:[['p_token','text']],
 lease_advance_v1:[['p_token','text'],['p_revision','text'],['p_after','bigint']],
 lease_release_v1:[['p_token','text']]
};
// The unfenced cursor advance is deliberately not exposed. LeasedRuntime
// converts runtime_advance_v1 into lease_advance_v1 before calling the DB.
const loginCheck = `SELECT session_user::text AS login, current_user::text AS effective,
 current_database() AS db,
 EXISTS(SELECT 1 FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS tls,
 EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=session_user
 AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) AS restricted,
 EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname=$1 AND NOT rolcanlogin
 AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
 AND pg_has_role(session_user,oid,'MEMBER')) AS membership,
 NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname<>$1 AND
 (left(rolname,4)='fin_' OR rolname IN ('postgres','service_role','anon','authenticated','authenticator'))
 AND pg_has_role(session_user,oid,'MEMBER')) AS isolated`;
function createRoleClients({pools,logins,database,scope}={}){
 const roles=Object.keys(roleSQL);
 if(!scopeId(scope?.tenant)||!scopeId(scope?.channel)||typeof database!=='string'||!database||
    !roles.every(r=>typeof pools?.[r]?.connect==='function'&&typeof logins?.[r]==='string'&&logins[r]&&!roles.includes(logins[r]))||
    new Set(roles.map(r=>pools[r])).size!==roles.length||new Set(roles.map(r=>logins[r])).size!==roles.length)
    throw fail('ROLE_CLIENT_CONFIG');
 const clients=Object.fromEntries(roles.map(r=>[r,{pool:pools[r],login:logins[r]}]));
 const tenant=scope.tenant,channel=scope.channel;
 async function execute(role,sql,args){
   const {pool,login}=clients[role];
   const conn=await pool.connect();
   let phase='begin', clean=false;
   try{
     await conn.query('BEGIN ISOLATION LEVEL READ COMMITTED');
     phase='verify';
     await conn.query("SET LOCAL search_path = pg_catalog");
     await conn.query("SET LOCAL statement_timeout = '15s'");
     await conn.query("SET LOCAL lock_timeout = '3s'");
     const row=(await conn.query(loginCheck,[role])).rows[0];
     if(!row||row.login!==login||row.effective!==login||row.db!==database||
        row.tls!==true||row.restricted!==true||row.membership!==true||row.isolated!==true)
       throw fail('ROLE_IDENTITY_HOLD');
     await conn.query(roleSQL[role]);
     if((await conn.query('SELECT current_user::text AS role')).rows[0]?.role!==role)
       throw fail('ROLE_SWITCH_HOLD');
     phase='operation';
     const result=await conn.query(sql,args);
     phase='commit';
     await conn.query('COMMIT');
     clean=true;
     return result;
   }catch(e){
     try{await conn.query('ROLLBACK');clean=phase!=='commit'&&phase!=='begin';}catch{}
     if(phase==='commit')throw fail('ROLE_COMMIT_OUTCOME_UNKNOWN');
     // Only definitive transactional PG conflicts can be retried by caller.
     if(phase==='operation'&&clean&&['55P03','40P01','40001'].includes(e?.code))
       throw Object.assign(fail('ROLE_TRANSACTION_CONFLICT'),{code:e.code});
     throw fail('ROLE_OPERATION_HOLD');
   }finally{conn.release(!clean);}
 }
 function adapter(role){
   const map=new Map(statements[role].map(([s,sql,n])=>[canonical(s),{sql,n}]));
   return Object.freeze({async query(text,args){
     const item=typeof text==='string'&&map.get(canonical(text));
     if(!item||!Array.isArray(args)||args.length!==item.n)throw fail('ROLE_QUERY_DENIED');
     // Existing scoped owners/review calls carry tenant/channel in first 2 args.
     if((role==='fin_reader'||role==='fin_order_request'||item.n===10&&role==='fin_request')&&
       (args[0]!==tenant||args[1]!==channel))throw fail('ROLE_SCOPE_DENIED');
     if(role==='fin_request'&&item.n===4&&(args[2]!==tenant||args[3]!==channel))
       throw fail('ROLE_SCOPE_DENIED');
     return execute(role,item.sql,args.slice());
   }});
 }
 const recoveryClient=Object.freeze({async rpc(name,args){
   const prefix='cing_payos_runtime_';
   const key=typeof name==='string'&&name.startsWith(prefix)?name.slice(prefix.length):'';
   if(!Object.hasOwn(recovery,key)||!args||Array.isArray(args)||args.p_tenant!==tenant||args.p_channel!==channel)
     throw fail('ROLE_RPC_DENIED');
   const spec=[['p_tenant','text'],['p_channel','text'],...recovery[key]];
   if(Object.keys(args).length!==spec.length||!spec.every(([k])=>Object.hasOwn(args,k)))throw fail('ROLE_RPC_ARGS');
   const result=await execute('fin_recovery',rpcSQL(name,spec.map(x=>x[1]),'data'),
     spec.map(([k,t])=>t==='jsonb'?JSON.stringify(args[k]):args[k]));
   if(result.rows.length!==1||!Object.hasOwn(result.rows[0],'data'))throw fail('ROLE_RPC_RESULT');
   return {data:result.rows[0].data};
 }});
 return Object.freeze({pool:adapter('fin_request'),issuerPool:adapter('fin_issuer'),
   reviewPool:adapter('fin_reader'),orderPool:adapter('fin_order_request'),recoveryClient});
}
module.exports={createRoleClients};
