'use strict';
// payOS intake remains explicitly disabled until the separately reviewed
// financial lifecycle is installed on app.locals.payosOrder.
function assertPayosRailUnavailable(provider, method) {
  if ([provider, method].some(value => String(value || '').trim().toLowerCase() === 'payos')) {
    const error = new Error('PAYOS_RELEASE_BLOCKED');
    error.code = 'PAYOS_RELEASE_BLOCKED';
    error.statusCode = 503;
    throw error;
  }
}
module.exports = { assertPayosRailUnavailable };
