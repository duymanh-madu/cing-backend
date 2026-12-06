"use strict";

const ALLOWED_SEGMENTS = Object.freeze([
  "all",
  "vip",
  "partner",
  "loyal_partner",
  "new_inactive",
  "inactive_30",
  "dormant_90"
]);

function reject(code) {
  return {ok:false,code};
}

function parseRecipientScope(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    return reject("INVALID_BODY");
  }

  const {
    segment_key,
    custom_phones = [],
    user_ids = [],
    confirm_all = false
  } = body;

  if (
    !Array.isArray(custom_phones) ||
    !Array.isArray(user_ids)
  ) {
    return reject("INVALID_RECIPIENT_LIST");
  }

  if (
    custom_phones.length > 500 ||
    user_ids.length > 500
  ) {
    return reject("RECIPIENT_LIMIT_EXCEEDED");
  }

  const explicit =
    custom_phones.length > 0 ||
    user_ids.length > 0 ||
    segment_key === "custom";

  if (explicit) {
    if (
      segment_key !== undefined &&
      segment_key !== "custom"
    ) {
      return reject("AMBIGUOUS_RECIPIENT_SCOPE");
    }

    if (
      custom_phones.length &&
      user_ids.length
    ) {
      return reject("AMBIGUOUS_RECIPIENT_LIST");
    }

    const ids = custom_phones.length
      ? custom_phones
      : user_ids;

    if (!ids.length) {
      return reject("EMPTY_RECIPIENT_LIST");
    }

    if (
      ids.some(id =>
        typeof id !== "string" ||
        !id ||
        id !== id.trim() ||
        id.length > 128
      )
    ) {
      return reject("INVALID_RECIPIENT_ID");
    }

    if (
      custom_phones.some(
        phone => !/^0[0-9]{9}$/.test(phone)
      )
    ) {
      return reject("INVALID_PHONE");
    }

    if (confirm_all !== false) {
      return reject("UNEXPECTED_BROADCAST_CONFIRMATION");
    }

    return {
      ok:true,
      mode:"explicit",
      ids:[...new Set(ids)]
    };
  }

  if (!ALLOWED_SEGMENTS.includes(segment_key)) {
    return reject("INVALID_SEGMENT");
  }

  if (
    segment_key === "all" &&
    confirm_all !== true
  ) {
    return reject("BROADCAST_CONFIRMATION_REQUIRED");
  }

  if (
    segment_key !== "all" &&
    confirm_all !== false
  ) {
    return reject("UNEXPECTED_BROADCAST_CONFIRMATION");
  }

  return {
    ok:true,
    mode:"segment",
    segment:segment_key
  };
}

function applySegmentFilter(query, segment) {
  switch (segment) {
    case "all":
      return query;
    case "vip":
      return query.eq("crm_tier","diamond");
    case "partner":
      return query.eq("crm_tier","partner");
    case "loyal_partner":
      return query.eq("crm_tier","loyal_partner");
    case "new_inactive":
      return query.eq("crm_spend_weekly",0)
        .gt("crm_orders_alltime",0);
    case "inactive_30":
      return query.eq("crm_spend_monthly",0)
        .gt("crm_orders_alltime",0);
    case "dormant_90":
      return query.eq("crm_spend_quarterly",0)
        .gt("crm_orders_alltime",0);
    default:
      throw new Error("INVALID_SEGMENT");
  }
}

module.exports = {
  ALLOWED_SEGMENTS,
  parseRecipientScope,
  applySegmentFilter
};
