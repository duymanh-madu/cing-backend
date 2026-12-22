
'use strict';

// Explicit runtime resource factory.
// No environment access or automatic network connection.

const ROLES = Object.freeze([
  'fin_request',
  'fin_issuer',
  'fin_reader',
  'fin_recovery',
  'fin_order_request'
]);

const FORBIDDEN = new Set([
  'postgres',
  'service_role',
  'anon',
  'authenticated',
  'authenticator',
  ...ROLES
]);

function hold(code) {
  throw Error(code);
}

function createFinancialRuntimePools({
  enabled = false,
  host,
  port = 5432,
  database,
  ca,
  accounts,
  max = 2,
  onError = () => {}
} = {}) {

  if (enabled !== true) return null;

  if (
    typeof host !== 'string' ||
    !/^[A-Za-z0-9.-]{1,253}$/.test(host) ||
    !Number.isSafeInteger(port) ||
    port < 1 || port > 65535 ||
    typeof database !== 'string' ||
    !/^[A-Za-z0-9_-]{1,63}$/.test(database) ||
    typeof ca !== 'string' ||
    !ca.includes('-----BEGIN CERTIFICATE-----') ||
    !Number.isSafeInteger(max) ||
    max < 1 || max > 5 ||
    typeof onError !== 'function'
  ) hold('FINANCIAL_DB_CONFIG');

  const logins = {};

  for (const role of ROLES) {
    const account = accounts?.[role];

    if (
      typeof account?.user !== 'string' ||
      !/^[a-z][a-z0-9_]{0,62}$/
        .test(account.user) ||
      FORBIDDEN.has(account.user) ||
      typeof account.password !== 'string' ||
      account.password.length < 16
    ) hold('FINANCIAL_DB_ACCOUNT');

    logins[role] = account.user;
  }

  if (
    new Set(Object.values(logins)).size !==
    ROLES.length
  ) hold('FINANCIAL_DB_LOGIN_COLLISION');

  const {Pool} = require('pg');

  const pools = {};

  for (const role of ROLES) {
    pools[role] = new Pool({
      host,
      port,
      database,
      user: logins[role],
      password: accounts[role].password,
      ssl: {
        ca,
        rejectUnauthorized: true,
        servername: host
      },
      max,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      application_name: 'madu_payos_' + role
    });

    pools[role].on('error', () => {
      onError('FINANCIAL_POOL_ERROR:' + role);
    });
  }

  let closed = false;

  async function close() {
    if (closed) return;
    closed = true;

    const results = await Promise.allSettled(
      Object.values(pools).map(p => p.end())
    );

    if (
      results.some(r => r.status === 'rejected')
    ) hold('FINANCIAL_POOL_CLOSE_HOLD');
  }

  return Object.freeze({
    pools: Object.freeze(pools),
    logins: Object.freeze(logins),
    database,
    close
  });
}

module.exports = {
  createFinancialRuntimePools
};
