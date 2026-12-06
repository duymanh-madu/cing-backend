"use strict";

const MAX_BYTES = 262144;
const MAX_DEPTH = 64;

function parseStrictJson(raw, reviver) {
  if (
    typeof raw !== "string"
    || Buffer.byteLength(raw, "utf8") > MAX_BYTES
  ) {
    throw new Error("OA_JSON_INVALID_INPUT");
  }

  let i = 0;

  function fail() {
    throw new Error("OA_JSON_INVALID_STRUCTURE");
  }

  function whitespace() {
    while (
      i < raw.length
      && /[ \t\r\n]/.test(raw[i])
    ) {
      i++;
    }
  }

  function string() {
    if (raw[i] !== '"') {
      fail();
    }

    const start = i++;

    while (i < raw.length) {
      const ch = raw[i++];

      if (ch === "\\") {
        if (i >= raw.length) {
          fail();
        }

        i++;
        continue;
      }

      if (ch === '"') {
        try {
          return JSON.parse(raw.slice(start, i));
        } catch {
          fail();
        }
      }
    }

    fail();
  }

  const primitive =
    /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;

  function value(depth) {
    if (depth > MAX_DEPTH) {
      throw new Error("OA_JSON_DEPTH_LIMIT");
    }

    whitespace();

    const ch = raw[i];

    if (ch === "{") {
      i++;
      whitespace();

      const keys = new Set();

      if (raw[i] === "}") {
        i++;
        return;
      }

      while (true) {
        whitespace();

        const key = string();

        if (keys.has(key)) {
          throw new Error("OA_JSON_DUPLICATE_KEY");
        }

        keys.add(key);

        whitespace();

        if (raw[i++] !== ":") {
          fail();
        }

        value(depth + 1);

        whitespace();

        if (raw[i] === "}") {
          i++;
          return;
        }

        if (raw[i++] !== ",") {
          fail();
        }
      }
    }

    if (ch === "[") {
      i++;
      whitespace();

      if (raw[i] === "]") {
        i++;
        return;
      }

      while (true) {
        value(depth + 1);
        whitespace();

        if (raw[i] === "]") {
          i++;
          return;
        }

        if (raw[i++] !== ",") {
          fail();
        }
      }
    }

    if (ch === '"') {
      string();
      return;
    }

    primitive.lastIndex = i;

    const match = primitive.exec(raw);

    if (!match) {
      fail();
    }

    i = primitive.lastIndex;
  }

  value(0);
  whitespace();

  if (i !== raw.length) {
    fail();
  }

  try {
    return JSON.parse(raw, reviver);
  } catch {
    throw new Error("OA_JSON_PARSE_FAILED");
  }
}

module.exports = { parseStrictJson };
