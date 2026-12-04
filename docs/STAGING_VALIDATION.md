# Staging Validation Setup

## Automated provisioning

The local provisioner is [staging-provisioner.mjs](../tools/staging-provisioner.mjs).
It creates newly named staging resources, uploads the backend source and
manifest, creates a version/deployment, configures the staging Spreadsheet ID,
initializes/verifies the schema, and writes a local frontend launch URL.
Before any create operation it validates the state path, HTTPS production
comparison endpoint, dummy staging administrator, OAuth token, and read-only
Google API preflight checks.

### Prerequisites and command

Requires Node.js 18+, `gcloud` (or `CASHFLOW_GOOGLE_ACCESS_TOKEN`), and a
Google Cloud project with Sheets, Apps Script, and Apps Script Execution APIs
enabled. Run from the repository root:

```text
$env:CASHFLOW_STAGING_ADMIN_EMAIL = '<dummy-staging-admin-email>'
node tools/staging-provisioner.mjs --dry-run --name CashFlow-Staging --production-endpoint <production-exec-url> --production-spreadsheet-id <production-spreadsheet-id>
node tools/staging-provisioner.mjs --bootstrap-auth --name CashFlow-Staging --production-endpoint <production-exec-url> --production-spreadsheet-id <production-spreadsheet-id>
```

The first command only validates the local isolation plan. It does not request a token, start OAuth, or contact Google, even if `--bootstrap-auth` is accidentally supplied. The second command performs normal provisioning and may use Google's normal OAuth consent flow. The production URL is
used only for local comparison and is never requested. Tokens are never logged
or stored. Resource IDs and the staging endpoint are stored in the Git-ignored
`.staging/provisioning-state.json`; the frontend launch URL is written to
`.staging/frontend-staging-launch.txt`.

For stronger identity separation, also provide
`CASHFLOW_PRODUCTION_SCRIPT_ID` and `CASHFLOW_PRODUCTION_DEPLOYMENT_ID`, or pass
`--production-script-id` and `--production-deployment-id`. Reused staging
Spreadsheet, Script, and deployment resources are fetched and their metadata
is checked before backend content is updated. A mismatch stops provisioning.

Rerunning with the same state file reuses recorded resources and does not create
another Spreadsheet or Apps Script project. If a partial run stops, rerun with
the same `--state` path. Resolve authorization or setup errors before retrying.

For cleanup, record the state file's Spreadsheet, Script, and deployment IDs,
then manually delete or archive those staging resources in Google Drive/Apps
Script and remove the local `.staging/` directory. Never use this provisioner
against production resources.

The application has one production endpoint by default. Staging is explicit
and fail-closed: it never falls back to production when the staging endpoint
is missing or invalid.

## Configure a staging deployment

1. Duplicate the production Apps Script project and use a new test Spreadsheet.
2. Configure the staging Script Property `CASHFLOW_SPREADSHEET_ID_V1` with the
   staging Spreadsheet ID.
3. Configure only test accounts in the staging allowlist.
4. Deploy the copied Apps Script as a separate web app and record its `/exec`
   URL. Do not put credentials or session tokens in the URL.
5. Open the frontend with:

   ```text
   index.html?cashflow_env=staging&cashflow_staging_url=<URL-encoded-staging-exec-url>
   ```

The endpoint must be HTTPS. If `cashflow_env=staging` is selected without an
explicit endpoint, or if the endpoint equals the production endpoint,
`js/config.js` throws before `js/api.js` can issue a request. Production is
selected only when staging is not explicitly chosen and no staging endpoint is
present; a staging endpoint without `cashflow_env=staging` also fails closed.

## Manifest interpretation

The current manifest uses `USER_DEPLOYING` and `ANYONE_ANONYMOUS`. This matches
the existing custom username/password and token flow: anonymous web-app access
is needed to reach login/register, while every protected action is gated by
`resolveApiIdentity_` and an issued session token. The configured Spreadsheet
is accessed by the deploying service identity through Script Properties.

`backend/apps-script/Config.gs` contains older comments describing a
Google-account-only `USER_ACCESSING` deployment. Those comments do not match
the active custom-auth architecture. Do not change the production manifest as
part of staging setup; clone the project first, then verify the cloned
deployment with an isolated test Spreadsheet and test accounts.

## Required staging checks

- Use a test account only.
- Create, update, void, refresh, and reopen from two independent browsers.
- Verify the same `clientRef`, transaction ID, status, and version on both.
- Simulate a failed response after commit and confirm retry does not duplicate.
- Confirm a voided row remains absent after refresh and reopening.
- Keep the staging Spreadsheet separate from every production Spreadsheet.

## Step-by-step staging execution

Complete these steps in an isolated Google account/project context where
possible. Do not open the production `/exec` URL while testing.

1. Clone the Apps Script project containing `backend/apps-script/`; do not edit
   the production project or its deployment.
2. Create a new blank staging Spreadsheet. It must not contain production rows.
3. In the cloned Apps Script editor, set Script Property
   `CASHFLOW_SPREADSHEET_ID_V1` by running `configureSpreadsheetId('<staging
   Spreadsheet ID>')` (or `configureCurrentSpreadsheet()` when the clone is
   bound to that blank Spreadsheet). Then run the existing schema setup/check
   function from the clone and verify all required sheets before registering
   users.
4. Configure only dummy staging identities in the clone's allowlist. Do not add
   production users or reuse production passwords/tokens.
5. Deploy the clone as a separate web app using the manifest's existing
   `USER_DEPLOYING` / `ANYONE_ANONYMOUS` custom-auth contract. Record its new
   HTTPS `/exec` URL without putting credentials or tokens in the URL.
6. Launch the frontend explicitly with:

   ```text
   index.html?cashflow_env=staging&cashflow_staging_url=<URL-encoded-staging-exec-url>
   ```

7. Before creating data, verify that the endpoint is the clone URL and that the
   staging Spreadsheet is the only Spreadsheet receiving rows. Stop if a
   production account, row, endpoint, or Spreadsheet is observed.

## Full staging validation checklist

Use two independent browser profiles/devices, `Laptop` and `Mobile`, and dummy
accounts only. Record transaction ID, `clientRef`, status, version, and the
observed staging Spreadsheet row for each case.

### Environment and identity

- [ ] Launch with `cashflow_env=staging` and the clone's HTTPS URL.
- [ ] Confirm the staging Spreadsheet and deployment URL differ from production.
- [ ] Register a new dummy account; do not use a production account.
- [ ] Register/login, logout/login, and verify owner-only data isolation.
- [ ] Confirm an invalid/missing staging endpoint fails before any request.

### Transaction lifecycle

- [ ] Create online; verify one backend row, one `clientRef`, and queue removal.
- [ ] Update; refresh both clients and verify newest value/version.
- [ ] Perform rapid updates; verify the final payload wins without duplicate rows.
- [ ] Delete/void; verify status `voided` and absence after refresh, reopen, and
      a later sync.
- [ ] Repeat delete/void and verify idempotency.

### Offline, retry, and reload

- [ ] Offline create followed by delete before reconnect; verify no later create.
- [ ] Offline create/update followed by reconnect; verify the queue drains once.
- [ ] Failed request leaves the queue durable; retry removes only acknowledged work.
- [ ] Timeout after backend commit retries without a duplicate transaction.
- [ ] Reload/reopen with pending work; verify queue and local state recover safely.

### Two-device and ordering

- [ ] Create on `Laptop`, sync, refresh `Mobile`, and compare the record.
- [ ] Update during refresh; verify stale response cannot overwrite newer data.
- [ ] Delete while the other client has a delayed response; verify no restoration.
- [ ] Trigger concurrent syncs; verify consistent state and no lost queue items.
- [ ] If staging is unavailable, mark backend/multi-device cases **not run**.

### Backup and restore

- [ ] Export backup using staging dummy data only.
- [ ] Restore only into staging; verify IDs, statuses, and ownership.
- [ ] Confirm backup/restore never contacts production and never uses production data.

## Evidence and stop conditions

Keep the staging URL, dummy account names, Spreadsheet ID, timestamps, and
results in a private staging record; never commit passwords or tokens. Stop if
any request targets production, staging returns production data, or the
Spreadsheet identity cannot be verified. Credentials, a Spreadsheet, and a
deployment are not provided by this repository and must be created manually.

## Staging authentication diagnostics

For a staging clone, set Script Property `CASHFLOW_APP_URL_V1` to the staging frontend URL before testing password-reset email links. Otherwise the application uses the production URL fallback intended for the production deployment. Run `kirimTesEmailCashflow('<dummy-staging-recipient>')` only with an explicit staging test recipient; the helper has no hardcoded recipient.
