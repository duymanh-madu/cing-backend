"use strict";

const ALLOWED_ROLES = new Set([
  "super_admin","manager","marketing"
]);

function createOaDeliveryGuard({supabase,timeoutMs=5000}) {
  return async function requireOaDelivery(req,res,next) {
    res.set("Cache-Control","no-store");

    if (
      process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true"
    ) {
      return res.status(503).json({
        success:false,
        code:"OA_MESSAGE_DELIVERY_DISABLED"
      });
    }

    const role=req.admin?.role;
    const id=req.admin?.id;

    if (
      !ALLOWED_ROLES.has(role) ||
      !["number","string"].includes(typeof id) ||
      !String(id).trim() ||
      String(id).length>128
    ) {
      return res.status(403).json({
        success:false,
        code:"OA_DELIVERY_PERMISSION_REQUIRED"
      });
    }

    let timer;
    const controller=new AbortController();

    try {
      const deadline=new Promise((_,reject)=>{
        timer=setTimeout(()=>{
          controller.abort();
          reject(new Error("OA_DELIVERY_AUTH_TIMEOUT"));
        },timeoutMs);
      });

      const operation=Promise.resolve().then(()=>{
        let q=supabase.from("admins")
          .select("id,role,active").eq("id",id);

        if(typeof q.abortSignal==="function"){
          q=q.abortSignal(controller.signal);
        }

        return q.maybeSingle();
      });

      const result=await Promise.race([
        deadline,operation
      ]);

      if(result?.error){
        throw new Error("OA_DELIVERY_AUTH_UNAVAILABLE");
      }

      if(
        !result?.data ||
        String(result.data.id)!==String(id) ||
        result.data.active!==true ||
        result.data.role!==role
      ){
        return res.status(403).json({
          success:false,
          code:"OA_DELIVERY_PERMISSION_REQUIRED"
        });
      }

      return next();
    } catch {
      return res.status(503).json({
        success:false,
        code:"OA_DELIVERY_AUTH_UNAVAILABLE"
      });
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports={createOaDeliveryGuard};
