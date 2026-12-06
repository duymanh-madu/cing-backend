const { isOaSensitiveRequest } = require("../services/zalo/authority-v2/oaLogBoundary.cjs");

const logger =
  require(
    "../services/loggerService"
  );

function errorMiddleware(

  error,

  req,

  res,

  next

) {

  if (isOaSensitiveRequest(req)) {
    console.error("[ZALO OA] Request failed");

    if (res.headersSent) {
      return next(new Error("OA_REQUEST_FAILED"));
    }

    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");

    return res.status(500).json({
      success: false,
      code: "OA_REQUEST_FAILED",
      message: "Unable to complete Zalo OA request"
    });
  }

  logger.error(

    error.message,

    {

      path:
        req.originalUrl,

      method:
        req.method,

      stack:
        error.stack,

    }

  );

  return res.status(

    error.statusCode ||
    500

  ).json({

    success: false,

    code:

      error.code ||
      "INTERNAL_ERROR",

    message:
      error.message,

  });

}

module.exports =
  errorMiddleware;