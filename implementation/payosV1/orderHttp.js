'use strict';
// Dedicated routes use only the server-verified financial principal. The
// ordinary checkout route remains unchanged and cannot enter this adapter.
function orderHttp({authority,channel,checkout}){
  async function handle(req,res,creating){
    res.set('Cache-Control','no-store');
    try{
      const token=/^Bearer (fa_[a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1];
      if(!token)return res.status(401).json({success:false});
      const principal=await authority.authenticate(token);
      if(!principal?.customer?.id||principal.customer.id!==principal.session?.customerId)
        return res.status(401).json({success:false});
      if(!creating){
        if(Object.keys(req.query).length!==1||!Object.hasOwn(req.query,'request_id'))
          return res.status(400).json({success:false});
        const data=await channel.status(principal,req.query.request_id);
        return data?res.json({success:true,data}):res.status(404).json({success:false});
      }
      const b=req.body;
      if(b?.payment_provider!=='payos'||b.payment_method!=='payos'||!req.is('application/json')||
         typeof b.checkout_request_id!=='string'||b.checkout_request_id!==b.checkout_request_id.toLowerCase())
        return res.status(400).json({success:false});
      const id=b.checkout_request_id;
      const payosOrderSession={
        assertAvailable:()=>channel.assertAvailable(principal,id),
        createPaymentSession:p=>{
          if(p.checkout_request_id!==id)throw Error('ORDER_REQUEST');
          return channel.create(principal,p);
        }
      };
      req.customer=principal.customer;
      // Keep the canonical pricing and delivery checks. Expose only the
      // minimal receipt, including on payment or validation errors.
      let status=200;
      const reply={status(n){status=n;return this;},json(result){
        const out=result?.payment;
        if(status!==200||result?.success!==true||out?.purpose!=='order'||out.requestId!==id||
           !Number.isSafeInteger(out.amount)||out.amount<=0)
          return res.status([400,401,403,409].includes(status)?status:503).json({success:false});
        return res.json({success:true,data:{requestId:id,purpose:'order',amount:out.amount}});
      }};
      return await checkout.makeCheckoutCreateHandler({payosOrderSession})(req,reply);
    }catch{
      if(!res.headersSent)return res.status(503).json({success:false});
    }
  }
  return {create:(req,res)=>handle(req,res,true),status:(req,res)=>handle(req,res,false)};
}
module.exports={orderHttp};
