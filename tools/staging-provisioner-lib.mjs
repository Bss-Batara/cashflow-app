export const PROVISIONER_VERSION = '1.0.0';
export const STATE_OWNER = 'cashflow-staging-provisioner';

function asText(value) {
  return String(value ?? '').trim();
}

function assertSafeEndpointParts(url, label) {
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${label} must not contain credentials, query parameters, or fragments.`);
  }
}

export function assertSafeStagingAdminEmail(email) {
  const value = asText(email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new Error('A dummy staging administrator email is required.');
  }
  return value;
}

export function assertSuccessfulGoogleResponse(httpOk, payload) {
  if (!httpOk) throw new Error('Google API request failed.');
  if (payload && payload.error) throw new Error('Google API operation returned an execution error.');
  return payload;
}

export function assertSafeStagingEndpoint(stagingEndpoint, productionEndpoint) {
  const staging = new URL(asText(stagingEndpoint));
  const production = new URL(asText(productionEndpoint));
  if (staging.protocol !== 'https:' || production.protocol !== 'https:') {
    throw new Error('Staging and production API endpoints must use HTTPS.');
  }
  assertSafeEndpointParts(staging, 'Staging endpoint');
  assertSafeEndpointParts(production, 'Production endpoint');
  if (staging.origin === production.origin && staging.pathname === production.pathname) {
    throw new Error('Staging endpoint must differ from production.');
  }
  return staging.toString();
}

export function assertSafeProductionEndpoint(productionEndpoint) {
  const production = new URL(asText(productionEndpoint));
  if (production.protocol !== 'https:') {
    throw new Error('Production comparison endpoint must use HTTPS.');
  }
  assertSafeEndpointParts(production, 'Production endpoint');
  return production.toString();
}

export function assertSafeSpreadsheetId(stagingId, productionId = '') {
  const staging = asText(stagingId);
  if (!/^[a-zA-Z0-9_-]{20,}$/.test(staging)) {
    throw new Error('Staging Spreadsheet ID is invalid.');
  }
  if (productionId && staging === asText(productionId)) {
    throw new Error('Staging Spreadsheet ID must differ from production.');
  }
  return staging;
}

export function assertStagingSpreadsheetMetadata(metadata, expectedId, expectedTitle, productionId = '') {
  const id = assertSafeSpreadsheetId(metadata?.spreadsheetId, productionId);
  if (id !== asText(expectedId) || asText(metadata?.properties?.title) !== asText(expectedTitle)) {
    throw new Error('Staging Spreadsheet identity could not be verified.');
  }
  return metadata;
}

export function assertStagingScriptMetadata(metadata, expectedId, expectedTitle, productionId = '') {
  const id = asText(metadata?.scriptId);
  if (!id || id !== asText(expectedId) || (productionId && id === asText(productionId)) || asText(metadata?.title) !== asText(expectedTitle)) {
    throw new Error('Staging Apps Script identity could not be verified.');
  }
  return metadata;
}

export function assertStagingDeploymentMetadata(metadata, expectedId, productionId = '') {
  const id = asText(metadata?.deploymentId);
  if (!id || id !== asText(expectedId) || (productionId && id === asText(productionId))) {
    throw new Error('Staging deployment identity could not be verified.');
  }
  return metadata;
}

export function assertSafeProjectTitle(title) {
  const value = asText(title);
  if (!value || value.length > 100 || /\bprod(uction)?\b/i.test(value)) {
    throw new Error('Use a non-production staging project title.');
  }
  return value;
}

export function buildFrontendLaunchUrl(frontendFile, stagingEndpoint) {
  const endpoint = new URL(asText(stagingEndpoint));
  if (endpoint.protocol !== 'https:') throw new Error('Staging endpoint must use HTTPS.');
  assertSafeEndpointParts(endpoint, 'Staging endpoint');
  const base = new URL(asText(frontendFile));
  base.searchParams.set('cashflow_env', 'staging');
  base.searchParams.set('cashflow_staging_url', endpoint.toString());
  return base.toString();
}

export function buildProvisionPlan({ state, name, productionEndpoint, productionSpreadsheetId, productionScriptId, productionDeploymentId }) {
  assertSafeProjectTitle(name);
  if (!asText(productionEndpoint)) throw new Error('Production endpoint is required only for local isolation checks.');
  assertSafeProductionEndpoint(productionEndpoint);
  if (state?.environment && state.environment !== 'staging') {
    throw new Error('Provisioning state is not marked as staging.');
  }
  const hasResources = Boolean(state?.spreadsheetId || state?.scriptId || state?.deploymentId);
  if (hasResources && state?.managedBy !== STATE_OWNER) {
    throw new Error('Provisioning state ownership could not be verified.');
  }
  if (state?.name && state.name !== name) {
    throw new Error('Provisioning state belongs to a different staging name.');
  }
  if (productionSpreadsheetId && state?.spreadsheetId === asText(productionSpreadsheetId)) {
    throw new Error('Provisioning state references the production Spreadsheet.');
  }
  if (productionScriptId && state?.scriptId === asText(productionScriptId)) {
    throw new Error('Provisioning state references the production Apps Script project.');
  }
  if (productionDeploymentId && state?.deploymentId === asText(productionDeploymentId)) {
    throw new Error('Provisioning state references the production deployment.');
  }
  return Object.freeze({
    version: PROVISIONER_VERSION,
    managedBy: STATE_OWNER,
    environment: 'staging',
    name,
    productionSpreadsheetId: asText(productionSpreadsheetId),
    productionScriptId: asText(productionScriptId),
    productionDeploymentId: asText(productionDeploymentId),
    existingSpreadsheetId: asText(state?.spreadsheetId),
    existingScriptId: asText(state?.scriptId),
    existingDeploymentId: asText(state?.deploymentId)
  });
}

export function publicState(state) {
  const allowed = ['version', 'environment', 'name', 'spreadsheetId', 'scriptId',
    'versionNumber', 'deploymentId', 'stagingEndpoint', 'frontendLaunchUrl',
    'initialized', 'verified', 'createdAt', 'updatedAt'];
  return { managedBy: STATE_OWNER,
    ...Object.fromEntries(allowed.filter(key => state?.[key] !== undefined)
      .map(key => [key, state[key]])) };
}
