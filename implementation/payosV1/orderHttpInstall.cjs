'use strict';

const {orderHttp}=require('./orderHttp');

/*
 * Explicit composition adapter for the already-mounted /payos/session and
 * /payos/status dispatchers in checkoutRoutes.js. This file is intentionally
 * not imported by server.js. Startup and release approval remain separate.
 */
function installPayosOrderHttp({app,authority,channel,checkout,enabled=false}={}){
  if(enabled!==true)return Object.freeze({installed:false,close:()=>false});
  if(!app?.locals||app.locals.payosOrder)throw Error('PAYOS_ORDER_HTTP_APP_STATE');
  if(typeof authority?.authenticate!=='function' ||
     typeof channel?.assertAvailable!=='function' ||
     typeof channel?.create!=='function' || typeof channel?.status!=='function' ||
     typeof checkout?.makeCheckoutCreateHandler!=='function')
    throw Error('PAYOS_ORDER_HTTP_DEPENDENCIES');

  const service=orderHttp({authority,channel,checkout});
  if(typeof service.create!=='function'||typeof service.status!=='function')
    throw Error('PAYOS_ORDER_HTTP_CONTRACT');
  app.locals.payosOrder=service;
  let installed=true;
  return Object.freeze({
    installed:true,
    close(){
      if(!installed)return false;
      installed=false;
      if(app.locals.payosOrder!==service)throw Error('PAYOS_ORDER_HTTP_OWNERSHIP');
      delete app.locals.payosOrder;
      return true;
    }
  });
}

module.exports={installPayosOrderHttp};
