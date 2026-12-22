"use strict";
const {makeSupabaseGateway}=require('./supabaseGateway');
const {makeLeasedRuntime}=require('./leasedRuntime');
const {transport}=require('./transport');
const WEBHOOK_PATH='/api/payment/payos/webhook';
// Production hard gate: no env flag, credentials, DB call, route or timer in this revision.
function installStagedPayos(_app){return Object.freeze({start:()=>false,stop:async()=>{}});}
// Explicit composition for isolated integration only. Caller supplies parser and client.
function composePayosRuntime({app,parser,client,scope,credentials,fetchImpl,onError,limit,intervalMs}){
 if(!app||typeof app.post!=='function'||typeof parser!=='function'||!credentials?.checksumKey)throw Error('PAYOS_WIRING_CONFIG');
 const gateway=makeSupabaseGateway(client,scope);
 const api=transport({clientId:credentials.clientId,apiKey:credentials.apiKey,fetchImpl});
 const runtime=makeLeasedRuntime({gateway,api,scope,checksumKey:credentials.checksumKey,enabled:true,onError,limit,intervalMs});
 app.post(WEBHOOK_PATH,parser,runtime.webhook);
 return Object.freeze({start:runtime.start,stop:runtime.stop,tick:runtime.tick});
}
module.exports={installStagedPayos,composePayosRuntime,WEBHOOK_PATH};
