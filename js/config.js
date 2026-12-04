/**
 * Runtime environment selection.
 *
 * Production keeps the existing endpoint for compatibility. Staging must be
 * selected explicitly and must provide its own HTTPS endpoint; it never falls
 * back to production silently.
 *
 * Manual staging example:
 *   index.html?cashflow_env=staging&cashflow_staging_url=https%3A%2F%2F...
 */
(() => {
  const productionUrl =
    'https://script.google.com/macros/s/AKfycbwNDh1yP1ErkKPjEkGcN28YO2AnUA8Mso_FyENR7MPEiHfxcY8fNydDe-fN8KA48w85/exec';
  const params = new URLSearchParams(window.location.search || '');
  const environment = String(
    window.CASHFLOW_ENV || params.get('cashflow_env') || 'production'
  ).trim().toLowerCase();
  const stagingUrl = String(
    window.CASHFLOW_STAGING_API_URL || params.get('cashflow_staging_url') || ''
  ).trim();

  if (!['production', 'staging'].includes(environment)) {
    throw new Error('CashFlow environment must be production or staging.');
  }

  if (environment === 'production' && stagingUrl) {
    throw new Error('A staging endpoint requires cashflow_env=staging.');
  }

  if (environment === 'staging') {
    if (!stagingUrl) {
      throw new Error('Staging requires an explicit Apps Script endpoint.');
    }
    let parsed;
    try {
      parsed = new URL(stagingUrl);
    } catch (error) {
      throw new Error('Staging endpoint URL is invalid.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Staging endpoint must use HTTPS.');
    }
    const production = new URL(productionUrl);
    if (parsed.origin === production.origin && parsed.pathname === production.pathname) {
      throw new Error('Staging endpoint must be different from production.');
    }
  }

  window.CashflowConfig = Object.freeze({
    environment,
    apiUrl: environment === 'staging' ? stagingUrl : productionUrl
  });
})();
