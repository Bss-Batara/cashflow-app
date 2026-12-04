import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { provision } from '../tools/staging-provisioner.mjs';
import { assertSafeProjectTitle, assertSafeSpreadsheetId,
  assertSafeStagingEndpoint, buildFrontendLaunchUrl,
  assertSafeStagingAdminEmail, assertSuccessfulGoogleResponse, assertSafeProductionEndpoint,
  assertStagingSpreadsheetMetadata, assertStagingScriptMetadata, assertStagingDeploymentMetadata,
  buildProvisionPlan, publicState, STATE_OWNER } from '../tools/staging-provisioner-lib.mjs';

test('rejects production-equivalent staging endpoint', () => {
  assert.throws(() => assertSafeStagingEndpoint(
    'https://script.example/exec', 'https://script.example/exec'));
});

test('requires HTTPS and separates staging spreadsheet identity', () => {
  assert.throws(() => assertSafeStagingEndpoint('http://stage.example/exec', 'https://prod.example/exec'));
  assert.throws(() => assertSafeStagingEndpoint('https://user:pass@stage.example/exec', 'https://prod.example/exec'));
  assert.throws(() => assertSafeStagingEndpoint('https://stage.example/exec?token=secret', 'https://prod.example/exec'));
  assert.throws(() => assertSafeSpreadsheetId('staging-spreadsheet-id-123456', 'staging-spreadsheet-id-123456'));
  assert.equal(assertSafeSpreadsheetId('stage_sheet_12345678901234567890', 'prod_sheet_12345678901234567890'),
    'stage_sheet_12345678901234567890');
});

test('builds explicit staging frontend launch URL', () => {
  const url = new URL(buildFrontendLaunchUrl('file:///cashflow/index.html', 'https://stage.example/exec'));
  assert.equal(url.searchParams.get('cashflow_env'), 'staging');
  assert.equal(url.searchParams.get('cashflow_staging_url'), 'https://stage.example/exec');
});

test('rejects production project names and unsafe state', () => {
  assert.throws(() => assertSafeProjectTitle('CashFlow Production Clone'));
  assert.throws(() => buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: '', state: {} }));
  assert.throws(() => buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: 'https://prod.example/exec',
    state: { environment: 'production' } }));
});

test('reuses only staging state for an idempotent rerun', () => {
  const plan = buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: 'https://prod.example/exec',
    state: { environment: 'staging', name: 'CashFlow Staging', managedBy: STATE_OWNER, spreadsheetId: 'stage_sheet_12345678901234567890',
      scriptId: 'script-id', deploymentId: 'deployment-id' } });
  assert.equal(plan.existingSpreadsheetId, 'stage_sheet_12345678901234567890');
  assert.equal(plan.existingScriptId, 'script-id');
  assert.equal(plan.existingDeploymentId, 'deployment-id');
});

test('requires explicit dummy staging administrator and owned state', () => {
  assert.throws(() => assertSafeStagingAdminEmail('not-an-email'));
  assert.equal(assertSafeStagingAdminEmail('Dummy.Stage@example.test'), 'dummy.stage@example.test');
  assert.throws(() => buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: 'https://prod.example/exec',
    state: { environment: 'staging', name: 'CashFlow Staging', scriptId: 'unverified-script' } }));
  const state = publicState({ environment: 'staging', name: 'CashFlow Staging' });
  assert.equal(state.managedBy, STATE_OWNER);
});

test('fails closed on HTTP and HTTP-200 execution errors', () => {
  assert.throws(() => assertSuccessfulGoogleResponse(false, { error: { code: 403 } }));
  assert.throws(() => assertSuccessfulGoogleResponse(true, { error: { message: 'script failed' } }));
  assert.deepEqual(assertSuccessfulGoogleResponse(true, { spreadsheetId: 'stage-id' }), { spreadsheetId: 'stage-id' });
});

test('requires an HTTPS production comparison endpoint', () => {
  assert.throws(() => assertSafeProductionEndpoint('http://prod.example/exec'));
  assert.equal(assertSafeProductionEndpoint('https://prod.example/exec'), 'https://prod.example/exec');
});

test('rejects tampered state containing production resource IDs', () => {
  const base = { environment: 'staging', name: 'CashFlow Staging', managedBy: STATE_OWNER };
  assert.throws(() => buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: 'https://prod.example/exec',
    productionSpreadsheetId: 'prod-sheet-id', state: { ...base, spreadsheetId: 'prod-sheet-id' } }));
  assert.throws(() => buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: 'https://prod.example/exec',
    productionScriptId: 'prod-script-id', state: { ...base, scriptId: 'prod-script-id' } }));
  assert.throws(() => buildProvisionPlan({ name: 'CashFlow Staging', productionEndpoint: 'https://prod.example/exec',
    productionDeploymentId: 'prod-deployment-id', state: { ...base, deploymentId: 'prod-deployment-id' } }));
});

test('rejects wrong reused resource metadata', () => {
  assert.throws(() => assertStagingSpreadsheetMetadata(
    { spreadsheetId: 'stage_sheet_12345678901234567890', properties: { title: 'Other' } },
    'stage_sheet_12345678901234567890', 'CashFlow Staging STAGING'));
  assert.throws(() => assertStagingScriptMetadata(
    { scriptId: 'other-script', title: 'CashFlow Staging STAGING' },
    'stage-script', 'CashFlow Staging STAGING'));
  assert.throws(() => assertStagingDeploymentMetadata(
    { deploymentId: 'other-deployment' }, 'stage-deployment'));
});

test('accepts verified staging resource metadata and rejects production comparators', () => {
  const spreadsheet = { spreadsheetId: 'stage_sheet_12345678901234567890', properties: { title: 'CashFlow Staging STAGING' } };
  const script = { scriptId: 'stage-script', title: 'CashFlow Staging STAGING' };
  const deployment = { deploymentId: 'stage-deployment' };
  assert.equal(assertStagingSpreadsheetMetadata(spreadsheet, spreadsheet.spreadsheetId, 'CashFlow Staging STAGING', 'prod-sheet'), spreadsheet);
  assert.equal(assertStagingScriptMetadata(script, script.scriptId, 'CashFlow Staging STAGING', 'prod-script'), script);
  assert.equal(assertStagingDeploymentMetadata(deployment, deployment.deploymentId, 'prod-deployment'), deployment);
  assert.throws(() => assertStagingScriptMetadata(script, script.scriptId, 'CashFlow Staging STAGING', 'stage-script'));
  assert.throws(() => assertStagingDeploymentMetadata(deployment, deployment.deploymentId, 'stage-deployment'));
});
test('dry-run does not require staging credentials or contact Google', async () => {
 const stagingDir = fileURLToPath(new URL('../.staging/', import.meta.url));
 const result = await provision({
  dryRun: true,
  state: join(stagingDir, 'dry-run-state.json'),
  output: join(stagingDir, 'dry-run-launch.txt'),
  name: 'CashFlow Staging',
  productionEndpoint: 'https://prod.example/exec',
  productionSpreadsheetId: 'prod-sheet-id',
  productionScriptId: 'prod-script-id',
  productionDeploymentId: 'prod-deployment-id'
 });
 assert.equal(result.dryRun, true);
 assert.equal(result.plan.environment, 'staging');
});

test('dry-run ignores bootstrap-auth without requesting OAuth', async () => {
 const stagingDir = fileURLToPath(new URL('../.staging/', import.meta.url));
 const result = await provision({
  dryRun: true,
  bootstrapAuth: true,
  state: join(stagingDir, 'dry-run-bootstrap-state.json'),
  output: join(stagingDir, 'dry-run-bootstrap-launch.txt'),
  name: 'CashFlow Staging',
  productionEndpoint: 'https://prod.example/exec',
  productionSpreadsheetId: 'prod-sheet-id',
  productionScriptId: 'prod-script-id',
  productionDeploymentId: 'prod-deployment-id'
 });
 assert.equal(result.dryRun, true);
 assert.equal(result.plan.environment, 'staging');
});
