'use strict';
module.exports=(req,res,next)=>{
  const routes=req.app.locals.financialRoutes;
  return routes ? routes(req,res,next) : next();
};
