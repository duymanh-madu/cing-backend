"use strict";

const EXPECTED_OA_ID = "4341283871868668950";
const REFRESH_WINDOW_MS = 2 * 60 * 60 * 1000;

function validToken(value) {
  return typeof value === "string"
    && value.length > 0
    && value === value.trim();
}

function createOaAuthority({
  store,
  provider,
  clock = Date.now
}) {
  /*
   * Store adapter contract:
   *
   * claim(): durable atomic claim.
   * A claimed attempt must not be reclaimable
   * automatically after a crash or lease timeout.
   *
   * hold(): durable unresolved-attempt state.
   *
   * commit(): fenced atomic credential write
   * and successful-attempt transition.
   *
   * verifyCommitted(): verify exact committed version.
   *
   * This core must not be connected to Production
   * until the actual database adapter is proven.
   */

  async function refreshIfDue() {
    let claim;

    try {
      claim = await store.claim({
        now: clock(),
        refreshWindowMs: REFRESH_WINDOW_MS
      });
    } catch {
      return { status: "STORE_UNAVAILABLE" };
    }

    if (!claim || claim.acquired !== true) {
      return {
        status: claim?.status || "CLAIM_DENIED"
      };
    }

    const attemptId = claim.attemptId;

    async function hold(reason) {
      try {
        const result = await store.hold({
          attemptId,
          version: claim.version,
          reason
        });

        if (result?.held !== true) {
          return { status: "HOLD_UNCONFIRMED", reason };
        }

        return { status: "HOLD", reason };
      } catch {
        return { status: "HOLD_UNCONFIRMED", reason };
      }
    }

    if (
      !validToken(attemptId)
      || !validToken(claim.refreshToken)
      || !Number.isSafeInteger(claim.version)
      || claim.version < 0
    ) {
      return hold("INVALID_CLAIM");
    }

    let response;
    const requestedAt = clock();

    try {
      response = await provider.refresh({
        refreshToken: claim.refreshToken
      });
    } catch {
      return hold("PROVIDER_OUTCOME_UNKNOWN");
    }

    if (
      !response
      || response.ok !== true
    ) {
      return hold("PROVIDER_REJECTED_OR_UNCONFIRMED");
    }

    const credentials = {
      accessToken: response.accessToken,
      refreshToken: response.refreshToken
    };

    const expiresIn = response.expiresIn;

    if (
      !validToken(credentials.accessToken)
      || !validToken(credentials.refreshToken)
      || !Number.isSafeInteger(expiresIn)
      || expiresIn <= 0
    ) {
      return hold("INVALID_PROVIDER_RESPONSE");
    }

    // Conservative expiry: use request start, not
    // response completion time.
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
        accessToken: credentials.accessToken
      });
    } catch {
      return hold("OA_IDENTITY_UNCONFIRMED");
    }

    // Require a lossless string ID.
    // Never accept rounded JS numeric identifiers.
    if (
      !identity
      || identity.ok !== true
      || identity.oaId !== EXPECTED_OA_ID
    ) {
      return hold("OA_IDENTITY_MISMATCH");
    }

    const write = {
      attemptId,
      expectedVersion: claim.version,
      expectedOaId: EXPECTED_OA_ID,
      expiresAt,
      ...credentials
    };

    if (expiresAt <= clock()) {
      return hold("TOKEN_EXPIRED_BEFORE_COMMIT");
    }

    let verified = false;

    try {
      await store.commit(write);
    } catch {
      // A lost response does not prove a failed write.
      // Reconcile the exact attempt before deciding.
    }

    try {
      const proof =
        await store.verifyCommitted(write);

      verified =
        proof?.verified === true
        && proof?.attemptId === attemptId
        && proof?.version === claim.version + 1;
    } catch {
      verified = false;
    }

    if (!verified) {
      return hold("CREDENTIAL_COMMIT_UNCONFIRMED");
    }

    return {
      status: "REFRESHED",
      version: claim.version + 1,
      expiresAt
    };
  }

  return { refreshIfDue };
}

module.exports = {
  createOaAuthority,
  EXPECTED_OA_ID,
  REFRESH_WINDOW_MS
};
