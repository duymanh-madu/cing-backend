const express  = require("express");
const router   = express.Router();
const axios    = require("axios");
const crypto   = require("crypto");
const supabase = require("../supabase");
const redis    = require("../services/infrastructure/cache/redisClient");

const {
  verifyAdmin,
} = require(
  "./adminAuthRoutes"
);

const {
  getRuntime: getOaRuntime
} = require("../services/zalo/authority-v2/zaloOaRuntimeV2.cjs");

const {
  createOaAdminGuard
} = require("../services/zalo/authority-v2/zaloOaAdminGuardV2.cjs");

const {createOaDeliveryGuard} = require(
  "../services/zalo/authority-v2/oaDeliveryGuard.cjs"
);
const requireOaDelivery=createOaDeliveryGuard({supabase});

const oaAdminGuard = createOaAdminGuard({supabase});
const requireOaSuperAdmin = oaAdminGuard.middleware;

const APP_ID     = process.env.ZALO_APP_ID;
const APP_SECRET = process.env.ZALO_APP_SECRET;

const OA_CONNECT_TTL_SECONDS =
  10 * 60;

function createPkcePair() {
  const verifier =
    crypto
      .randomBytes(32)
      .toString("base64url");

  const challenge =
    crypto
      .createHash("sha256")
      .update(
        verifier,
        "ascii"
      )
      .digest("base64url");

  return {
    verifier,
    challenge,
  };
}

function createOauthState() {
  return crypto
    .randomBytes(24)
    .toString("base64url");
}

function oauthStateKey(state) {
  return `zalo:oa:oauth:${state}`;
}

// Zalo domain verification
router.get("/zalo_verifierIDxcEwgkGZ9UWiaqjOWJ5sBsjpMEW69YCZOt.html", (req, res) => {
  res.set("Content-Type", "text/html");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta property="zalo-platform-site-verification" content="IDxcEwgkGZ9UWiaqjOWJ5sBsjpMEW69YCZOt" />
</head>
<body>
There Is No Limit To What You Can Accomplish Using Zalo!
</body>
</html>`);
});

router.get("/zalo_verifierU8VZ5vBvLGrmZyGXZuTg70Mkno3fs1P_CpOu.html", (req, res) => {
  res.send("zalo_verifierU8VZ5vBvLGrmZyGXZuTg70Mkno3fs1P_CpOu");
});

// POST /api/zalo/oa-connect/start
router.post(
  "/oa-connect/start",
  verifyAdmin,
  requireOaSuperAdmin,
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");

    try {
      if (!getOaRuntime().enabled()) {
        return res.status(503).json({
          success: false,
          message: "OA authority disabled"
        });
      }

      if (!APP_ID || !APP_SECRET) {
        return res
          .status(503)
          .json({
            success: false,
            message:
              "Zalo OA app authority is not configured",
          });
      }

      const callbackUrl =
        String(
          process.env
            .ZALO_OA_CALLBACK_URL
          || ""
        ).trim();

      if (!callbackUrl) {
        return res
          .status(503)
          .json({
            success: false,
            message:
              "ZALO_OA_CALLBACK_URL is not configured",
          });
      }

      const recoveryEvidenceRef =
        req.body?.recovery_evidence_ref ?? null;

      if (
        recoveryEvidenceRef !== null
        && (
          typeof recoveryEvidenceRef !== "string"
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recoveryEvidenceRef)
        )
      ) {
        return res.status(400).json({
          success: false,
          code: "INVALID_RECOVERY_REFERENCE"
        });
      }

      const {
        verifier,
        challenge,
      } =
        createPkcePair();

      const state =
        createOauthState();

      await redis.setex(
        oauthStateKey(state),
        OA_CONNECT_TTL_SECONDS,
        JSON.stringify({
          verifier,
          callback_url:
            callbackUrl,
          initiator_admin_id: String(req.admin.id),
          recovery_evidence_ref: recoveryEvidenceRef,
          created_at:
            new Date()
              .toISOString(),
        })
      );

      const permissionUrl =
        new URL(
          "https://oauth.zaloapp.com/v4/oa/permission"
        );

      permissionUrl.searchParams.set(
        "app_id",
        APP_ID
      );

      permissionUrl.searchParams.set(
        "redirect_uri",
        callbackUrl
      );

      permissionUrl.searchParams.set(
        "code_challenge",
        challenge
      );

      permissionUrl.searchParams.set(
        "state",
        state
      );

      res.json({
        success: true,
        data: {
          authorization_url:
            permissionUrl.toString(),
          expires_in_seconds:
            OA_CONNECT_TTL_SECONDS,
        },
      });
    } catch (error) {
      console.error("[ZALO OA] PKCE start failed");

      res
        .status(500)
        .json({
          success: false,
          message:
            "Unable to prepare Zalo OA authorization",
        });
    }
  }
);

// GET /api/zalo/oa-callback

router.get("/oa-callback", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");

  const runtime = getOaRuntime();

  if (!runtime.enabled()) {
    return res.status(503).send("OA authority disabled");
  }

  const { code, state } = req.query;

  if (
    typeof code !== "string"
    || !code.trim()
    || code.length > 8192
    || typeof state !== "string"
    || !/^[A-Za-z0-9_-]{32}$/.test(state)
  ) {
    return res.status(400).send("Invalid authorization callback");
  }

  try {
    // Atomic consumption. No separate GET/DEL race.
    const pendingRaw = await redis.eval(
      "local v=redis.call('GET',KEYS[1]); if v then redis.call('DEL',KEYS[1]); end; return v",
      1,
      oauthStateKey(state)
    );

    if (!pendingRaw) {
      return res.status(400).send(
        "Authorization expired or already consumed"
      );
    }

    let pending;

    try {
      pending = JSON.parse(pendingRaw);
    } catch {
      return res.status(400).send(
        "Invalid authorization state"
      );
    }

    const createdAt = Date.parse(pending?.created_at);

    if (
      !Number.isFinite(createdAt)
      || createdAt > Date.now()
      || Date.now() - createdAt > OA_CONNECT_TTL_SECONDS * 1000
      || pending.callback_url !== String(
        process.env.ZALO_OA_CALLBACK_URL || ""
      ).trim()
      || typeof pending.verifier !== "string"
      || !/^[A-Za-z0-9_-]{43}$/.test(pending.verifier)
    ) {
      return res.status(400).send(
        "Invalid authorization context"
      );
    }

    const currentAdmin = await oaAdminGuard.lookup(
      pending.initiator_admin_id
    );

    if (!currentAdmin.allowed) {
      return res.status(currentAdmin.status).send(
        "OA administrator authorization is no longer valid"
      );
    }

    const result = await runtime.reconnect({
      code,
      verifier: pending.verifier,
      recoveryEvidenceRef:
        pending.recovery_evidence_ref ?? null
    });

    if (result.status === "RECONNECTED") {
      return res.send(
        "<h2>Kết nối Zalo OA thành công. Bạn có thể đóng tab này.</h2>"
      );
    }

    return res.status(409).send(
      "Không thể hoàn tất kết nối OA. Kiểm tra trạng thái quản trị."
    );

  } catch {
    console.error("[ZALO OA V2] callback failed");

    return res.status(500).send(
      "Không thể hoàn tất kết nối Zalo OA"
    );
  }
});

// POST /api/zalo/send-message
router.post("/send-message", verifyAdmin, requireOaDelivery, async (req, res) => {
  try {
    const { user_id, message } = req.body;
    if(
      typeof user_id!=="string" ||
      !user_id ||
      user_id!==user_id.trim() ||
      user_id.length>128 ||
      typeof message!=="string" ||
      !message.trim()
    ){
      return res.status(400).json({
        success:false,error:"INVALID_OA_MESSAGE"
      });
    }
    const { data: config,error:configError } = await supabase.from("app_configs")
      .select("zalo_oa_access_token").eq("id", 1).single();
    if(configError){
      return res.status(503).json({
        success:false,error:"OA_TOKEN_READ_FAILED"
      });
    }
    const token = config?.zalo_oa_access_token;
    if (!token) return res.status(400).json({ success: false, error: "Chưa kết nối Zalo OA" });

    if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
      return res.status(503).json({
        success:false,
        code:"OA_MESSAGE_DELIVERY_DISABLED"
      });
    }

    const result = await axios.post("https://openapi.zalo.me/v3.0/oa/message/cs", {
      recipient: { user_id },
      message:   { text: message },
    }, {
      headers: { access_token: token },
      timeout: 12000,
      maxRedirects: 0
    });

    if (result.data?.error !== 0) {
      return res.status(502).json({
        success: false,
        error: "ZALO_OA_MESSAGE_NOT_CONFIRMED"
      });
    }

    res.json({ success: true, data: result.data });
  } catch(err) {
    res.status(502).json({
      success: false,
      error: "ZALO_OA_MESSAGE_OUTCOME_UNKNOWN"
    });
  }
});

// Auto-refresh token — dùng bởi cron job và /refresh-token route

async function refreshZaloToken() {
  return getOaRuntime().refreshIfDue();
}

router.get("/refresh-token", verifyAdmin, async (req, res) => {
  res.set("Cache-Control", "no-store");

  return res.status(405).json({
    success: false,
    message: "Use POST for OA credential refresh"
  });
});

router.post("/refresh-token", verifyAdmin, requireOaSuperAdmin, async (req, res) => {
  res.set("Cache-Control", "no-store");

  const result = await refreshZaloToken();

  const success = [
    "REFRESHED",
    "NOT_DUE"
  ].includes(result.status);

  return res.status(success ? 200 : 409).json({
    success,
    status: result.status
  });
});

router.get("/oa-status", verifyAdmin, requireOaSuperAdmin, async (req, res) => {
  res.set("Cache-Control", "no-store");

  const health = await getOaRuntime().health();

  return res.json({
    success: true,
    data: health
  });
});

// POST /api/zalo/oa-webhook
router.post("/oa-webhook", async (req, res) => {
  try {
    const body = req.body || {};
    console.log(
      "[ZALO OA WEBHOOK] received",
      {
        event_name:
          body.event_name || null,
        app_id:
          body.app_id || null,
        has_sender:
          Boolean(body.sender),
        has_recipient:
          Boolean(body.recipient),
      }
    );
    const redis = require("../services/infrastructure/cache/redisClient");
    await redis.setex("zalo:last_webhook", 3600, JSON.stringify(body));
    res.status(200).json({ success: true });
  } catch(err) {
    console.error("[ZALO OA WEBHOOK] Error:", err.message);
    res.status(200).json({ success: true }); // Luôn trả 200 để Zalo không retry
  }
});

// GET /api/zalo/last-webhook
router.get("/last-webhook", verifyAdmin, async (req, res) => {
  try {
    const redis = require("../services/infrastructure/cache/redisClient");
    const data = await redis.get("zalo:last_webhook");
    res.json({ data: data ? JSON.parse(data) : null });
  } catch(err) {
    res.json({ data: null });
  }
});

module.exports = router;
module.exports.refreshZaloToken = refreshZaloToken;
