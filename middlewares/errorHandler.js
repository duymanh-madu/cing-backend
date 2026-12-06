const { isOaSensitiveRequest } = require("../services/zalo/authority-v2/oaLogBoundary.cjs");

const AppError =
  require("../utils/AppError");

module.exports = (

  error,

  req,

  res,

  next

) => {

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

  console.error({

    message:
      error.message,

    stack:
      error.stack,

    path:
      req.originalUrl,

    method:
      req.method,

  });

  /**
   * APP ERROR
   */

  if (
    error instanceof AppError
  ) {

    return res

      .status(
        error.statusCode
      )

      .json({

        success: false,

        code:
          error.code,

        message:
          error.message,

        metadata:
          error.metadata ||

          null,

      });

  }

  /**
   * UNKNOWN
   */

  return res

    .status(500)

    .json({

      success: false,

      code:
        "INTERNAL_SERVER_ERROR",

      message:
        error.message ||

        "Internal Server Error",

    });

};