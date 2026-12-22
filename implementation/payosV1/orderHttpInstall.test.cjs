'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {installPayosOrderHttp}=require('./orderHttpInstall.cjs');

const deps=()=>({
  app:{locals:{}},
  authority:{authenticate:async()=>({customer:{id:'synthetic-customer'},session:{customerId:'synthetic-customer'}})},
  channel:{assertAvailable:async()=>true,create:async()=>({}),status:async()=>null},
  checkout:{makeCheckoutCreateHandler:()=>async()=>({})}
});

test('Order HTTP composition is absent by default',()=>{
  const d=deps();
  const state=installPayosOrderHttp(d);
  assert.equal(state.installed,false);
  assert.equal(d.app.locals.payosOrder,undefined);
});

test('explicit isolated installation supplies the exact mounted-handler contract',()=>{
  const d=deps();
  const state=installPayosOrderHttp({...d,enabled:true});
  assert.equal(state.installed,true);
  assert.equal(typeof d.app.locals.payosOrder.create,'function');
  assert.equal(typeof d.app.locals.payosOrder.status,'function');
  assert.equal(state.close(),true);
  assert.equal(d.app.locals.payosOrder,undefined);
  assert.equal(state.close(),false);
});

test('installation rejects collisions and incomplete composition dependencies',()=>{
  const d=deps();d.app.locals.payosOrder={owner:'other'};
  assert.throws(()=>installPayosOrderHttp({...d,enabled:true}),/PAYOS_ORDER_HTTP_APP_STATE/);
  const e=deps();delete e.checkout.makeCheckoutCreateHandler;
  assert.throws(()=>installPayosOrderHttp({...e,enabled:true}),/PAYOS_ORDER_HTTP_DEPENDENCIES/);
});
