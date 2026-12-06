"use strict";

function isOaSensitiveRequest(req) {
  const url = String(req.originalUrl || req.url || "");

  let path = url.split("?")[0].toLowerCase();

  if (path.endsWith("/")) {
    path = path.slice(0, -1);
  }

  return path === "/api/zalo/oa-callback"
    || path === "/api/zalo/oa-connect/start";
}

function safeOaLogUrl(req) {
  const url = String(req.originalUrl || req.url || "");

  return isOaSensitiveRequest(req)
    ? url.split("?")[0]
    : url;
}

module.exports = {
  isOaSensitiveRequest,
  safeOaLogUrl
};
