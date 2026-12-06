"use strict";

const {
  boundedRpc
} = require("./boundedOaRpcV2.cjs");

const IN_FLIGHT_CRITICAL_MS = 120000;

const crypto = require("node:crypto");

const {
  createOaAuthority,
  EXPECTED_OA_ID
} = require("./zaloOaAuthorityV2.cjs");

const {
  createDatabaseAdapter
} = require("./zaloOaDatabaseAdapterV2.cjs");

const {
  createProviderAdapter
} = require("./zaloOaProviderAdapterV2.cjs");

function createRuntime({
  supabase,
  http,
  env = process.env,
  clock = Date.now
}) {
  function enabled() {
    return env.CING_ZALO_OA_AUTHORITY_V2_ENABLED === "true";
  }

  function configurationReady() {
    return Boolean(
      env.ZALO_APP_ID
      && env.ZALO_APP_SECRET
      && env.ZALO_APP_ID === env.ZALO_APP_ID.trim()
      && env.ZALO_APP_SECRET === env.ZALO_APP_SECRET.trim()
    );
  }

  function adapters() {
    const store = createDatabaseAdapter({ supabase });

    const provider = createProviderAdapter({
      http,
      appId: env.ZALO_APP_ID,
      secretKey: env.ZALO_APP_SECRET
    });

    return { store, provider };
  }

  async function refreshIfDue() {
    if (
      !enabled()
      || env.CING_ZALO_OA_REFRESH_ENABLED !== "true"
    ) {
      return { status: "DISABLED" };
    }

    if (!configurationReady()) {
      return { status: "CONFIG_MISSING" };
    }

    try {
      const { store, provider } = adapters();

      return await createOaAuthority({
        store,
        provider,
        clock
      }).refreshIfDue();
    } catch {
      return { status: "AUTHORITY_UNAVAILABLE" };
    }
  }

  async function reconnect({ code, verifier, recoveryEvidenceRef = null }) {
    if (!enabled()) {
      return { status: "DISABLED" };
    }

    if (
      !configurationReady()
      || typeof code !== "string"
      || !code.trim()
      || code.length > 8192
      || typeof verifier !== "string"
      || !/^[A-Za-z0-9_-]{43}$/.test(verifier)
    ) {
      return { status: "INVALID_RECONNECT_INPUT" };
    }

    if (
      recoveryEvidenceRef !== null
      && (
        typeof recoveryEvidenceRef !== "string"
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recoveryEvidenceRef)
      )
    ) {
      return { status: "INVALID_RECONNECT_INPUT" };
    }

    let store;
    let provider;

    try {
      ({ store, provider } = adapters());
    } catch {
      return { status: "AUTHORITY_UNAVAILABLE" };
    }

    const attemptId = crypto.randomUUID();

    let claim;

    try {
      const response = await boundedRpc(
        supabase,
        "cing_oa_claim_reconnect_v2",
        {
          p_attempt_id: attemptId,
          p_recovery_evidence_ref: recoveryEvidenceRef
        }
      );

      if (response.error || !response.data) {
        return { status: "STORE_UNAVAILABLE" };
      }

      claim = response.data;
    } catch {
      return { status: "STORE_UNAVAILABLE" };
    }

    if (claim.acquired !== true) {
      const allowed = new Set([
        "IN_FLIGHT",
        "RECOVERY_AUTHORIZATION_REQUIRED",
        "UNEXPECTED_RECOVERY_EVIDENCE",
        "CONFIG_MISSING",
        "ATTEMPT_REPLAY"
      ]);

      return {
        status: allowed.has(claim.status)
          ? claim.status
          : "CLAIM_DENIED"
      };
    }

    if (
      claim.attemptId !== attemptId
      || !Number.isSafeInteger(claim.version)
      || claim.version < 0
    ) {
      return { status: "CLAIM_UNCONFIRMED" };
    }

    async function hold(reason) {
      try {
        const r = await store.hold({
          attemptId,
          version: claim.version,
          reason
        });

        return {
          status: r.held ? "HOLD" : "HOLD_UNCONFIRMED",
          reason
        };
      } catch {
        return { status: "HOLD_UNCONFIRMED", reason };
      }
    }

    let tokenResponse;

    const requestedAt = clock();

    try {
      tokenResponse = await provider.exchangeCode({
        code,
        verifier
      });
    } catch {
      return hold("PROVIDER_OUTCOME_UNKNOWN");
    }

    if (!tokenResponse || tokenResponse.ok !== true) {
      return hold("PROVIDER_REJECTED_OR_UNCONFIRMED");
    }

    const {
      accessToken,
      refreshToken,
      expiresIn
    } = tokenResponse;

    if (
      typeof accessToken !== "string"
      || !accessToken
      || accessToken !== accessToken.trim()
      || typeof refreshToken !== "string"
      || !refreshToken
      || refreshToken !== refreshToken.trim()
      || !Number.isSafeInteger(expiresIn)
      || expiresIn <= 0
    ) {
      return hold("INVALID_PROVIDER_RESPONSE");
    }

    const expiresAt =
      requestedAt + expiresIn * 1000;

    if (
      !Number.isSafeInteger(expiresAt)
      || expiresAt <= clock()
      || expiresAt > 8640000000000000
    ) {
      return hold("INVALID_EXPIRY");
    }

    let identity;

    try {
      identity = await provider.verifyIdentity({
        accessToken
      });
    } catch {
      return hold("OA_IDENTITY_UNCONFIRMED");
    }

    if (
      identity?.ok !== true
      || identity.oaId !== EXPECTED_OA_ID
    ) {
      return hold("OA_IDENTITY_MISMATCH");
    }

    if (expiresAt <= clock()) {
      return hold("TOKEN_EXPIRED_BEFORE_COMMIT");
    }

    const write = {
      attemptId,
      expectedVersion: claim.version,
      expectedOaId: EXPECTED_OA_ID,
      accessToken,
      refreshToken,
      expiresAt
    };

    try {
      await store.commit(write);
    } catch {
      // Reconcile exact commit before reporting failure.
    }

    try {
      const proof = await store.verifyCommitted(write);

      if (
        proof.verified === true
        && proof.attemptId === attemptId
        && proof.version === claim.version + 1
      ) {
        return {
          status: "RECONNECTED",
          version: proof.version,
          expiresAt
        };
      }
    } catch {
      // The write may have succeeded.
    }

    return hold("CREDENTIAL_COMMIT_UNCONFIRMED");
  }

  async function health() {
    if (!enabled()) {
      return {
        status: "warning",
        detail: "OA V2 authority disabled",
        authority_phase: "DISABLED"
      };
    }

    if (!configurationReady()) {
      return {
        status: "critical",
        detail: "OA application configuration missing",
        authority_phase: "CONFIG_MISSING"
      };
    }

    try {
      const r = await boundedRpc(
        supabase,
        "cing_oa_read_health_v2",
        {}
      );

      if (r.error || !r.data) {
        throw new Error("OA_HEALTH_UNAVAILABLE");
      }

      const d = r.data;

      const expiry = typeof d.expiry === "string"
        ? d.expiry : null;

      const expiresAt = expiry
        ? Date.parse(expiry) : NaN;

      const hoursLeft =
        (expiresAt - clock()) / 3600000;

      let status = "healthy";
      let detail = "OA authority ready";

      if (
        d.has_access_token !== true
        || d.has_refresh_token !== true
        || !Number.isFinite(hoursLeft)
        || hoursLeft <= 0
      ) {
        status = "critical";
        detail = "OA credentials missing or expired";
      } else if (
        !["READY", "IN_FLIGHT"].includes(d.phase)
      ) {
        status = "critical";
        detail = "OA authority requires recovery";
      } else if (d.phase === "IN_FLIGHT") {
        const startedAt = Date.parse(d.last_attempt_at);
        const age = clock() - startedAt;

        if (
          !Number.isFinite(startedAt)
          || age < 0
          || age >= IN_FLIGHT_CRITICAL_MS
        ) {
          status = "critical";
          detail = "OA unresolved operation requires review";
        } else {
          status = "warning";
          detail = "OA credential operation in flight";
        }
      } else if (hoursLeft < 4) {
        status = "warning";
        detail = "OA token approaching expiry";
      }

      return {
        status,
        detail,
        expiry,
        authority_phase: d.phase,
        credential_version: d.credential_version,
        active_attempt: d.active_attempt ?? null,
        hold_reason: d.hold_reason ?? null,
        last_attempt_at: d.last_attempt_at,
        last_success_at: d.last_success_at,
        provider_live_verified: false
      };

    } catch {
      return {
        status: "critical",
        detail: "OA database authority unavailable",
        authority_phase: "UNAVAILABLE"
      };
    }
  }

  return {
    enabled,
    configurationReady,
    refreshIfDue,
    reconnect,
    health
  };
}

let singleton;

function getRuntime() {
  if (!singleton) {
    singleton = createRuntime({
      supabase: require("../../../supabase"),
      http: require("axios")
    });
  }

  return singleton;
}

module.exports = {
  createRuntime,
  getRuntime
};
