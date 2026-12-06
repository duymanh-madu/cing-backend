"use strict";

const {
  parseStrictJson
} = require("./strictOaJsonV2.cjs");

const EXPECTED_OA_ID = "4341283871868668950";

function parseOaIdentity(raw, expected = EXPECTED_OA_ID) {
  if (
    typeof raw !== "string"
    || Buffer.byteLength(raw, "utf8") > 262144
    || typeof expected !== "string"
    || !/^[1-9]\d{0,24}$/.test(expected)
  ) {
    return { ok: false };
  }

  let data;

  try {
    data = parseStrictJson(raw, function (key, value, context) {
      if (key !== "oa_id") {
        return value;
      }

      if (typeof value === "string") {
        return value;
      }

      if (
        typeof value === "number"
        && typeof context?.source === "string"
        && /^[1-9]\d{0,24}$/.test(context.source)
      ) {
        // Use the original JSON number lexeme,
        // never the rounded JavaScript Number.
        return context.source;
      }

      return null;
    });
  } catch {
    return { ok: false };
  }

  if (
    !data
    || typeof data !== "object"
    || Array.isArray(data)
    || data.error !== 0
    || !data.data
    || typeof data.data !== "object"
    || Array.isArray(data.data)
    || typeof data.data.oa_id !== "string"
    || data.data.oa_id !== expected
  ) {
    return { ok: false };
  }

  return {
    ok: true,
    oaId: data.data.oa_id
  };
}

module.exports = { parseOaIdentity };
