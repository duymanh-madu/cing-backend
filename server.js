console.log("[BOOT] cing-backend server.js starting", new Date().toISOString());
require("dotenv").config();

const http =
  require("http");

/**
 * =====================================================
 * BOOTSTRAP
 * =====================================================
 */

const {
  createApp,
} = require(
  "./bootstrap/appBootstrap"
);

const {
  initializeSocket,
} = require(
  "./bootstrap/socketBootstrap"
);

const {
  initializeWorkers,
} = require(
  "./bootstrap/workerBootstrap"
);

const {
  startupValidation,
} = require(
  "./bootstrap/startupValidation"
);

const {
  registerEvents,
} = require(
  "./core/events/registerEvents"
);

const logger =
  require(
    "./services/loggerService"
  );


const {
  validateEnv,
} = require(
  "./config/envValidator"
);

/**
 * =====================================================
 * ROUTES
 * =====================================================
 */


/**
 * =====================================================
 * APP
 * =====================================================
 */

const app = createApp();
const {createWalletPayosLifecycle} = require("./routes/walletPayos/runtimeLifecycle.cjs");
const walletLifecycle = createWalletPayosLifecycle({
  app,
  onError: code => logger.error(code)
});
// No environment override until durable identity and database grants are approved.
const {createFinancialRuntimeBootstrap} = require("./implementation/payosV1/financialRuntimeBootstrap.cjs");
const financialRuntime = createFinancialRuntimeBootstrap({
  walletLifecycle
});


// Zalo OA domain verification — file phải accessible ở ROOT path
app.get("/zalo_verifierIDxcEwgkGZ9UWiaqjOWJ5sBsjpMEW69YCZOt.html", (req, res) => {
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

/**
 * =====================================================
 * API PREFIX
 * =====================================================
 */

const API_PREFIX =
  "/api";

/**
 * =====================================================
 * API ROUTES
 * =====================================================
 */

/**
 * =====================================================
 * ROOT
 * =====================================================
 */

app.get(
  "/",
  (
    req,
    res
  ) => {

    return res.json({

      success: true,

      app:
        "CING HU TANG BACKEND",

      realtime: true,

      websocket: true,

      payment: true,

      ipos: true,

      environment:
        process.env.NODE_ENV,

      timestamp:
        Date.now(),

    });

  }
);

/**
 * =====================================================
 * HEALTHCHECK
 * =====================================================
 */

app.get(
  "/health",
  (
    req,
    res
  ) => {

    return res.json({

      success: true,

      realtime: true,

      websocket: true,

      payment: true,

      walletPayos: walletLifecycle.snapshot(),
      uptime:
        process.uptime(),

      environment:
        process.env.NODE_ENV,

      memory: {

        rss:
          process.memoryUsage()
            .rss,

        heapUsed:
          process.memoryUsage()
            .heapUsed,

      },

      timestamp:
        Date.now(),

    });

  }
);

/**
 * =====================================================
 * PAYMENT HEALTH
 * =====================================================
 */


/**
 * =====================================================
 * 404 HANDLER
 * =====================================================
 */

/**
 * =====================================================
 * HTTP SERVER
 * =====================================================
 */

const server =
  http.createServer(
    app
  );

/**
 * =====================================================
 * SERVER TIMEOUTS
 * =====================================================
 */

server.keepAliveTimeout =
  65000;

server.headersTimeout =
  66000;

server.requestTimeout =
  120000;

/**
 * =====================================================
 * PORT
 * =====================================================
 */

const PORT =
  process.env.PORT ||
  5050;

/**
 * =====================================================
 * SHUTDOWN STATE
 * =====================================================
 */

let isShuttingDown =
  false;

/**
 * =====================================================
 * SOCKET INSTANCE
 * =====================================================
 */

let ioInstance =
  null;

/**
 * =====================================================
 * START SERVER
 * =====================================================
 */

async function startServer() {

  try {

    /**
     * ============================================
     * STARTUP VALIDATION
     * ============================================
     */

    await startupValidation();

    validateEnv();

    // Default OFF. No environment-based release authorization.
    await financialRuntime.prepare();

    logger.info(
      "Startup validation completed"
    );

    /**
     * ============================================
     * SOCKET BOOT
     * ============================================
     */

    ioInstance =
      initializeSocket({

        app,

        server,

      });

    if (
      !ioInstance
    ) {

      throw new Error(
        "Socket initialization failed"
      );

    }

    logger.info(
      "Socket initialized"
    );
    
    // Track online users
    global.onlineUsers = new Map(); // userId → { socketId, connectedAt, name, avatar }
    
    ioInstance.on('connection', (socket) => {
      socket.on('user:online', ({ userId, name, avatar }) => {
        if (!userId) return;
        global.onlineUsers.set(String(userId), {
          socketId: socket.id,
          userId: String(userId),
          name, avatar,
          connectedAt: new Date().toISOString(),
          lastSeen: new Date().toISOString(),
        });
        // Update lastSeen trong DB
        require('./supabase').from('players')
          .update({ last_seen_at: new Date().toISOString(), is_online: true })
          .eq('user_id', String(userId)).then(()=>{}).catch(()=>{});
      });
      
      // Tự động track user:online từ heartbeat
      // Join room member:phone để nhận notification cá nhân
      socket.on('member:connect', ({ member_id }) => {
        if (!member_id) return;
        const room = `member:${member_id}`;
        socket.join(room);
        console.log(`[SOCKET] ${socket.id} joined room ${room}`);
      });

      socket.on('runtime:heartbeat', ({ userId, timestamp }) => {
        if (!userId) return;
        const existing = global.onlineUsers.get(String(userId));
        if (existing) {
          existing.lastSeen = new Date().toISOString();
          global.onlineUsers.set(String(userId), existing);
        }
      });

      // Community chat qua main namespace
      socket.on('community:join', async ({ userId, name, avatar, tierKey, charmBadgeKey }) => {
        if (!userId) return;
        // Lấy charm_points từ DB
        let charmPoints = 0;
        try {
          const { data } = await supabase.from('players').select('charm_points').eq('user_id', userId).single();
          charmPoints = Number(data?.charm_points || 0);
        } catch(e) {}
        socket.data = { ...socket.data, communityUserId: userId, communityName: name, communityAvatar: avatar, communityTierKey: tierKey, communityCharmBadgeKey: charmBadgeKey, charmPoints };
        socket.broadcast.emit('community:user_joined', { userId, name, avatar, tierKey, charmBadgeKey, charmPoints });
        // Danh sách user online
        const users = [];
        for (const [, s] of ioInstance.sockets.sockets) {
          if (s.data?.communityUserId) users.push({
            userId: s.data.communityUserId, name: s.data.communityName,
            avatar: s.data.communityAvatar, tierKey: s.data.communityTierKey,
            charmBadgeKey: s.data.communityCharmBadgeKey || null,
            charmPoints: s.data.charmPoints || 0,
          });
        }
        socket.emit('community:users', users);
        try {
          const rc = require('./services/infrastructure/cache/redisClient');
          const history = await rc.lrange('community:chat:history', 0, 49);
          socket.emit('community:history', history.map(m => JSON.parse(m)).reverse());
        } catch(e) {}
      });

      socket.on('community:chat', async ({ userId, name, avatar, message, tierKey, charmBadgeKey }) => {
        if (!message?.trim()) return;
        // Lấy charm_points realtime
        let charmPoints = socket.data?.charmPoints || 0;
        try {
          const { data } = await supabase.from('players').select('charm_points').eq('user_id', userId).maybeSingle();
          charmPoints = Number(data?.charm_points || 0);
          socket.data.charmPoints = charmPoints;
        } catch(e) {}
        const msg = { userId, name, avatar, message: message.trim().slice(0,200), timestamp: Date.now(), tierKey, charmBadgeKey: charmBadgeKey || socket.data?.communityCharmBadgeKey || null, charmPoints };
        ioInstance.emit('community:chat', msg);
        try {
          const rc = require('./services/infrastructure/cache/redisClient');
          await rc.lpush('community:chat:history', JSON.stringify(msg));
          await rc.ltrim('community:chat:history', 0, 99);
          await rc.expire('community:chat:history', 86400);
        } catch(e) {}
      });

      // Chess gift notify — broadcast cho opponent qua Railway socket
      socket.on('chess:gift_notify', ({ toUserId, fromUserId, giftIcon, giftName, charm }) => {
        for (const [, s] of ioInstance.sockets.sockets) {
          if (s.data?.communityUserId === toUserId || s.data?.userId === toUserId) {
            s.emit('chess:tip_received', { fromUserId, toUserId, giftIcon, giftName, charm, fromMe: false });
            break;
          }
        }
      });

      socket.on('community:voice_start', ({ userId }) => {
        socket.broadcast.emit('community:voice_start', { userId });
      });

      socket.on('community:voice_end', ({ userId }) => {
        socket.broadcast.emit('community:voice_end', { userId });
      });

      socket.on('community:signal', ({ userId, signal }) => {
        socket.broadcast.emit('community:signal', { userId, signal });
      });

      // Track page hiện tại của user
      socket.on('user:page', ({ userId, page, action }) => {
        if (!userId) return;
        const u = global.onlineUsers.get(String(userId));
        if (u) {
          u.currentPage = page || '';
          u.currentAction = action || '';
          u.lastActivity = new Date().toISOString();
          global.onlineUsers.set(String(userId), u);
        }
      });

      // Track game hiện tại của user
      socket.on('user:game', ({ userId, game, action }) => {
        if (!userId) return;
        const u = global.onlineUsers.get(String(userId));
        if (u) {
          if (action === 'start') {
            u.currentGame = game || '';
            u.gameStartedAt = new Date().toISOString();
          } else if (action === 'stop') {
            u.currentGame = '';
            u.gameStartedAt = null;
          }
          u.lastActivity = new Date().toISOString();
          global.onlineUsers.set(String(userId), u);
        }
      });

      socket.on('disconnect', () => {
        for (const [uid, u] of global.onlineUsers.entries()) {
          if (u.socketId === socket.id) {
            global.onlineUsers.delete(uid);
            require('./supabase').from('players')
              .update({ last_seen_at: new Date().toISOString(), is_online: false })
              .eq('user_id', uid).then(()=>{}).catch(()=>{});
            break;
          }
        }
      });
    });
    app.set('io', ioInstance);
    global._ioInstance = ioInstance;

  // Redis subscriber — lắng nghe spending update → check top1 ngay
  try {
    const redisClient = require('./services/infrastructure/cache/redisClient');
    const sub = redisClient.duplicate();
    await sub.connect().catch(()=>{});
    await sub.subscribe('leaderboard:spending_updated', async (msg) => {
      try {
        const { checkAndNotifyTop1Changes } = require('./services/leaderboardResetService');
        await checkAndNotifyTop1Changes(ioInstance);
      } catch(e) { console.warn('[TOP1 SUB]', e.message); }
    }).catch(()=>{});
    console.log('[REDIS] Subscribed to leaderboard:spending_updated');
  } catch(e) {
    console.warn('[REDIS SUB] Failed:', e.message);
  }

    // Weekly leaderboard reset cron - mỗi thứ 2 00:00 VN
    try {
      const { scheduleWeeklyReset, checkAndNotifyTop1Changes } = require('./services/leaderboardResetService');
      scheduleWeeklyReset(ioInstance);
      console.log('[CRON] Weekly leaderboard reset scheduled');

      // CRM sync 30p đã bỏ — dùng webhook iPOS realtime + daily cron 23h20 thay thế
    console.log('[CRON] Top1 change detector: event-driven mode');
    } catch(e) { console.error('[CRON] Schedule failed:', e.message); }

    // Snake game removed

    /**
     * ============================================
     * COMMUNITY CHAT NAMESPACE
     * ============================================
     */
    const communityNs = ioInstance.of('/community');
    let voiceSpeaker = null;

    communityNs.on('connection', (socket) => {
      socket.on('community:join', async ({ userId, name, avatar }) => {
        if (!userId) return;
        socket.data = { userId, name, avatar };
        socket.broadcast.emit('community:user_joined', { userId, name, avatar });
        const users = [...communityNs.sockets.values()].map(s => s.data).filter(d => d?.userId);
        socket.emit('community:users', users);
        if (voiceSpeaker) socket.emit('community:voice_start', { userId: voiceSpeaker });
        // Load lịch sử chat từ Redis
        try {
          const redisClient = require('./services/infrastructure/cache/redisClient');
          const history = await redisClient.lrange('community:chat:history', 0, 49);
          const messages = history.map(m => JSON.parse(m)).reverse();
          socket.emit('community:history', messages);
        } catch(e) { console.warn('[COMMUNITY] Redis history error:', e.message); }
      });

      socket.on('community:chat', async ({ userId, name, avatar, message }) => {
        if (!message?.trim()) return;
        const msg = { userId, name, avatar, message: message.trim().slice(0,200), timestamp: Date.now() };
        communityNs.emit('community:chat', msg);
        // Lưu vào Redis — giữ 100 tin nhắn gần nhất, TTL 24h
        try {
          const redisClient = require('./services/infrastructure/cache/redisClient');
          await redisClient.lpush('community:chat:history', JSON.stringify(msg));
          await redisClient.ltrim('community:chat:history', 0, 99);
          await redisClient.expire('community:chat:history', 86400); // 24h
        } catch(e) { console.warn('[COMMUNITY] Redis save error:', e.message); }
      });

      // Chess gift notify — broadcast cho opponent qua Railway socket
      socket.on('chess:gift_notify', ({ toUserId, fromUserId, giftIcon, giftName, charm }) => {
        for (const [, s] of ioInstance.sockets.sockets) {
          if (s.data?.communityUserId === toUserId || s.data?.userId === toUserId) {
            s.emit('chess:tip_received', { fromUserId, toUserId, giftIcon, giftName, charm, fromMe: false });
            break;
          }
        }
      });

      socket.on('community:voice_start', ({ userId }) => {
        if (voiceSpeaker && voiceSpeaker !== userId) return;
        voiceSpeaker = userId;
        communityNs.emit('community:voice_start', { userId });
      });

      socket.on('community:signal', ({ userId, signal }) => {
        socket.broadcast.emit('community:signal', { userId, signal });
      });

      socket.on('community:voice_end', ({ userId }) => {
        if (voiceSpeaker === userId) {
          voiceSpeaker = null;
          communityNs.emit('community:voice_end', { userId });
        }
      });

      socket.on('disconnect', () => {
        const { userId } = socket.data || {};
        if (!userId) return;
        communityNs.emit('community:user_left', { userId });
        if (voiceSpeaker === userId) {
          voiceSpeaker = null;
          communityNs.emit('community:voice_end', { userId });
        }
      });
    });

    /**
     * ============================================
     * EVENT BUS
     * ============================================
     */

    registerEvents();

    logger.info(
      "Events registered"
    );

    /**
     * ============================================
     * WORKERS
     * ============================================
     */

    await initializeWorkers();

    logger.info(
      "Workers initialized"
    );

    /**
     * ============================================
     * HTTP SERVER
     * ============================================
     */

    server.listen(
      PORT,
      () => {

        logger.info(
          "Server booted successfully",
          {

            port:
              PORT,

            environment:
              process.env.NODE_ENV,

            realtime:
              true,

            websocket:
              true,

            payment:
              true,

            pid:
              process.pid,

          }
        );

        console.log(
          `🚀 Backend running on http://localhost:${PORT}`
        );

        console.log(
          `💳 Payment API: http://localhost:${PORT}/api/payment/test`
        );

        console.log(
          `❤️ Healthcheck: http://localhost:${PORT}/health`
        );

      }
    );

  } catch (
    error
  ) {

    logger.error(
      "startup error",
      {

        message:
          error.message,

        stack:
          error.stack,

      }
    );

    console.log(
      "❌ STARTUP FAILED:",
      error.message
    );

    process.exit(1);

  }

}

/**
 * =====================================================
 * PROCESS ERRORS
 * =====================================================
 */

process.on(
  "unhandledRejection",
  (
    reason
  ) => {

    logger.error(
      "UNHANDLED REJECTION",
      {
        reason,
      }
    );

    console.log(
      "❌ UNHANDLED REJECTION:",
      reason
    );

  }
);

process.on(
  "uncaughtException",
  (
    error
  ) => {

    logger.error(
      "UNCAUGHT EXCEPTION",
      {

        message:
          error.message,

        stack:
          error.stack,

      }
    );

    console.log(
      "❌ UNCAUGHT EXCEPTION:",
      error.message
    );

  }
);

/**
 * =====================================================
 * SHUTDOWN
 * =====================================================
 */

async function shutdown(
  signal
) {

  try {

    if (
      isShuttingDown
    ) {

      return;

    }

    isShuttingDown =
      true;

    // Stop scheduling new OA refresh attempts.
    // Existing unresolved attempts remain durable.
    let oaDrain;

    try {
      const {
        stopZaloTokenRefreshWorker
      } = require("./services/zalo/zaloTokenRefreshWorker");

      oaDrain = Promise.resolve(
        stopZaloTokenRefreshWorker()
      ).catch(() => {
        logger.error("OA worker drain failed");
        return false;
      });

    } catch {
      logger.error("OA worker stop unavailable");
      oaDrain = Promise.resolve(false);
    }

    try {
      const {
        stopCingArtilleryShotExecutionProcessorWorker,
      } = require(
        "./services/games/cingArtillery/workers/cingArtilleryShotExecutionProcessorWorker"
      );

      stopCingArtilleryShotExecutionProcessorWorker();
    } catch (error) {
      logger.error(
        "Cing Artillery shot processor stop failed",
        {
          message:
            error.message,
        }
      );
    }

    logger.info(
      "Graceful shutdown started",
      {
        signal,
      }
    );

    console.log(
      `🛑 Shutdown signal: ${signal}`
    );

    /**
     * ============================================
     * SOCKET CLOSE
     * ============================================
     */

    if (
      ioInstance
    ) {

      ioInstance.close();

      logger.info(
        "Socket server closed"
      );

    }

    /**
     * ============================================
     * HTTP CLOSE
     * ============================================
     */

    walletLifecycle.pauseIntake();
    server.close(
      async () => {

        try {
          await financialRuntime.close();
        } catch {
          logger.error("WALLET_DRAIN_FAILED");
          return; // Existing forced shutdown deadline still applies.
        }
        await oaDrain;

        logger.info(
          "HTTP server closed"
        );

        console.log(
          "✅ Server shutdown complete"
        );

        process.exit(0);

      }
    );

    /**
     * ============================================
     * FORCE EXIT
     * ============================================
     */

    setTimeout(
      () => {

        logger.error(
          "Forced shutdown timeout"
        );

        console.log(
          "❌ Forced shutdown"
        );

        process.exit(1);

      },
      120000
    );

  } catch (
    error
  ) {

    logger.error(
      "shutdown error",
      {

        message:
          error.message,

        stack:
          error.stack,

      }
    );

    console.log(
      "❌ Shutdown error:",
      error.message
    );

    process.exit(1);

  }

}

/**
 * =====================================================
 * SIGNALS
 * =====================================================
 */

process.on(
  "SIGINT",
  () =>
    shutdown(
      "SIGINT"
    )
);

process.on(
  "SIGTERM",
  () =>
    shutdown(
      "SIGTERM"
    )
);

/**
 * =====================================================
 * BOOT
 * =====================================================
 */

/**
 * =====================================================
 * 404 HANDLER
 * =====================================================
 */

app.use(
  (
    req,
    res
  ) => {

    return res
      .status(404)
      .json({

        success: false,

        code:
          "ROUTE_NOT_FOUND",

        message:
          "API route not found",

      });

  }
);

startServer();

/**
 * =====================================================
 * CRM SYNC RECOVERY WORKER
 * Lightweight queue worker — not full CRM sync.
 * =====================================================
 */
try {
  const { startCrmSyncRecoveryWorker } = require("./services/crm/crmSyncRecoveryWorker");
  startCrmSyncRecoveryWorker();
} catch (e) {
  console.warn("[CRM RECOVERY] worker start failed:", e.message);
}


/**
 * =====================================================
 * IPOS SYNC RECOVERY WORKER
 * Lightweight retry worker — only failed iPOS orders.
 * =====================================================
 */
try {
  const { startIposSyncRecoveryWorker } = require("./services/ipos/iposSyncRecoveryWorker");
  startIposSyncRecoveryWorker();
} catch (e) {
  console.warn("[IPOS RECOVERY] worker start failed:", e.message);
}


/**
 * =====================================================
 * NATIONAL DAY REWARD IPOS SYNC WORKER
 * Durable retry for campaign loyalty-point mirroring.
 * =====================================================
 */
try {
  const {
    startNationalDayRewardIposSyncWorker,
  } = require(
    "./services/campaign/nationalDayRewardIposSyncWorker"
  );

  startNationalDayRewardIposSyncWorker();
} catch (e) {
  console.warn(
    "[CAMPAIGN IPOS SYNC] worker start failed:",
    e.message
  );
}


/**
 * =====================================================
 * PENDING REWARD IPOS SYNC WORKER
 * Durable retry for ordinary / leaderboard rewards.
 * =====================================================
 */
try {
  const {
    startPendingRewardIposSyncWorker,
  } = require(
    "./services/rewards/pendingRewardIposSyncWorker"
  );

  startPendingRewardIposSyncWorker();
} catch (e) {
  console.warn(
    "[PENDING REWARD IPOS SYNC] worker start failed:",
    e.message
  );
}


/**
 * =====================================================
 * DAILY CHALLENGE IPOS SYNC WORKER
 * Durable retry for daily-challenge loyalty reward.
 * =====================================================
 */
try {
  const {
    startDailyChallengeIposSyncWorker,
  } = require(
    "./services/rewards/dailyChallengeIposSyncWorker"
  );

  startDailyChallengeIposSyncWorker();
} catch (e) {
  console.warn(
    "[DAILY CHALLENGE IPOS SYNC] worker start failed:",
    e.message
  );
}


/**
 * =====================================================
 * CING BLOCK PUZZLE CONTINUE IPOS SYNC WORKER
 * Durable retry for gameplay Continue point deductions.
 * =====================================================
 */
try {
  const {
    startCingBlockPuzzleContinueIposSyncWorker,
  } = require(
    "./services/games/cingBlockPuzzle/workers/cingBlockPuzzleContinueIposSyncWorker"
  );

  startCingBlockPuzzleContinueIposSyncWorker();
} catch (e) {
  console.warn(
    "[BLOCK PUZZLE CONTINUE IPOS] worker start failed:",
    e.message
  );
}

  try {
    const {
      startCommercePointRedemptionIposSyncWorker,
    } = require(
      "./services/payment/commercePointRedemptionIposSyncWorker"
    );

    startCommercePointRedemptionIposSyncWorker();

    console.log(
      "[COMMERCE POINT REDEMPTION IPOS SYNC] Worker started"
    );
  } catch (error) {
    console.warn(
      "[COMMERCE POINT REDEMPTION IPOS SYNC] Worker bootstrap failed:",
      error.message
    );
  }



/*
 * CING_GAME_GIFT_IPOS_BOOTSTRAP_V1
 *
 * No import and no scheduler when flag is OFF.
 * Gift financial RPC permissions are unchanged.
 */
if (
  process.env
    .CING_GAME_GIFT_IPOS_SYNC_WORKER_ENABLED ===
    "true"
) {
  try {
    const {
      startCingGameGiftIposSyncWorker,
    } = require(
      "./services/games/revival/cingGameGiftIposSyncWorker"
    );

    startCingGameGiftIposSyncWorker();
  } catch (error) {
    console.warn(
      "[CING GIFT IPOS] worker bootstrap failed"
    );
  }
}

/* Points delivery has its own explicit OFF-by-default bootstrap. */
if (process.env.CING_POINTS_REVIVE_IPOS_SYNC_WORKER_ENABLED === "true") {
  try {
    const { startCingPointsReviveIposSyncWorker } = require(
      "./services/games/revival/cingPointsReviveIposScheduler"
    );
    startCingPointsReviveIposSyncWorker();
  } catch (_error) {
    console.warn("[CING REVIVE POINTS IPOS] worker bootstrap failed");
  }
}

/**
 * =====================================================
 * CING BLOCK PUZZLE SUBMIT TOP1 WORKER
 * Durable post-commit leaderboard notification.
 * =====================================================
 */
try {
  const {
    startCingBlockPuzzleSubmitTop1Worker,
  } = require(
    "./services/games/cingBlockPuzzle/workers/cingBlockPuzzleSubmitTop1Worker"
  );

  startCingBlockPuzzleSubmitTop1Worker();
} catch (e) {
  console.warn(
    "[BLOCK PUZZLE SUBMIT TOP1] worker start failed:",
    e.message
  );
}


/**
 * CING OFFLINE REVIVAL REWARD DELIVERY WORKER
 *
 * Explicit opt-in only.
 * No import or timer when the flag is absent.
 */
if (
  process.env
    .CING_OFFLINE_REVIVE_REWARD_WORKER_ENABLED ===
  "true"
) {
  try {
    const {
      createProductionScheduler,
    } = require(
      "./services/games/revival/workers/cingOfflineReviveRewardDeliveryScheduler"
    );

    const rewardDeliveryScheduler =
      createProductionScheduler();

    rewardDeliveryScheduler.start();

  } catch (error) {
    console.warn(
      "[OFFLINE REVIVAL REWARD DELIVERY] worker start failed:",
      error?.message || error
    );
  }
}

/**
 * CING OFFLINE REVIVAL REWARD NOTIFICATION WORKER
 *
 * Explicit opt-in only.
 * Independent of financial Reward Delivery.
 */
if (
  process.env
    .CING_OFFLINE_REVIVE_REWARD_NOTIFICATION_WORKER_ENABLED ===
  "true"
) {
  try {
    const {
      createProductionScheduler,
    } = require(
      "./services/games/revival/workers/cingOfflineReviveRewardNotificationScheduler"
    );

    const rewardNotificationScheduler =
      createProductionScheduler();

    rewardNotificationScheduler.start();
  } catch (error) {
    console.warn(
      "[OFFLINE REVIVAL REWARD NOTIFICATION] worker start failed:",
      error?.message || error
    );
  }
}

/**
 * =====================================================
 * CING OFFLINE REVIVAL SCORE DELIVERY WORKER
 * Durable post-finalize score side effects.
 *
 * Explicit opt-in only. No import, scheduler registration
 * or timer when the exact enable flag is absent.
 * =====================================================
 */
if (
  process.env
    .CING_OFFLINE_REVIVE_SCORE_DELIVERY_WORKER_ENABLED ===
  "true"
) {
  try {
    const {
      createProductionScheduler,
    } = require(
      "./services/games/revival/workers/cingOfflineReviveScoreDeliveryScheduler"
    );

    const scoreDeliveryScheduler =
      createProductionScheduler();

    scoreDeliveryScheduler.start();

  } catch (error) {
    console.warn(
      "[OFFLINE REVIVAL SCORE DELIVERY] worker start failed:",
      error?.message || error
    );
  }
}

/**
 * =====================================================
 * CING WALLET TOP-UP RECONCILIATION WORKER
 * Durable provider-query recovery for missed MoMo IPN,
 * partial settlement and process/network failure.
 * =====================================================
 */
try {
  const {
    startWalletTopupReconciliationWorker,
  } = require(
    "./services/payment/workers/walletTopupReconciliationWorker"
  );

  startWalletTopupReconciliationWorker();
} catch (e) {
  console.warn(
    "[WALLET TOPUP RECONCILIATION] worker start failed:",
    e.message
  );
}


/**
 * =====================================================
 * TRANSACTION INTEGRITY WORKER
 * Detect paid orders missing CRM/iPOS sync and auto-recover.
 * =====================================================
 */
try {
  const { startTransactionIntegrityWorker } = require("./services/transaction/transactionIntegrityWorker");
  startTransactionIntegrityWorker();
} catch (e) {
  console.warn("[TX INTEGRITY] worker start failed:", e.message);
}

try {
  const {
    startCingWalletPosExpiredSessionReaperWorker,
  } = require("./services/wallet/workers/cingWalletPosExpiredSessionReaperWorker");
  startCingWalletPosExpiredSessionReaperWorker();
} catch (error) {
  console.warn(
    "[CING WALLET POS EXPIRED SESSION REAPER] bootstrap failed:",
    error?.message || error
  );
}

try {
  const { startZaloTokenRefreshWorker } = require("./services/zalo/zaloTokenRefreshWorker");
  startZaloTokenRefreshWorker();
} catch (e) {
  console.warn("[ZALO TOKEN] worker start failed:", e.message);
}

try {
  const { startIposActivityWorker } = require("./services/ipos/iposActivityWorker");
  startIposActivityWorker();
} catch (e) {
  console.warn("[IPOS ACTIVITY] worker start failed:", e.message);
}


/**
 * =====================================================
 * CING ARTILLERY SHOT EXECUTION RECOVERY WORKER
 * Recover expired durable execution leases only.
 * =====================================================
 */
try {
  const {
    startCingArtilleryShotExecutionWorker,
  } = require(
    "./services/games/cingArtillery/workers/cingArtilleryShotExecutionWorker"
  );

  startCingArtilleryShotExecutionWorker();
}


 catch (e) {
  console.warn(
    "[CING ARTILLERY SHOT EXECUTION] worker start failed:",
    e.message
  );
}

/**
 * =====================================================
 * CING ARTILLERY SHOT EXECUTION PROCESSOR WORKER
 * Canonical DB gate controls pending execution claims.
 * =====================================================
 */
try {
  const {
    startCingArtilleryShotExecutionProcessorWorker,
  } = require(
    "./services/games/cingArtillery/workers/cingArtilleryShotExecutionProcessorWorker"
  );

  startCingArtilleryShotExecutionProcessorWorker();
} catch (e) {
  console.warn(
    "[CING ARTILLERY SHOT PROCESSOR] worker start failed:",
    e.message
  );
}


// C03 paid pipeline: default OFF. Separate DB control is also required.
if (process.env.KDS_C03_PAID_WORKER_ENABLED === "true") {
  try {
    const {createC03PaidProductionWorkerV1} = require("./services/kds/cingKdsC03PaidBootstrapV1");
    const kdsPaidWorker = createC03PaidProductionWorkerV1();
    kdsPaidWorker.start();
    process.once("SIGTERM", () => { void kdsPaidWorker.close(); });
    process.once("SIGINT", () => { void kdsPaidWorker.close(); });
  } catch {
    console.warn('{"component":"kds_c03_paid","status":"hold","error_code":"KDS_PAID_BOOTSTRAP_FAILED"}');
  }
}
