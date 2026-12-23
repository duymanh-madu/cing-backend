'use strict';

// Explicit preparation and resource ownership only.
// This module cannot authorize a production release.

function createFinancialRuntimeBootstrap({
  walletLifecycle
} = {}) {

  if (
    typeof walletLifecycle?.close !== 'function' ||
    typeof walletLifecycle?.snapshot !== 'function'
  ) throw Error('FINANCIAL_BOOTSTRAP_CONFIG');

  let state = 'OFF';
  let resource = null;
  let prepared = null;
  let closing = null;

  async function prepare({
    enabled = false,
    poolConfig,
    dependencies
  } = {}) {

    if (state !== 'OFF' || closing)
      throw Error('FINANCIAL_BOOTSTRAP_STATE');

    if (enabled !== true) return null;

    if (!poolConfig || !dependencies)
      throw Error('FINANCIAL_PREPARE_CONFIG');

    if (walletLifecycle.snapshot().running)
      throw Error('FINANCIAL_RUNTIME_ALREADY_RUNNING');

    state = 'PREPARING';

    try {

      const {
        createFinancialRuntimePools
      } = require('./financialRuntimePools.cjs');

      const {
        prepareFinancialDependencies
      } = require('./rc02eComposition.cjs');

      resource = createFinancialRuntimePools({
        ...poolConfig,
        enabled: true
      });

      if (!resource)
        throw Error('FINANCIAL_POOL_PREPARE_HOLD');

      prepared = prepareFinancialDependencies({
        ...dependencies,
        pools: resource.pools,
        logins: resource.logins,
        database: resource.database
      });

      const startup = prepared?.financialStartup;
      const deps = startup?.dependencies;
      const flags = deps?.flags;

      if (
        startup?.enabled !== false ||
        deps?.proofRoute?.enabled !== false ||
        !flags ||
        ![
          'intake',
          'presentation',
          'settlement',
          'walletApproved'
        ].every(k => flags[k] === false)
      ) throw Error('FINANCIAL_PREPARE_FENCE');

      state = 'PREPARED_OFF';

      return prepared;

    } catch {

      prepared = null;

      if (resource) {
        try {
          await resource.close();
          resource = null;
        } catch {
          state = 'HOLD';
          throw Error('FINANCIAL_PREPARE_CLOSE_HOLD');
        }
      }

      state = 'HOLD';
      throw Error('FINANCIAL_PREPARE_HOLD');
    }
  }

  function close() {

    if (closing) return closing;

    if (state === 'CLOSED')
      return Promise.resolve(false);

    if (
      state === 'PREPARING' ||
      state === 'HOLD'
    ) {
      return Promise.reject(
        Error('FINANCIAL_CLOSE_STATE_HOLD')
      );
    }

    state = 'CLOSING';

    closing = Promise.resolve()
      .then(async () => {

        // Caller must drain HTTP first.
        await walletLifecycle.close();

        if (resource)
          await resource.close();

        resource = null;
        prepared = null;
        state = 'CLOSED';

        return true;

      }).catch(() => {
        state = 'HOLD';
        throw Error('FINANCIAL_CLOSE_HOLD');
      });

    return closing;
  }

  function snapshot() {
    return {
      state,
      resourcesAllocated: resource !== null,
      prepared: state === 'PREPARED_OFF',
      releaseAuthorized: false
    };
  }

  return Object.freeze({
    prepare,
    async prepareRailway({enabled=false,config,poolConfig}={}) {
      if(enabled!==true)return null;
      const {railwayDependencies}=require('./railwayDependencies.cjs');
      const dependencies=railwayDependencies(config);
      return prepare({enabled:true,poolConfig,dependencies});
    },
    close,
    snapshot
  });
}

module.exports = {
  createFinancialRuntimeBootstrap
};
