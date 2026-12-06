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

  async function request(config) {
    let response;

    try {
      response = await http.request({
        ...config,
        timeout: 12000,
        maxRedirects: 0,
        responseType: "text",
        transformResponse: [data => data],
        validateStatus: () => true,
        maxContentLength: 262144,
        maxBodyLength: 16384
      });
    } catch {
      // Do not forward Axios error objects:
      // they may include tokens and secret headers.
      throw new Error("OA_PROVIDER_TRANSPORT_UNCERTAIN");
    }

    if (
      !response
      || !Number.isInteger(response.status)
      || response.status !== 200
    ) {
      throw new Error("OA_PROVIDER_HTTP_UNCERTAIN");
    }

    if (config.url === IDENTITY_URL) {
      return response.data;
    }

    return parseObject(response.data);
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

    const data = await request({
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

    const data = await request({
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

    const data = await request({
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
