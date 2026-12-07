"use strict";

const {
  parseStrictJson
} = require("./strictOaJsonV2.cjs");

const { parseOaIdentity } = require("./losslessOaIdentityV2.cjs");

const OAUTH_URL =
  "https://oauth.zaloapp.com/v4/oa/access_token";

const IDENTITY_URL =
  "https://openapi.zalo.me/v2.0/oa/getoa";

const EXPECTED_OA_ID =
  "4341283871868668950";

function validString(value) {
  return typeof value === "string"
    && value.length > 0
    && value === value.trim();
}

function parseObject(raw) {
  if (typeof raw !== "string") {
    throw new Error("OA_RAW_RESPONSE_REQUIRED");
  }

  if (Buffer.byteLength(raw, "utf8") > 262144) {
    throw new Error("OA_RESPONSE_TOO_LARGE");
  }

  let data;

  try {
    data = parseStrictJson(raw);
  } catch {
    throw new Error("OA_RESPONSE_INVALID_JSON");
  }

  if (
    !data
    || typeof data !== "object"
    || Array.isArray(data)
  ) {
    throw new Error("OA_RESPONSE_INVALID_OBJECT");
  }

  return data;
}

function normalizeExpiry(value) {
  if (
    typeof value === "string"
    && /^[1-9]\d*$/.test(value)
  ) {
    value = Number(value);
  }

  if (
    !Number.isSafeInteger(value)
    || value <= 0
  ) {
    return null;
  }

  return value;
}


const SAFE_TRANSPORT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ERR_NETWORK",
  "ERR_BAD_RESPONSE",
  "ERR_BAD_REQUEST",
  "ERR_CANCELED",
  "CERT_HAS_EXPIRED",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID"
]);

const SAFE_PARSE_ERRORS = new Set([
  "OA_RAW_RESPONSE_REQUIRED",
  "OA_RESPONSE_TOO_LARGE",
  "OA_RESPONSE_INVALID_JSON",
  "OA_RESPONSE_INVALID_OBJECT"
]);

function safeHttpStatus(value) {
  return Number.isInteger(value)
    && value >= 100 && value <= 599
    ? value : null;
}

function safeProviderError(value) {
  if (
    typeof value === "string"
    && /^-?[0-9]{1,6}$/.test(value)
  ) {
    value = Number(value);
  }

  return Number.isSafeInteger(value)
    && Math.abs(value) <= 999999
    ? value : null;
}

function safeFailureBody(raw) {
  try {
    const data = parseObject(raw);

    return {
      bodyShape: "JSON_OBJECT",
      providerError: safeProviderError(data.error)
    };
  } catch (error) {
    return {
      bodyShape: SAFE_PARSE_ERRORS.has(error?.message)
        ? error.message : "UNKNOWN_PARSE_FAILURE",
      providerError: null
    };
  }
}

function safeDiagnostic(operation, stage, details) {
  try {
    console.warn(
      "[CING OA PROVIDER DIAGNOSTIC] "
      + JSON.stringify({
        operation,
        stage,
        ...details
      })
    );
  } catch {
    // Diagnostics must not change credential outcomes.
  }
}

function createProviderAdapter({
  http,
  appId,
  secretKey
}) {
  if (
    !http
    || typeof http.request !== "function"
    || !validString(appId)
    || !validString(secretKey)
  ) {
    throw new Error("OA_PROVIDER_CONFIG_INVALID");
  }

  async function request(operation, config) {
    let response;

    try {
      response = await http.request({
        ...config,
        // OAuth route: IPv4 verified on Railway; do not retry ambiguous POSTs.
        ...(config.url === OAUTH_URL ? { family: 4 } : {}),
        timeout: 12000,
        maxRedirects: 0,
        responseType: "text",
        transformResponse: [data => data],
        validateStatus: () => true,
        maxContentLength: 262144,
        maxBodyLength: 16384
      });
    } catch (error) {
      safeDiagnostic(operation, "TRANSPORT", {
        transportCode: SAFE_TRANSPORT_CODES.has(error?.code)
          ? error.code : "UNCLASSIFIED",
        httpStatus: safeHttpStatus(error?.response?.status)
      });

      // Preserve the original fail-closed behavior.
      throw new Error("OA_PROVIDER_TRANSPORT_UNCERTAIN");
    }

    if (
      !response
      || !Number.isInteger(response.status)
      || response.status !== 200
    ) {
      safeDiagnostic(operation, "HTTP_STATUS", {
        httpStatus: safeHttpStatus(response?.status),
        ...safeFailureBody(response?.data)
      });

      throw new Error("OA_PROVIDER_HTTP_UNCERTAIN");
    }

    if (config.url === IDENTITY_URL) {
      return response.data;
    }

    try {
      return parseObject(response.data);
    } catch (error) {
      safeDiagnostic(operation, "RESPONSE_PARSE", {
        httpStatus: 200,
        parseCode: SAFE_PARSE_ERRORS.has(error?.message)
          ? error.message : "UNKNOWN_PARSE_FAILURE"
      });

      throw error;
    }
  }

  async function refresh({ refreshToken }) {
    if (!validString(refreshToken)) {
      throw new Error("OA_REFRESH_INPUT_INVALID");
    }

    const form = new URLSearchParams({
      app_id: appId,
      grant_type: "refresh_token",
      refresh_token: refreshToken
    });

    const data = await request("REFRESH", {
      method: "POST",
      url: OAUTH_URL,
      data: form.toString(),
      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded",
        "secret_key": secretKey
      }
    });

    if (
      data.error !== undefined
      && data.error !== 0
      && data.error !== "0"
    ) {
      safeDiagnostic("REFRESH", "PROVIDER_REJECTED", {
        httpStatus: 200,
        providerError: safeProviderError(data.error)
      });

      return { ok: false };
    }

    return {
      ok: true,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: normalizeExpiry(data.expires_in)
    };
  }


  async function exchangeCode({ code, verifier }) {
    if (!validString(code) || !validString(verifier)) {
      throw new Error("OA_CODE_INPUT_INVALID");
    }

    const form = new URLSearchParams({
      app_id: appId,
      grant_type: "authorization_code",
      code,
      code_verifier: verifier
    });

    const data = await request("RECONNECT", {
      method: "POST",
      url: OAUTH_URL,
      data: form.toString(),
      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded",
        secret_key: secretKey
      }
    });

    if (
      data.error !== undefined
      && data.error !== 0
      && data.error !== "0"
    ) {
      safeDiagnostic("RECONNECT", "PROVIDER_REJECTED", {
        httpStatus: 200,
        providerError: safeProviderError(data.error)
      });

      return { ok: false };
    }

    return {
      ok: true,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: normalizeExpiry(data.expires_in)
    };
  }

  async function verifyIdentity({ accessToken }) {
    if (!validString(accessToken)) {
      throw new Error("OA_IDENTITY_INPUT_INVALID");
    }

    const data = await request("IDENTITY", {
      method: "GET",
      url: IDENTITY_URL,
      headers: {
        access_token: accessToken
      }
    });

    return parseOaIdentity(data, EXPECTED_OA_ID);
  }

  return {
    refresh,
    exchangeCode,
    verifyIdentity
  };
}

module.exports = {
  createProviderAdapter,
  OAUTH_URL,
  IDENTITY_URL
};
