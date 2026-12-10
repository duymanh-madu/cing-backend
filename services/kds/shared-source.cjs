"use strict";
const {createKdsCycleReadsV2}=require("./shared-cycle.cjs");
const {createFabiC03HttpClientV1}=require("./cingKdsFabiC03HttpClientV1");
const {createFabiC04HttpClientV1}=require("./cingKdsFabiC04HttpClientV1");
const {projectC04OrdersV1}=require("./cingKdsC04OrderProjectionV1");
const OFFSET=7*3600000;
function monthWindows(from,to){
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<from||to>8640000000000000-OFFSET)fail('KDS_PAID_WINDOW_INVALID');
 const parts=[];let start=from;
 while(start<=to){const local=new Date(start+OFFSET),end=Math.min(to,Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+1,1)-OFFSET-1);if(!Number.isSafeInteger(end)||end<start||parts.length>=100)fail('KDS_PAID_WINDOW_INVALID');parts.push([start,end]);start=end+1;}
 return parts.reverse();
}
async function collectMonths(from,to,pages,fetchPage,cycle,paymentAbort){
 const windows=monthWindows(from,to),parts=[];let next=0,total=0,first=null,hard=null;
 function paymentCheck(){cycle.check();if(paymentAbort.signal.aborted)fail('KDS_PAID_PAYMENT_BRANCH_ABORTED');}
 async function worker(){try{while(next<windows.length){paymentCheck();const slot=next++,[lo,hi]=windows[slot];const batch=await pages(async page=>{paymentCheck();const rows=await fetchPage(lo,hi,page);paymentCheck();if(!Array.isArray(rows)||rows.length>400)fail('KDS_PAID_SOURCE_SCHEMA_INVALID');return rows;});paymentCheck();total+=batch.length;if(total>20000)fail('KDS_PAID_SOURCE_ROW_LIMIT');parts[slot]=batch;}}catch(e){if(!first){first=e;paymentAbort.abort();}if(!isDegradable(e)&&e?.code!=='KDS_PAID_PAYMENT_BRANCH_ABORTED')hard=hard||e;throw e;}}
 await Promise.allSettled(Array.from({length:Math.min(3,windows.length)},()=>worker()));cycle.check();if(hard)throw hard;if(first)throw first;paymentCheck();return parts.flat();
}
function isDegradable(error){return ["C03_TRANSPORT_ERROR","C03_REQUEST_TIMEOUT","C03_UPSTREAM_ERROR","C03_RATE_LIMITED","C03_AUTH_REQUIRED"].includes(error?.code); }
function fail(code){throw Object.assign(new Error(code),{code});}
function createC04OrderSourceV1({requestFn,authProvider,appAccessTokenProvider,maxPages=20,cancelApproval=null}={}){
 if(typeof requestFn!=="function"||!Number.isSafeInteger(maxPages)||maxPages<2||maxPages>100)fail("KDS_PAID_SOURCE_CONFIG_INVALID");
 return async function collect({scope,branch,fromMs,toMs,knownTransactions=[],openTransactions,deadlineAt=Date.now()+40000,signal}={}){
  if(!Number.isSafeInteger(fromMs)||!Number.isSafeInteger(toMs)||fromMs<0||toMs<fromMs)fail("KDS_PAID_WINDOW_INVALID");
  if(!Array.isArray(openTransactions)||openTransactions.length>20000)fail("KDS_PAID_OPEN_TRANSACTIONS_REQUIRED");
  const cycle=createKdsCycleReadsV2({requestFn,signal,deadlineAt});
  const request=cycle.request;
  const collectVietnamDayPagesV1=cycle.collectDays;
  try {
  const c04=createFabiC04HttpClientV1({requestFn:request,authProvider,appAccessTokenProvider,requestTimeoutMs:10000});
  const paymentAbort=new AbortController();
  const paymentRequest=r=>{cycle.check();if(paymentAbort.signal.aborted)fail('KDS_PAID_PAYMENT_BRANCH_ABORTED');return request({...r,signal:AbortSignal.any([r.signal,paymentAbort.signal].filter(Boolean))});};
  const c03=createFabiC03HttpClientV1({requestFn:paymentRequest,authProvider,appAccessTokenProvider,requestTimeoutMs:10000});
  async function pages(fetchPage){
   const rows=[],seen=new Set();for(let page=1;page<=maxPages;page++){
    const batch=await fetchPage(page);if(!Array.isArray(batch))fail("KDS_PAID_SOURCE_SCHEMA_INVALID");
    if(!batch.length)return rows;const signature=JSON.stringify(batch);
    if(seen.has(signature))fail("KDS_PAID_PAGINATION_REPEATED");seen.add(signature);rows.push(...batch);
    if(rows.length>20000)fail("KDS_PAID_SOURCE_ROW_LIMIT");
   }fail("KDS_PAID_PAGINATION_INCOMPLETE");
  }
  // Same bounds; overlapping source acquisition, never overlapping projection.
  const logsPromise=collectVietnamDayPagesV1(fromMs,toMs,pages,async (start_date,end_date,page)=>(await c04.getSaleChangeLog({...scope,start_date,end_date,page})).rows);
  const paymentPromise=(async()=>{
  // Preserve H14's secondary-source degradation contract. A failed payment
  // phase contributes ZERO payment rows, including completed sibling months.
  let sales=[],c03Complete=true,c03Error=null;
  try{sales=await collectMonths(fromMs,toMs,pages,async (startDate,endDate,page)=>(await c03.listSales({companyUid:scope.company_uid,brandUid:scope.brand_uid,storeUid:scope.store_uid,startDate,endDate,page,resultsPerPage:400})).data,cycle,paymentAbort);}
  catch(error){
   // A cycle-wide deadline, budget, or abort must never be treated as a
   // recoverable payment-only failure, even if the HTTP client masks it.
   cycle.check();
   if(!isDegradable(error))throw error;
   c03Complete=false;c03Error=error.code;
  }
  return {sales,c03Complete,c03Error};
  })();
  // Both phases must drain before any widening, projection or return.
  const [l,p]=await Promise.allSettled([logsPromise,paymentPromise]);
  // Recover cycle-wide fatal reason if the HTTP client wrapped it.
  try{cycle.check();}catch(e){if(e?.code!=='KDS_PAID_SOURCE_READ_ABORTED')throw e;}
  if(l.status==='rejected')throw l.reason;
  if(p.status==='rejected')throw p.reason;
  let logs=l.value;const {sales,c03Complete,c03Error}=p.value;
  // Widen for overnight histories, but only retain transactions observed in
  // the requested window or in its C03 report. Unrelated old bills stay out.
  const known=new Set(knownTransactions);
  const targets=new Set(logs.map(row=>row.tran_id||row.change_data?.tran_id));
  let historyFrom=fromMs;
  for(const row of logs){const start=row.change_data?.tran_date;
   if(Number.isSafeInteger(start)&&start>=946684800000&&start<historyFrom)historyFrom=start;
  }
  for(const row of sales)if(!known.has(row.tran_id)){
   targets.add(row.tran_id);
   if(!Number.isSafeInteger(row.start_date)||row.start_date<946684800000||row.start_date>toMs)fail("KDS_PAID_HISTORY_WINDOW_INVALID");
   historyFrom=Math.min(historyFrom,row.start_date);
  }
  if(historyFrom<fromMs)logs=(await collectVietnamDayPagesV1(Math.max(0,historyFrom-60000),toMs,pages,async (start_date,end_date,page)=>(await c04.getSaleChangeLog({...scope,start_date,end_date,page})).rows))
   .filter(row=>targets.has(row.tran_id||row.change_data?.tran_id));
  cycle.check();
  const result=projectC04OrdersV1({sales,logs,scope,branch,knownTransactions,openTransactions,deadlineAt,cancelApproval,c03Complete});
  cycle.check();
  const metrics=cycle.metrics();
  return {...result,requests:metrics.requests,source_metrics:metrics,c04_pages_exhausted:true,c03_pages_exhausted:c03Complete,...(c03Error?{c03_error_code:c03Error}: {})};
  } finally {cycle.close();}
 };
}
module.exports={createC04OrderSourceV1,monthWindows,collectMonths};
