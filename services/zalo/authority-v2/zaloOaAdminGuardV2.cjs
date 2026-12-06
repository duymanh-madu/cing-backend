"use strict";

function createOaAdminGuard({
  supabase,
  timeoutMs = 5000
}) {
  async function lookup(adminId) {
    if (
      !["string","number"].includes(typeof adminId)
      || !String(adminId).trim()
      || String(adminId).length > 128
    ) {
      return {allowed:false,status:403};
    }

    let timer;

    const controller = new AbortController();

    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("OA_ADMIN_LOOKUP_TIMEOUT"));
        }, timeoutMs);
      });

      const operation = Promise.resolve().then(() => {
        let query = supabase
          .from("admins")
          .select("id,role,active")
          .eq("id", adminId);

        if (typeof query.abortSignal === "function") {
          query = query.abortSignal(controller.signal);
        }

        return query.maybeSingle();
      });

      const r = await Promise.race([
        operation,
        deadline
      ]);

      if (r?.error) {
        return {allowed:false,status:503};
      }

      if (
        !r?.data
        || String(r.data.id) !== String(adminId)
        || r.data.active !== true
        || r.data.role !== "super_admin"
      ) {
        return {allowed:false,status:403};
      }

      return {allowed:true,status:200};

    } catch {
      return {allowed:false,status:503};

    } finally {
      clearTimeout(timer);
    }
  }

  async function middleware(req,res,next) {
    res.set("Cache-Control","no-store");

    if (req.admin?.role !== "super_admin") {
      return res.status(403).json({
        success:false,
        code:"OA_SUPER_ADMIN_REQUIRED"
      });
    }

    const result = await lookup(req.admin.id);

    if (!result.allowed) {
      return res.status(result.status).json({
        success:false,
        code:result.status === 503
          ? "OA_ADMIN_AUTHORITY_UNAVAILABLE"
          : "OA_SUPER_ADMIN_REQUIRED"
      });
    }

    next();
  }

  return {lookup,middleware};
}

module.exports = {createOaAdminGuard};
