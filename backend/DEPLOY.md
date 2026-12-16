# Deploy (API + UI) — not a monorepo on GitHub

## Fee receipt Pakistan dates (16 December 2026)

Deploy the API and frontend together for this fix (API first), then reload cashier tabs. Older cached web forms are rejected with an explicit reload message until refreshed; HTTP submissions must include the verified Pakistan confirmation day. Direct C# desktop callers retain their shared date contract and still undergo service-side date/permission validation. No database migration or historical receipt correction is part of this change. No production deployment was performed by the local verification checks.

The Receive Fee textbox obtains Pakistan today and fresh cashier permissions from the authenticated, non-cacheable `GET /api/student/receive-fee/date-context`. It refreshes when opened, on focus/visibility return, at Pakistan midnight, at most every minute while open, and before confirmation/submission. A failed lookup blocks collection with a Retry action; it never guesses using the cashier PC's calendar. An untouched default advances to today, including for backdating users; only an explicitly chosen backdate is retained.

The POST sends the exact textbox `date` as `YYYY-MM-DD`, plus `confirmedPakistanToday` to detect a midnight race even for authorized backdating. The API rechecks the active user's receiving/backdating grants and Pakistan today, including immediately before inserting inside the transaction. Missing dates, timestamps/offsets, future dates, and unauthorized previous dates are rejected; dates are never silently replaced. A date conflict returns HTTP 409 with `data.code = fee_date_invalid`, refreshes the modal, and requires a new confirmation without automatically retrying a payment. Old cashier clients also cannot backdate through the API.

Successful receipts stage a `FeeReceiptReceive` audit entry in the same transaction, recording the submitted/saved date, Pakistan receipt time, verified confirmation day, and backdating permission. The response, receipt print date, and notification link use that saved calendar date. Existing receipt edit/void flows remain separate.

Regression checks (local only, from `backend` unless noted):

```powershell
dotnet build tools/FeeReceiptDateChecks/FeeReceiptDateChecks.csproj --artifacts-path .codex-build/fee-date -m:1
dotnet .codex-build/fee-date/bin/FeeReceiptDateChecks/debug/FeeReceiptDateChecks.dll
# From frontend:
node --test tests/feeReceiveDate.test.mjs
npm run build -- --outDir ../backend/.codex-build/fee-date-frontend
# Back in backend; uses isolated headless Chrome and intercepts every API request:
node tools/FeeReceiptDateChecks/browser-smoke.mjs
```

The C# checks create/drop a randomly named database only after verifying the configured SQL server is local; they never run against a hosted campus. They reproduce 16 December at 08:11 PKT with a UTC-8 host date, test midnight before/during submission, fresh permissions and manual backdating, and verify stored/returned/audited dates plus transaction rollback. Browser evidence and build/check logs are retained under `artifacts/fee-date-investigation` in the workspace root. The original read-only GT investigation is `gt-receipts-5031-5032-readonly.json` there.

The signed-in Demo browser checks also passed all 24 checks against the isolated local API and actual `dbSoftelligentSchoolDemo` data. They verified the disabled cashier field with a deliberately wrong browser clock/timezone, actual saved/printed dates, midnight confirmation cancellation, real HTTP 409 handling, lookup failure/recovery, and live grant/revocation of backdating permission. Evidence is `demo-edge-cases.json` and `demo-cashier-date.png`. The Rs 1 test receipts were voided, the original family balance restored, the temporary cashier disabled, and the original login restored. These checks wrote only to Demo; the GT investigation remained read-only. Direct SQL from the Windows legacy client encountered a TLS handshake timeout, so persistence was verified through independent receipt search/reprint API database reads.

## Employee notifications on Plesk: App_Data credential

**Database rollout completed on 5 December 2026 at 14:49 PKT, explicitly requested by the user.** Both separate migrations, `20261205082415_AddSubjectMasterIsActive` and `20261205090000_AddEmployeePush`, were applied and verified on all 10 hosted campuses: citi, dc, demo, gt, main, mc, mt, nc, pc and wtl. The independent subject change stays in its own migration/history entry. The local SQL Express database and AcademicContext were outside this rollout. API/frontend deployment and credential upload remain with the user; delivery was not enabled. Audit: `artifacts/employee-push-migration-20261205-094917.json`; log: `employee-push-production-migration.log`.

The reviewed runner is `scripts/Invoke-EmployeePushMigration.ps1`: default is read-only preflight for hosted campuses; `-Apply` runs the employee migration, and `-IncludeSubjectMigration` explicitly includes the separate nullable subject column/history migration. It preflights every selected database first, validates existing/adopted schema, and verifies schema/permission/history inside each campus transaction before committing. Fresh/repeat behavior was tested on a disposable fixed-local-server fixture and the fixture was dropped. No application is started by this runner.

Employee push supports the following server layout. **API root means the directory containing the deployed `School.API.dll` and existing `web.config`**, which is also the configured API FTP user's login root. It does not mean the frontend directory or a nested ASP.NET `wwwroot` static-assets directory.

```text
API root/
  School.API.dll
  web.config
  appsettings.json
  App_Data/
    sbs-employee-firebase-admin.json
```

Local original key: `C:\Users\Lenovo\.school-secrets\sbs-employee-firebase-admin.json`.
Prepared upload directory: `C:\Users\Lenovo\.school-secrets\employee-push-upload\App_Data`.
Upload that directory to the **API root** using Plesk File Manager or FTPS. Resulting relative server file path: **`App_Data/sbs-employee-firebase-admin.json`**. The actual absolute Plesk disk path is hosting-account-specific and is not needed in configuration. Do not upload the key to a public downloads/APK folder or commit it.

Merge this section into the existing **server** `appsettings.json`; keep all existing connection strings and settings:

```json
"EmployeePush": {
  "Enabled": false,
  "ProjectId": "sbs-employee-portal",
  "ServiceAccountPath": "App_Data/sbs-employee-firebase-admin.json",
  "RegistryCampus": "main"
}
```

The API resolves this relative path against `ContentRootPath`, not the process working directory. Existing external absolute paths still work. Local Development configuration retains the original private external path and delivery remains disabled. Deploy deliberately preserves server `appsettings*.json` and `web.config`; production settings must be edited on the host.

Deploy the API/frontend with push disabled. Before activation, back up and apply the reviewed employee-push migration to every campus database used by the worker, including the central registry campus `main`. Prepared push-only idempotent SQL: `../employee-app/artifacts/employee-push-migration.sql`; the migration is `20261205090000_AddEmployeePush`. Campus databases are not automatically migrated by API startup. Preserve the independent subject migration/work; it is not a credential/deployment setting.

Give the API application's existing IIS identity read access to the key; it does not require write access. Keep the IIS `App_Data` hidden-segment protection enabled. The API also returns 404 for `/App_Data` requests, but IIS static-file protection must remain in place. A harmless temporary text file can be used to verify HTTP access is blocked without fetching the actual key. Never serve this folder through a static-files mapping.

After the key, database migrations and API deployment are in place, set `EmployeePush:Enabled=true` on the server and restart/recycle the API application. The hosted worker then dispatches queued notifications while the API process is running. On shared hosting, confirm application-pool idle/start behavior with the host; a stopped/idle API cannot run its background worker. Announcements stored while push is disabled are not sent retroactively. The employee must sign in and enable/reconnect Notifications in build 6.

`App_Data` and Admin/service-account JSON files are excluded from source control and MSBuild publish output. The FTP uploader prunes `App_Data` directories and rejects Admin/service-account filenames, and does not delete remote folders, so ordinary deployments preserve the separately uploaded key. These protections do not replace server permissions/backups.

Offline repeatable checks (no FTP connection or production writes):

```powershell
dotnet run --project tools/EmployeePushChecks/EmployeePushChecks.csproj
python scripts/test_ftp_site.py
```

Production continuous deployment is **two separate GitHub repos**. Pushing only a local workspace remote (e.g. `school-academics`) does **not** deploy.

| App | GitHub repo (CD runs here) | Git remote (typical) | Actions |
|-----|----------------------------|----------------------|---------|
| **API** | [SoftelligentSchoolSuitePro-API](https://github.com/jazib-geek/SoftelligentSchoolSuitePro-API/actions) | `suite-api` | `/.github/workflows/deploy.yml` |
| **UI** | [SoftelligentSchoolSuitePro-UI](https://github.com/jazib-geek/SoftelligentSchoolSuitePro-UI/actions) | `suite-ui` | `/.github/workflows/deploy.yml` |

Local folder layout may group `backend/` and `frontend/` together; **treat them as two products** for git push.

## Always verify on every release push

Before you consider a release done, complete this checklist:

1. **Commit** on `master` in your dev repo (if you use one).
2. **Push the repo that actually hosts CD** (subtree from this workspace):
   - API changes → push **`suite-api`** `master`
   - UI changes → push **`suite-ui`** `master`
3. **Open Actions** and confirm a new workflow run started:
   - API: https://github.com/jazib-geek/SoftelligentSchoolSuitePro-API/actions
   - UI: https://github.com/jazib-geek/SoftelligentSchoolSuitePro-UI/actions
4. **Build** job green, then **deploy** job green (API deploy needs IIS stop — `web.config` → `web1.config`, `app_offline.htm`, wait, FTP upload, restore).
5. **Smoke-test** production API and UI in the browser.

If API deploy fails with FTP **550 / file in use**, check the deploy job log for **Stop IIS app** and **Start IIS app**. On the server, ensure `web.config` exists (not stuck as only `web1.config`) and remove stray `app_offline.htm`.

## Push commands (from dev workspace root)

Interactive check-in (asks backend, frontend, or both, then a commit message, commits only those folders, pushes `origin` `master`, and starts the subtree deploy):

```powershell
.\Publish-Web.cmd
```

Subtree-only helper (does not commit):

```powershell
.\backend\scripts\Push-SuiteDeploy.ps1 -Api          # backend only
.\backend\scripts\Push-SuiteDeploy.ps1 -Ui           # frontend only
.\backend\scripts\Push-SuiteDeploy.ps1 -Api -Ui      # both
```

Manual subtree (same as script):

```powershell
git subtree split --prefix=backend -b api-release-push
git push suite-api api-release-push:master

git subtree split --prefix=frontend -b frontend-ui-release
git push suite-ui frontend-ui-release:master
```

## Secrets (API repo — SoftelligentSchoolSuitePro-API)

| Secret | Required | Value |
|--------|----------|--------|
| `FTP_SERVER` | Yes | FTP **hostname only** (e.g. `myhostingserver.com`) — not `sciencebaseschool.com` unless that host is literally your FTP server name |
| `FTP_USERNAME` | Yes | Site-scoped user (e.g. `ftp_sbs_root`) whose login folder **is** the API site |
| `FTP_PASSWORD` | Yes | |
| `FTP_PROTOCOL` | No | `ftp` (default) or `ftps` |

**Remove** (not used by current workflow; old values caused `cd sciencebaseschool.com` → 550):

- `FTP_REMOTE_DIR`
- `FTP_API_REMOTE_DIR`

Upload path = **FTP account home** (root of that login). No subfolder `cd`.

Deploy flow (see `scripts/ci-deploy-api-ftp.sh`): `app_offline.htm` → rename `web.config` → `web1.config` → FTP upload (excludes `appsettings*.json`, `web.config`) → restore step removes offline file and `web1.config` → `web.config`.

## API CD implementation (do not regress)

| Piece | Location |
|-------|----------|
| Workflow | `backend/.github/workflows/deploy.yml` → root on Suite API repo |
| Stop + upload | `scripts/ci-deploy-api-ftp.sh` — FTP login **root only**, Python `ftplib` upload (no `SITE CHMOD`; IIS rejects it). `scripts/ftp_site.py` |
| Restore site | `scripts/ci-restore-api-ftp.sh` — `always()` in workflow |
| Push helper | `scripts/Push-SuiteDeploy.ps1 -Api` |

FTP user **home** = API site folder (`ftp_sbs_root` on Plesk). **`FTP_SERVER`** = hosting FTP hostname only (e.g. `myhostingserver.com`).
