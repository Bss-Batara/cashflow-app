#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { assertSafeStagingAdminEmail } from './staging-provisioner-lib.mjs';
import { assertSuccessfulGoogleResponse } from './staging-provisioner-lib.mjs';
import { assertSafeProductionEndpoint } from './staging-provisioner-lib.mjs';
import { join, resolve, sep } from 'node:path';
import { assertSafeProjectTitle, assertSafeSpreadsheetId,
  assertSafeStagingEndpoint, assertStagingSpreadsheetMetadata, assertStagingScriptMetadata,
  assertStagingDeploymentMetadata, buildFrontendLaunchUrl, buildProvisionPlan,
  publicState, PROVISIONER_VERSION } from './staging-provisioner-lib.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_STATE = resolve(ROOT, '.staging/provisioning-state.json');
const DEFAULT_OUTPUT = resolve(ROOT, '.staging/frontend-staging-launch.txt');
const BACKEND_DIR = resolve(ROOT, 'backend/apps-script');

function assertLocalStagingPath(value) {
  const stagingRoot = resolve(ROOT, '.staging');
  const candidate = resolve(value);
  if (candidate !== stagingRoot && !candidate.startsWith(`${stagingRoot}${sep}`)) {
    throw new Error('State and output paths must remain inside .staging.');
  }
  return candidate;
}

function args(argv) {
  const result = { dryRun: false, auth: 'gcloud', state: DEFAULT_STATE, output: DEFAULT_OUTPUT,
    name: '', productionEndpoint: process.env.CASHFLOW_PRODUCTION_API_URL || '',
    productionSpreadsheetId: process.env.CASHFLOW_PRODUCTION_SPREADSHEET_ID || '',
    productionScriptId: process.env.CASHFLOW_PRODUCTION_SCRIPT_ID || '',
    productionDeploymentId: process.env.CASHFLOW_PRODUCTION_DEPLOYMENT_ID || '',
    frontend: resolve(ROOT, 'index.html'), initializeFunction: 'setupCashflowDatabase',
    verifyFunction: 'verifyCashflowSchema' };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item === '--dry-run') result.dryRun = true;
    else if (item === '--bootstrap-auth') result.bootstrapAuth = true;
    else if (item.startsWith('--')) {
      const key = item.slice(2).replaceAll('-', '');
      const value = argv[++i];
      const map = { name: 'name', state: 'state', output: 'output', productionendpoint: 'productionEndpoint',
        productionspreadsheetid: 'productionSpreadsheetId', productionscriptid: 'productionScriptId', productiondeploymentid: 'productionDeploymentId', frontend: 'frontend', initializefunction: 'initializeFunction',
        verifyfunction: 'verifyFunction', auth: 'auth' };
      if (!map[key] || value === undefined) throw new Error(`Unknown or incomplete option: ${item}`);
      result[map[key]] = value;
    } else throw new Error(`Unexpected argument: ${item}`);
  }
  if (!result.name) throw new Error('--name is required.');
  return result;
}

async function loadState(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

async function saveState(path, state) {
  await mkdir(resolve(path, '..'), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(publicState(state), null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

function accessToken({ auth, bootstrapAuth }) {
  if (process.env.CASHFLOW_GOOGLE_ACCESS_TOKEN) return process.env.CASHFLOW_GOOGLE_ACCESS_TOKEN;
  if (auth !== 'gcloud') throw new Error('Only --auth gcloud or CASHFLOW_GOOGLE_ACCESS_TOKEN is supported.');
  if (bootstrapAuth) {
    execFileSync('gcloud', ['auth', 'application-default', 'login'], { stdio: 'inherit' });
  }
  try {
    return execFileSync('gcloud', ['auth', 'application-default', 'print-access-token'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
  } catch {
    throw new Error('OAuth unavailable. Run --bootstrap-auth once, then rerun the provisioner.');
  }
}

class GoogleApi {
  constructor(token) { this.token = token; }
  async call(url, method, body) {
    const response = await fetch(url, { method, headers: { Authorization: `Bearer ${this.token}`,
      'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await response.text();
    let payload; try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
    return assertSuccessfulGoogleResponse(response.ok, payload);
  }
  createSpreadsheet(title) { return this.call('https://sheets.googleapis.com/v4/spreadsheets', 'POST',
    { properties: { title } }); }
  createProject(title) { return this.call('https://script.googleapis.com/v1/projects', 'POST', { title }); }
  updateContent(scriptId, files) { return this.call(`https://script.googleapis.com/v1/projects/${encodeURIComponent(scriptId)}/content`, 'PUT', { files }); }
  createVersion(scriptId) { return this.call(`https://script.googleapis.com/v1/projects/${encodeURIComponent(scriptId)}/versions`, 'POST', { description: `Staging ${PROVISIONER_VERSION}` }); }
  createDeployment(scriptId, versionNumber) { return this.call(`https://script.googleapis.com/v1/projects/${encodeURIComponent(scriptId)}/deployments`, 'POST',
    { versionNumber, manifestFileName: 'appsscript.json', description: 'CashFlow isolated staging deployment' }); }
  getSpreadsheet(spreadsheetId) { return this.call(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,properties(title)`, 'GET'); }
  getProject(scriptId) { return this.call(`https://script.googleapis.com/v1/projects/${encodeURIComponent(scriptId)}`, 'GET'); }
  getDeployment(scriptId, deploymentId) { return this.call(`https://script.googleapis.com/v1/projects/${encodeURIComponent(scriptId)}/deployments/${encodeURIComponent(deploymentId)}`, 'GET'); }
  async preflight() {
    await this.call('https://script.googleapis.com/v1/projects?pageSize=1', 'GET');
    await this.call('https://sheets.googleapis.com/$discovery/rest', 'GET');
  }
  run(scriptId, functionName, parameters = []) { return this.call(`https://script.googleapis.com/v1/scripts/${encodeURIComponent(scriptId)}:run`, 'POST',
    { function: functionName, parameters, devMode: false }); }
}

async function backendFiles() {
  const names = (await readdir(BACKEND_DIR)).filter(name => name.endsWith('.gs') || name === 'appsscript.json').sort();
  const files = [];
  for (const name of names) {
    const source = await readFile(join(BACKEND_DIR, name), 'utf8');
    files.push({ name, type: name.endsWith('.json') ? 'JSON' : 'SERVER_JS', source });
  }
  return files;
}

function deploymentUrl(deployment) {
  const entry = (deployment.entryPoints || []).find(item => item.entryPointType === 'WEB_APP');
  return entry?.webApp?.url || '';
}

// Database initialization requires an allowlisted Google identity.
const originalRun = GoogleApi.prototype.run;
GoogleApi.prototype.run = function runWithStagingIdentity(scriptId, functionName, parameters = []) {
  if (functionName === 'configureSpreadsheetId') {
    const email = assertSafeStagingAdminEmail(process.env.CASHFLOW_STAGING_ADMIN_EMAIL || '');
    return originalRun.call(this, scriptId, 'configureAllowedUsers', [email])
      .then(() => originalRun.call(this, scriptId, functionName, parameters));
  }
  return originalRun.call(this, scriptId, functionName, parameters);
};

export async function provision(options) {
  assertLocalStagingPath(options.state);
  assertLocalStagingPath(options.output);
  assertSafeProductionEndpoint(options.productionEndpoint);
    // A dry-run only validates the local isolation plan. It must not require
    // staging credentials because no Google resource or execution is touched.
    if (!options.dryRun) {
        assertSafeStagingAdminEmail(process.env.CASHFLOW_STAGING_ADMIN_EMAIL || '');
    }
  const state = await loadState(options.state);
  const plan = buildProvisionPlan({ state, name: options.name, productionEndpoint: options.productionEndpoint,
    productionSpreadsheetId: options.productionSpreadsheetId,
    productionScriptId: options.productionScriptId,
    productionDeploymentId: options.productionDeploymentId });
  if (options.dryRun) {
    // Dry-run is a local isolation check and must never request a token or
    // start OAuth, even when --bootstrap-auth is also supplied.
    return { dryRun: true, plan };
  }
  const token = accessToken(options);
  if (!token) throw new Error('OAuth access token is empty.');
  const api = new GoogleApi(token);
  await api.preflight();
  const next = { ...state, version: PROVISIONER_VERSION, environment: 'staging', name: options.name,
    createdAt: state.createdAt || new Date().toISOString() };
  if (!next.spreadsheetId) {
    const spreadsheet = await api.createSpreadsheet(`${options.name} STAGING`);
    next.spreadsheetId = assertSafeSpreadsheetId(spreadsheet.spreadsheetId, options.productionSpreadsheetId);
    await saveState(options.state, next);
  }
  if (!next.scriptId) {
    const project = await api.createProject(`${options.name} STAGING`);
    next.scriptId = project.scriptId;
    await saveState(options.state, next);
  }
  const stagingTitle = `${options.name} STAGING`;
  const spreadsheetMetadata = await api.getSpreadsheet(next.spreadsheetId);
  assertStagingSpreadsheetMetadata(spreadsheetMetadata, next.spreadsheetId, stagingTitle, options.productionSpreadsheetId);
  const scriptMetadata = await api.getProject(next.scriptId);
  assertStagingScriptMetadata(scriptMetadata, next.scriptId, stagingTitle, options.productionScriptId);
  if (next.deploymentId) {
    const deploymentMetadata = await api.getDeployment(next.scriptId, next.deploymentId);
    assertStagingDeploymentMetadata(deploymentMetadata, next.deploymentId, options.productionDeploymentId);
    const verifiedEndpoint = assertSafeStagingEndpoint(deploymentUrl(deploymentMetadata), options.productionEndpoint);
    if (next.stagingEndpoint && next.stagingEndpoint !== verifiedEndpoint) throw new Error('Provisioning state staging endpoint could not be verified.');
    next.stagingEndpoint = verifiedEndpoint;
  }
  await api.updateContent(next.scriptId, await backendFiles());
  if (!next.versionNumber) {
    const version = await api.createVersion(next.scriptId);
    next.versionNumber = Number(version.versionNumber);
    await saveState(options.state, next);
  }
  if (next.deploymentId && !next.stagingEndpoint) {
    const deployment = await api.getDeployment(next.scriptId, next.deploymentId);
    next.stagingEndpoint = assertSafeStagingEndpoint(deploymentUrl(deployment), options.productionEndpoint);
    await saveState(options.state, next);
  } else if (!next.deploymentId && next.stagingEndpoint) {
    throw new Error('Provisioning state has an endpoint without a deployment ID.');
  } else if (!next.deploymentId) {
    const deployment = await api.createDeployment(next.scriptId, next.versionNumber);
    assertStagingDeploymentMetadata(deployment, deployment.deploymentId, options.productionDeploymentId);
    next.deploymentId = deployment.deploymentId;
    next.stagingEndpoint = assertSafeStagingEndpoint(deploymentUrl(deployment), options.productionEndpoint);
    await saveState(options.state, next);
  }
  if (!next.initialized) {
    await api.run(next.scriptId, 'configureSpreadsheetId', [next.spreadsheetId]);
    await api.run(next.scriptId, options.initializeFunction);
    next.initialized = true;
    await saveState(options.state, next);
  }
  if (!next.verified) {
    await api.run(next.scriptId, options.verifyFunction);
    next.verified = true;
    await saveState(options.state, next);
  }
  next.frontendLaunchUrl = buildFrontendLaunchUrl(options.frontend, next.stagingEndpoint);
  await saveState(options.state, next);
  await mkdir(resolve(options.output, '..'), { recursive: true });
  await writeFile(options.output, `${next.frontendLaunchUrl}\n`, { mode: 0o600 });
  return publicState(next);
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] || '')) {
  try { console.log(JSON.stringify(await provision(args(process.argv.slice(2))), null, 2)); }
  catch (error) { console.error(`Provisioning stopped safely: ${error.message}`); process.exitCode = 1; }
}
