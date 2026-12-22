'use strict';
const {installPayosOrderHttp}=require('./orderHttpInstall.cjs');
const STARTUP_KEY=Symbol.for('madu.payos.isolated-order-startup.v1');

/* Isolated integration entrypoint. Production server.js deliberately does not import it. */
function startIsolatedOrderCheckout({app,router,authority,channel,checkout,enabled=false,mountPath='/api/checkout'}={}){
  if(!app||!app.locals||typeof app.use!=='function'||!router||typeof mountPath!=='string'||!mountPath.startsWith('/'))
    throw Error('PAYOS_ORDER_STARTUP_APP');
  if(app.locals[STARTUP_KEY])throw Error('PAYOS_ORDER_STARTUP_DUPLICATE');
  const installation=installPayosOrderHttp({app,authority,channel,checkout,enabled});
  const token=Object.freeze({});
  app.locals[STARTUP_KEY]=token;
  let closed=false;
  try{
    app.use(mountPath,router);
  }catch(error){
    if(installation.installed)installation.close();
    if(app.locals[STARTUP_KEY]===token)delete app.locals[STARTUP_KEY];
    throw error;
  }
  return Object.freeze({
    installed:installation.installed,
    async close(server){
      if(closed)return false;
      if(server?.listening){
        await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
      }
      if(installation.installed)installation.close();
      if(app.locals[STARTUP_KEY]!==token)throw Error('PAYOS_ORDER_STARTUP_OWNERSHIP');
      delete app.locals[STARTUP_KEY];
      closed=true;
      return true;
    }
  });
}
module.exports={startIsolatedOrderCheckout};
