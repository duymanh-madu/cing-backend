"use strict";

const {
  boundedRpc
} = require("./boundedOaRpcV2.cjs");

const { randomUUID } = require("node:crypto");

function createDatabaseAdapter({
  supabase,
  uuid = randomUUID
}) {
  if (!supabase || typeof supabase.rpc !== "function") {
    throw new Error("OA_DATABASE_ADAPTER_INVALID");
  }

  async function rpc(name, params) {
    let result;

    try {
      result = await boundedRpc(supabase, name, params);
    } catch {
      throw new Error("OA_DATABASE_RPC_UNAVAILABLE");
    }

    if (
      !result
      || result.error
      || !result.data
      || typeof result.data !== "object"
      || Array.isArray(result.data)
    ) {
      throw new Error("OA_DATABASE_RPC_FAILED");
    }

    return result.data;
  }

  function expiryIso(ms) {
    if (!Number.isSafeInteger(ms)) {
      throw new Error("OA_INVALID_EXPIRY");
    }

    return new Date(ms).toISOString();
  }

  return {
    async claim() {
      const attemptId = uuid();

      const data = await rpc(
        "cing_oa_claim_refresh_v2",
        { p_attempt_id: attemptId }
      );

      if (data.acquired === true) {
        if (data.attemptId !== attemptId) {
          throw new Error("OA_CLAIM_ID_CONFLICT");
        }

        return {
          acquired: true,
          attemptId: data.attemptId,
          version: data.version,
          refreshToken: data.refreshToken
        };
      }

      const allowed = new Set([
        "READY",
        "IN_FLIGHT",
        "HOLD",
        "NOT_DUE",
        "CONFIG_MISSING",
        "RECONNECT_REQUIRED",
        "ATTEMPT_REPLAY"
      ]);

      return {
        acquired: false,
        status: allowed.has(data.status)
          ? data.status
          : "CLAIM_DENIED"
      };
    },

    async hold({ attemptId, version, reason }) {
      const result = await rpc(
        "cing_oa_hold_v2",
        {
          p_attempt_id: attemptId,
          p_version: version,
          p_reason: reason
        }
      );

      return { held: result.held === true };
    },

    async commit(write) {
      const result = await rpc(
        "cing_oa_commit_credentials_v2",
        {
          p_attempt_id: write.attemptId,
          p_expected_version: write.expectedVersion,
          p_access_token: write.accessToken,
          p_refresh_token: write.refreshToken,
          p_expires_at: expiryIso(write.expiresAt),
          p_verified_oa_id: write.expectedOaId
        }
      );

      if (
        result.committed !== true
        || result.version !== write.expectedVersion + 1
      ) {
        throw new Error("OA_COMMIT_UNCONFIRMED");
      }

      return { committed: true };
    },

    async verifyCommitted(write) {
      const result = await rpc(
        "cing_oa_verify_commit_v2",
        {
          p_attempt_id: write.attemptId,
          p_expected_version: write.expectedVersion,
          p_access_token: write.accessToken,
          p_refresh_token: write.refreshToken,
          p_expires_at: expiryIso(write.expiresAt)
        }
      );

      return {
        verified: result.verified === true,
        attemptId: result.attemptId,
        version: result.version
      };
    }
  };
}

module.exports = { createDatabaseAdapter };
