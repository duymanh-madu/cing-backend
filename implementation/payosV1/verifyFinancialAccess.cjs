'use strict';
const contracts={"fin_request": ["public.financial_check(text)", "public.cing_z01_wallet_v1(text,text,uuid,text,text,uuid,bigint,uuid,text,jsonb)", "public.financial_popup(text,uuid,text,text)", "public.consume_popup(text,uuid,boolean)"], "fin_issuer": ["public.financial_event(text,uuid,uuid,bigint,text,bigint,text,text,text,text)", "public.financial_issue_proof_v1(text,text,text,text,text,text,text,uuid)", "public.financial_read_proof_v1(text,text)"], "fin_reader": ["public.financial_review(text,text,uuid)"], "fin_order_request": ["public.cing_payos_owned_order_v1(text,text,uuid,text,text,uuid,bigint,uuid,text,jsonb)"], "fin_recovery": ["public.cing_payos_runtime_recovery_lookup_v1(text,text,bigint)", "public.cing_payos_runtime_recovery_list_v1(text,text,bigint,integer)", "public.cing_payos_runtime_recovery_record_v1(text,text,bigint,jsonb)", "public.cing_payos_runtime_recovery_accept_v1(text,text,bigint,text)", "public.cing_payos_runtime_runtime_cursor_v1(text,text)", "public.cing_payos_runtime_lease_acquire_v1(text,text,text)", "public.cing_payos_runtime_lease_check_v1(text,text,text)", "public.cing_payos_runtime_lease_advance_v1(text,text,text,text,bigint)", "public.cing_payos_runtime_lease_release_v1(text,text,text)"]};
const {createFinancialRuntimePools}=require('./financialRuntimePools.cjs');
const {createHash}=require('node:crypto');
const need=(v,s)=>{if(!v)throw Error(s)};
async function verifyFinancialAccess({accounts,ca}={}){
  need(typeof ca==='string'&&createHash('sha256').update(ca).digest('hex')==='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7','PAYOS_CA_HOLD');
  const roles=Object.keys(contracts);
  for(const r of roles)need(accounts?.[r]?.user==='madu_payos_'+r.slice(4)+'_v1','PAYOS_MAPPING_HOLD');
  need(new Set(roles.map(r=>accounts[r].password)).size===5,'PAYOS_PASSWORD_REUSE');
  let unhealthy=false;
  const owner=createFinancialRuntimePools({enabled:true,host:'db.umzcqpkfiscotijohloc.supabase.co',database:'postgres',port:5432,accounts,ca,max:1,onError:()=>{unhealthy=true}});
  let checked=0;
  try {
    for(const r of roles){
      const c=await owner.pools[r].connect();
      try {
        need(c.connection.stream.authorized===true,'PAYOS_TLS_HOLD');
        await c.query('BEGIN READ ONLY');
        await c.query("SET LOCAL search_path=pg_catalog");
        await c.query("SET LOCAL statement_timeout='8s'");
        const proof=await c.query(`SELECT 1 FROM pg_roles l JOIN pg_roles a ON a.rolname=$1
        JOIN pg_auth_members m ON m.member=l.oid AND m.roleid=a.oid
        WHERE l.rolname=session_user AND session_user=current_user AND current_user=$2
        AND current_database()='postgres' AND NOT pg_is_in_recovery()
        AND current_setting('transaction_read_only')='on'
        AND EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
        AND l.rolcanlogin AND NOT (l.rolinherit OR l.rolsuper OR l.rolcreatedb OR l.rolcreaterole OR l.rolreplication OR l.rolbypassrls)
        AND NOT(a.rolcanlogin OR a.rolsuper OR a.rolcreatedb OR a.rolcreaterole OR a.rolreplication OR a.rolbypassrls)
        AND m.set_option AND NOT(m.inherit_option OR m.admin_option)
        AND NOT EXISTS(SELECT FROM pg_roles x WHERE x.oid NOT IN (a.oid,l.oid) AND pg_has_role(l.oid,x.oid,'MEMBER'))
        AND NOT EXISTS(SELECT FROM unnest($3::text[]) s(sig) WHERE has_function_privilege(l.oid,to_regprocedure(sig),'EXECUTE') IS NOT FALSE)`,
        [r,accounts[r].user,Object.values(contracts).flat()]);
        need(proof.rowCount===1,'PAYOS_IDENTITY_HOLD');
        await c.query('SET LOCAL ROLE '+r);
        const q=await c.query(`SELECT count(*)::int AS n FROM unnest($1::text[]) s(sig) JOIN pg_proc p ON p.oid=to_regprocedure(sig)
        WHERE p.prokind='f' AND current_user=$2 AND session_user=$3 AND has_schema_privilege(p.pronamespace,'USAGE')
        AND has_function_privilege(p.oid,'EXECUTE')= (s.sig=ANY($4::text[]))`,
        [Object.values(contracts).flat(),r,accounts[r].user,contracts[r]]);
        need(q.rows[0].n===18,'PAYOS_RPC_HOLD');
        await c.query('ROLLBACK');
        need((await c.query('SELECT current_user=session_user AS ok')).rows[0].ok,'PAYOS_RESET_HOLD');
        checked+=contracts[r].length;
      } finally {c.release(true)}
    }
    need(!unhealthy&&checked===18,'PAYOS_PROBE_HOLD');
    return Object.freeze({roles:5,functions:18,releaseAuthorized:false});
  } catch {throw Error('PAYOS_ACCESS_HOLD')} finally {await owner.close()}
}
module.exports={verifyFinancialAccess};
