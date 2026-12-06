"use strict";

const INTERVAL_MS = 5 * 60 * 1000;
const INITIAL_DELAY_MS = 30 * 1000;

function createOaScheduler({
  authority,
  onResult = () => {},
  timers = {
    setTimeout,
    clearTimeout
  }
}) {
  if (
    !authority
    || typeof authority.refreshIfDue !== "function"
  ) {
    throw new Error("OA_SCHEDULER_AUTHORITY_REQUIRED");
  }

  let running = false;
  let generation = 0;
  let handle = null;
  let active = null;

  async function tick() {
    if (active) {
      return { status: "LOCAL_TICK_BUSY" };
    }

    const task = Promise.resolve().then(async () => {
      let result;

      try {
        result = await authority.refreshIfDue();
      } catch {
        result = { status: "AUTHORITY_UNAVAILABLE" };
      }

      const allowedStatuses = new Set([
        "REFRESHED",
        "NOT_DUE",
        "HOLD",
        "HOLD_UNCONFIRMED",
        "IN_FLIGHT",
        "STORE_UNAVAILABLE",
        "CLAIM_DENIED",
        "CONFIG_MISSING",
        "RECONNECT_REQUIRED",
        "ATTEMPT_REPLAY",
        "AUTHORITY_UNAVAILABLE"
      ]);

      const allowedReasons = new Set([
        "INVALID_CLAIM",
        "PROVIDER_OUTCOME_UNKNOWN",
        "PROVIDER_REJECTED_OR_UNCONFIRMED",
        "INVALID_PROVIDER_RESPONSE",
        "INVALID_EXPIRY",
        "OA_IDENTITY_UNCONFIRMED",
        "OA_IDENTITY_MISMATCH",
        "TOKEN_EXPIRED_BEFORE_COMMIT",
        "CREDENTIAL_COMMIT_UNCONFIRMED"
      ]);

      const safe = {
        status: allowedStatuses.has(result?.status)
          ? result.status
          : "AUTHORITY_UNAVAILABLE"
      };

      if (allowedReasons.has(result?.reason)) {
        safe.reason = result.reason;
      }

      if (Number.isSafeInteger(result?.version)) {
        safe.version = result.version;
      }

      if (Number.isSafeInteger(result?.expiresAt)) {
        safe.expiresAt = result.expiresAt;
      }

      try {
        await onResult(safe);
      } catch {
        // Reporting failure must never cause
        // a repeated provider refresh.
      }

      return safe;
    });

    active = task;

    try {
      return await task;
    } finally {
      if (active === task) {
        active = null;
      }
    }
  }

  function schedule(delay, currentGeneration) {
    if (!running || generation !== currentGeneration) {
      return;
    }

    handle = timers.setTimeout(async () => {
      if (!running || generation !== currentGeneration) {
        return;
      }

      handle = null;

      try {
        await tick();
      } finally {
        schedule(INTERVAL_MS, currentGeneration);
      }
    }, delay);
  }

  function start() {
    if (running) {
      return false;
    }

    running = true;
    generation++;

    schedule(INITIAL_DELAY_MS, generation);

    return true;
  }

  async function stop() {
    running = false;
    generation++;

    if (handle !== null) {
      timers.clearTimeout(handle);
      handle = null;
    }

    if (active) {
      await active;
    }
  }

  return {
    start,
    stop,
    tick,
    isRunning: () => running
  };
}

module.exports = {
  createOaScheduler,
  INTERVAL_MS,
  INITIAL_DELAY_MS
};
