"use strict";

const {
  getRuntime
} = require("./authority-v2/zaloOaRuntimeV2.cjs");

const {
  createOaScheduler,
  INTERVAL_MS
} = require("./authority-v2/zaloOaSchedulerV2.cjs");

const {
  registerScheduler,
  markSchedulerStarted,
  markSchedulerSuccess,
  markSchedulerError
} = require("../scheduler/schedulerHealthService");

const KEY = "zalo_oa_token_refresh";

let worker;

function startZaloTokenRefreshWorker() {
  if (worker) {
    return false;
  }

  const runtime = getRuntime();

  if (
    !runtime.enabled()
    || process.env.CING_ZALO_OA_REFRESH_ENABLED !== "true"
  ) {
    console.log("[ZALO TOKEN V2] disabled");
    return false;
  }

  registerScheduler({
    key: KEY,
    name: "Zalo OA Token Refresh V2",
    interval_ms: INTERVAL_MS,
    type: "worker"
  });

  worker = createOaScheduler({
    authority: {
      refreshIfDue: async () => {
        markSchedulerStarted(KEY);
        return runtime.refreshIfDue();
      }
    },

    onResult(result) {
      if (
        result.status === "REFRESHED"
        || result.status === "NOT_DUE"
      ) {
        markSchedulerSuccess(KEY, result);
      } else {
        markSchedulerError(KEY, result.status);
      }

      console.log("[ZALO TOKEN V2]", result.status);
    }
  });

  worker.start();

  return true;
}

async function stopZaloTokenRefreshWorker() {
  if (worker) {
    await worker.stop();
    worker = null;
  }
}

module.exports = {
  startZaloTokenRefreshWorker,
  stopZaloTokenRefreshWorker
};
