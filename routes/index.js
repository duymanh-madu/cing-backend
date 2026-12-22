const express =
  require("express");

const customerMultiplayerGate = require("../middlewares/customerMultiplayerGate");
const router =
  express.Router();

router.use("/admin/kds", require("./kdsProductionOperationsRoutesV1"));

  const crmSyncRoutes = require("./crmSyncRoutes");
router.use('/admin/plaza',require('./adminPlazaRoutesV7'));
router.use('/plaza/social', require('./plazaSocialRoutesV16'));
router.use("/crm", crmSyncRoutes);

/**
 * =====================================================
 * PUBLIC APIs
 * =====================================================
 */

router.use(
  "/game/rewards",
  require("./gameRewardsRoutes")
);

router.use("/obs", require("./observability"));

router.use(
  "/admin/governance",
  require("./adminGovernanceRoutes")
);

router.use(
  "/admin/system",
  require("./adminSystemRoutes")
);

router.use(
  "/admin/payment-telemetry",
  require("./adminPaymentTelemetryRoutes")
);

router.use(
  "/admin/payment-provider",
  require("./adminPaymentProviderRoutes")
);

router.use(
  "/admin/payment-queues",
  require("./adminPaymentQueueRoutes")
);

router.use(
  "/auth",
  require("./authRoutes")
);

router.use(
  "/customer",
  require("./customerRoutes")
);

router.use(
  "/cms",
  require("./cmsRoutes")
);

router.use(
  "/runtime",
  require("./runtimeRoutes")
);

router.use(
  "/profile",
  require("./profileRoutes")
);

router.use(
  "/member",
  require("./memberRoutes")
);

router.use(
  "/menu",
  require("./menuRoutes")
);

router.use(
  "/voucher",
  require("./voucherRoutes")
);

/*
 * CING_GAME_ECONOMY_V2_DEFAULT_OFF_MOUNT
 *
 * Authenticated Economy V2 endpoints.
 * Every route retains its own default-OFF gate.
 * This mount does not activate any financial feature.
 */
router.use(
  "/game/economy-v2",
  require("./cingGameEconomyV2Routes")
    .createCingGameEconomyV2Router({
      authMiddleware:
        require("../middlewares/authMiddleware"),
    })
);

router.use(
  "/game",
  require("./gameRoutes")
);

router.use(
  "/game/cing-block-puzzle",
  require("./cingBlockPuzzleRoutes")
);

router.use(
  "/game/offline-revival",
  require("./cingOfflineReviveRoutes")
);

router.use(
  "/game/cing-piu-piu",
  customerMultiplayerGate,
  require("./cingArtilleryRoutes")
);

router.use(
  "/levels",
  require("./levelRoutes")
);

router.use(
  "/leaderboard",
  require("./leaderboardRoutes")
);
router.use(
  "/membership",
  require("./membershipRoutes")
);
router.use(
  "/points",
  require("./pointsRoutes")
);
router.use(
  "/missions",
  require("./dailyMissionRoutes")
);
router.use(
  "/admin/auth",
  require("./adminAuthRoutes")
);
router.use(
  "/admin/missions",
  require("./adminMissionRoutes")
);


/**
 * =====================================================
 * COMMERCE APIs
 * =====================================================
 */

router.use(
  "/checkout",
  require("./checkoutRoutes")
);

router.use(
  "/orders",
  require("./orderRoutes")
);

router.use(
  "/shipping",
  require("./shippingRoutes")
);

router.use(
  "/payments",
  require("./paymentRoutes")
);

// Dedicated payOS endpoints. Existing Wallet and checkout routers remain unchanged.
router.use(require("./walletPayos/mount"));

router.use(
  "/wallet",
  require("./walletRoutes")
);

router.use(
  "/ipos/epayment/cing-wallet",
  require("./iposCingWalletEpaymentRoutes")
);



router.use(
  "/payment/webhook",
  require("./paymentWebhookRoutes")
);

router.use(
  "/order-status",
  require("./orderStatusRoutes")
);

router.use(
  "/delivery-tracking",
  require("./deliveryTrackingRoutes")
);

/**
 * =====================================================
 * NOTIFICATION APIs
 * =====================================================
 */

router.use(
  "/notifications",
  require("./notificationRoutes")
);

/**
 * =====================================================
 * CAMPAIGN APIs
 * =====================================================
 */

router.use(
  "/campaign",
  require("./campaignRoutes")
);

/**
 * =====================================================
 * STORAGE APIs
 * =====================================================
 */

router.use(
  "/upload",
  require("./uploadRoutes")
);

/**
 * =====================================================
 * APP SYSTEM APIs
 * =====================================================
 */

router.use(
  "/app",
  require("./appRoutes")
);

router.use(
  "/app-config",
  require("./appConfigRoutes")
);

/**
 * =====================================================
 * ADMIN APIs
 * =====================================================
 */

router.use(
  "/admin",
  require("./adminRoutes")
);

router.use(
  "/admin/realtime",
  require("./adminRealtimeRoutes")
);

router.use(
  "/admin/analytics",
  require("./adminAnalyticsRoutes")
);

router.use(
  "/admin/controls",
  require("./adminControlRoutes")
);

router.use(
  "/admin/roles",
  require("./adminRoleRoutes")
);

router.use(
  "/admin/payments",
  require("./adminPaymentRoutes")
);

router.use(
  "/admin/wallet/pos",
  require("./adminWalletPosRoutes")
);

router.use(
  "/admin/wallet",
  require("./adminWalletRoutes")
);

router.use(
  "/admin/payment-failures",
  require("./adminPaymentFailureRoutes")
);

router.use(
  "/admin/payment-audit",
  require("./adminPaymentAuditRoutes")
);

/**
 * =====================================================
 * WEBHOOK APIs
 * =====================================================
 */

router.use(
  "/integrations/webhook/ipos",
  require("./iposWebhookRoutes")
);

/**
 * =====================================================
 * INTERNAL APIs
 * =====================================================
 */

router.use(
  "/internal",
  require("./internalRoutes")
);

router.use(
  "/internal/payment",
  require("./internalPaymentRoutes")
);

/**
 * =====================================================
 * CRM APIs
 * =====================================================
 */

router.use(
  "/crm",
  require("./crmRoutes")
);

/**
 * =====================================================
 * AUTOMATION APIs
 * =====================================================
 */

router.use(
  "/automation",
  require("./automationRoutes")
);

router.use(
  "/activation",
  require("./activationRoutes")
);

/**
 * =====================================================
 * EXPORTS
 * =====================================================
 */

router.use("/profile-update", require("./profileUpdateRoutes"));

router.use("/zalo", require("./zaloOaRoutes"));

router.use("/game/chess", customerMultiplayerGate, require("./chessRoutes"));

router.use("/admin/monitor", require("./adminMonitorRoutes"));
router.use("/admin/payment-dashboard", require("./adminPaymentDashboardRoutes"));
router.use("/admin/orders", require("./adminOrderRoutes"));
router.use("/admin/delivery", require("./adminDeliveryRoutes"));
router.use("/shipper", require("./shipperPortalRoutes"));

module.exports =
  router;
