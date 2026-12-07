"use strict";
// This marker may only come from a trusted SQL join to the recovery journal.
function recoveryTime(cup, started, now, parse) {
  if (cup.recovery_recorded_at == null) return null;
  if (cup.status !== "served" || cup.served_at !== null) {
    throw new Error("KDS_INVALID_RECOVERY_EVIDENCE");
  }
  const recorded = parse(cup.recovery_recorded_at);
  if (recorded < started || recorded > now) {
    throw new Error("KDS_INVALID_RECOVERY_TIME");
  }
  return recorded;
}
module.exports = { recoveryTime };
