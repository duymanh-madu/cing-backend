"use strict";

const RPC_TIMEOUT_MS = 15000;

async function boundedRpc(
  supabase,
  name,
  params,
  timeoutMs = RPC_TIMEOUT_MS
) {
  if (
    !Number.isSafeInteger(timeoutMs)
    || timeoutMs <= 0
    || timeoutMs > 60000
  ) {
    throw new Error("OA_RPC_TIMEOUT_INVALID");
  }

  const controller = new AbortController();

  let timer;

  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();

      reject(new Error("OA_RPC_OUTCOME_UNKNOWN"));
    }, timeoutMs);
  });

  const operation = Promise.resolve().then(() => {
    const query = supabase.rpc(name, params);

    if (
      query
      && typeof query.abortSignal === "function"
    ) {
      return query.abortSignal(controller.signal);
    }

    return query;
  });

  try {
    return await Promise.race([
      operation,
      deadline
    ]);

  } catch {
    throw new Error("OA_RPC_OUTCOME_UNKNOWN");

  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  boundedRpc,
  RPC_TIMEOUT_MS
};
