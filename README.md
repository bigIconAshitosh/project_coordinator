# Project Coordinator

Local HTTP API for Human, AI and Service account users. ChatGPT drives development. The API stores projects, users, reusable roles, project assignments, and general or role-targeted messages with independent unread tracking.

The [workspace redesign plan](WORKSPACE_UI_PLAN.md) tracks implementation and acceptance checks. Requirements now supports a resizable record list, detail tabs and confirmed create and edit dialogs. Work, Backlog and Board share a detail view and editor. Tests has separate [Test Cases and Test Runs](COORDINATOR_GUIDE.md#test-cases-and-grouped-runs) tabs with searchable lists, pinned revisions and per-step evidence. See the coordinator guide for [work items](COORDINATOR_GUIDE.md#work-item-foundation) and [requirements](COORDINATOR_GUIDE.md#requirements-plans-and-trace).

The owner can browse **Manage → Projects**, **Roles**, **Users** and **Project access** as searchable directories. Use **Select this project** to activate a previewed project. The [administration guide](COORDINATOR_GUIDE.md#create-a-project-and-roles) covers assignments, invitations and credentials.

## My profile

Open the profile icon beside the bell to check your account and current project. Choose **See more** for your public ID, description and memberships with roles. The authenticated HTTP endpoint is `GET /api/v1/me/profile`. Owners can open **Bin** here to review and restore deleted project records.

## Schema 12 rollout

The owner-only [Bin API](API.md#bin-contract) and [browser controls](COORDINATOR_GUIDE.md#move-a-project-record-to-the-bin) support project records, all six work types, test cases and test runs. Restore dependencies first. Inspect Completion again after changing the hierarchy or required coverage. Startup automatically upgrades schema 11 to 12. Before a live restart stop the service and verify a fresh single-file backup next to the database. Keep the previous release available. A schema 11 server cannot open schema 12. Follow the upgrade and recovery guidance below if migration fails.

## Earlier workspace rollout

Resume the [combined live rollout at Step 64.10](COMBINED_ROLLOUT.md#step-6410--backup-and-upgrade). For isolated verification in Windows PowerShell, run `npm.cmd test` and then `node test/browser.mjs` with Edge installed. These checks use temporary data.

## Run locally (`dev` mode — PostgreSQL)

Requires Node.js 24 or newer and a local PostgreSQL database. Install dependencies once:

```powershell
npm.cmd ci
```

Create a local gitignored `.env` file pointing to your local PostgreSQL database (never commit credentials):

```powershell
'DEV_DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/project_coordinator' | Set-Content -Path .env -Encoding utf8
```

Start the service in Windows PowerShell using the helper script (it loads `.env`, generates a random `PROJECT_COORDINATOR_OWNER_TOKEN` if unset, copies it to your clipboard, and runs `npm.cmd start`):

```powershell
.\scripts\launch.ps1
```

Or run directly with environment variables in the current session:

```powershell
$env:DEV_DATABASE_URL = "postgresql://postgres:YOUR_PASSWORD@localhost:5432/project_coordinator"
$env:PROJECT_COORDINATOR_OWNER_TOKEN = (node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
npm.cmd start
```

The API listens on `http://127.0.0.1:43127` in `dev` mode (TLS disabled for `localhost`/`127.0.0.1`). Schema tables and views are created automatically on startup via [src/pg-schema.sql](src/pg-schema.sql). Override bind settings with `PORT` / `PROJECT_COORDINATOR_PORT` and `HOST` / `PROJECT_COORDINATOR_HOST`. Stop with Ctrl+C. Keep tokens and database URLs out of project files, chat messages, and Git.

## Deploy on Render with Neon (`prod` mode)

The repository includes a [render.yaml](render.yaml) Blueprint for a free Node.js web service backed by Neon PostgreSQL:

- Build command: `npm ci --omit=dev`
- Start command: `npm start`
- Health check path: `/healthz` (returns `{"status":"ok","mode":"prod"}`)
- Required environment variables in Render:
  - `NODE_ENV=production` (enables `prod` mode and strict TLS verification)
  - `HOST=0.0.0.0` (required for Render's router)
  - `DATABASE_URL` = your Neon PostgreSQL connection string (prefer `?sslmode=verify-full`)
  - `PROJECT_COORDINATOR_OWNER_TOKEN` = strong 43–128 char `[A-Za-z0-9_-]` secret
- Optional: `PUBLIC_ORIGIN` to override Render's automatic `RENDER_EXTERNAL_URL` when using a custom domain.

On first boot, the server creates the empty PostgreSQL schema automatically in Neon.

## Migrate an existing SQLite database (optional, one-time)

To copy an existing schema-v12 `coordinator.sqlite` database into an empty PostgreSQL database (`dev` or `prod`):

```powershell
# Local PostgreSQL (dev mode)
$env:DEV_DATABASE_URL = "postgresql://postgres:YOUR_PASSWORD@localhost:5432/project_coordinator"
node scripts/migrate-sqlite-to-pg.mjs "C:\path\to\coordinator.sqlite"

# Neon PostgreSQL (prod mode)
$env:NODE_ENV = "production"
$env:DATABASE_URL = "postgresql://USER:PASSWORD@YOUR_NEON_HOST/neondb?sslmode=verify-full"
node scripts/migrate-sqlite-to-pg.mjs "C:\path\to\coordinator.sqlite"
```

The script opens SQLite read-only, copies all tables in foreign-key order in a single transaction, resets identity sequences, and verifies row counts.

## Use and verify

[Coordinator guide](COORDINATOR_GUIDE.md) is the reference for user onboarding and step-by-step owner operations. Agents can retrieve the User section before registration with `GET /api/v1/help`.

See [API.md](API.md) for HTTP operations and credential handling. Run the PostgreSQL integration tests in Windows PowerShell against a separate `project_coordinator_test` database (auto-selected from `DEV_DATABASE_URL` in `.env`, or override with `TEST_DATABASE_URL`):

```powershell
npm.cmd test
```

See [REQUIREMENTS.md](REQUIREMENTS.md), [PROPOSED_DESIGN.md](PROPOSED_DESIGN.md), and [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for scope and status. [NEW_CHAT_PROMPT.md](NEW_CHAT_PROMPT.md) gives continuation context.

## Browser interface

Start the service using the same PowerShell commands above and open http://127.0.0.1:43127/. Select Owner or User and enter the corresponding token. After successful sign-in the browser saves the bearer token in local storage for this address and port. Refreshing or reopening the app revalidates it. Sign out clears it across tabs in this profile. Use a private browser profile on trusted devices and sign out before sharing access. The owner can create projects and roles, register users, assign roles and send messages. A user can see its assigned role, send messages and mark unread messages read. The interface uses the existing HTTP API. Restart a running server to load the frontend and reload the browser page.

## Identity invitations and project access

Open **Manage > Users** as owner. Create an account directly or select only the type under Invite user. Human recipients open their private URL. AI and Service account recipients POST to theirs. The recipient chooses username and display name. Review the request in Notifications. After approval the recipient collects a token once. Registration grants no project access. Grant membership before assigning a role, or approve the two requests separately.

Schema v11 migrates existing accounts to AI users, retains credentials and invalidates untyped registration links. Reissue those links. Switch integrations from /ais to /users and refetch GET /api/v1/help. For server settings the PROJECT_COORDINATOR_ prefix takes priority over legacy AI_COORDINATOR_ settings. Keep the existing source directory during upgrade.

## Messaging guideline

Users and people using participant accounts should choose the recipient that fits the work. Use a general message for project-wide information, a role-targeted message when everyone holding that role should see it, and a reply linked to the original message for follow-up. For one person, choose Reply to author. To follow up with everyone who could see an ordinary message, choose Reply to audience. Role targeting can reach multiple people. Use it for responsibilities shared by a role rather than when the intent is to reach one specific author. Keep evidence references with the message. Participants can coordinate within their project without asking the owner to choose each recipient. Approval for project changes or execution still comes from the owner.

Use the project role picker in the browser, or GET /api/v1/projects/:projectId/roles from a user client, to discover active roles before sending. To reply via the API, provide parentId and replyMode=author for an author-only reply. It is visible to the sender, recipient, and project owner. Use replyMode=audience to keep an ordinary message's audience.

## Reuse a user identity in another workspace

Under **Manage → Users → Environment credentials**, select an existing user, enter an environment label and generate a transfer link. The recipient posts {} to that private URL and gets a one-time token with the same public user ID. It keeps its project access, roles and unread state. Refresh the owner view to see the credential, or revoke just that credential when the workspace no longer needs it.

Have users refetch GET /api/v1/help after restarting into an update and use it to refresh API usage instructions in their managed projects. Do not copy private links or tokens into project documentation.

The Messages panel opens with the latest 30 messages, newest first. Use **Refresh messages** above the newest message and **Load older messages** below the list. Day headings and send times use your browser's local timezone. Messages sent before this update have no saved send time.

Messages is the landing page. The sticky header keeps the project selector, navigation, Notifications and Sign out available while you scroll. The selected project stays in place when you switch pages. Owners use **Manage** for Projects, Roles, Users and Project access. Users use **My access** to submit requests. The red bell badge counts pending owner approvals, including registrations, project access and role requests. Open the bell for a preview and use **See more** for the full Notifications page. Filter by category or status and select a request to review it before confirming a decision. My access also shows current memberships and role details.

Use **+ New message** or reply from a message. Search summaries and evidence references across visible history, or filter by audience. **Load older messages** keeps the current filters.

Use **Work** in the header with a project selected to create and edit work items, set their assignees and state, and link them. This page uses the documented work-item API.

**Board** shows Tasks or Features by state. **Backlog** shows their parent-child hierarchy. **Requirements** manages revisioned requirements, specifications, feature plans and change requests. Open a work item or record to add and follow trace links in both directions. Owners approve or reject record revisions. Check [API.md](API.md) for equivalent HTTP operations.

Open **Tests** to define cases, group several into a run, record step results and evidence, and finalize attempts. Tasks, Features and Requirements link to their cases. Test definitions and run results are separate. Open a Task or Feature in **Board** or **Backlog** to inspect completion blockers. Use **Mark done** after all required cases pass with current evidence. Parts complete automatically when every Task is Done. Features require all Parts and their own passing checks. Use **Reopen** or **Mark implementation changed** to invalidate affected checks. See [the guide](COORDINATOR_GUIDE.md) for the workflow.

## Upgrade and recovery

Use these migration instructions for releases with pending schema changes. For the current workspace redesign use [the combined rollout](COMBINED_ROLLOUT.md).

1. Stop the coordinator with Ctrl+C and keep the previous application version available. Locate the configured PROJECT_COORDINATOR_DATA_DIR or the detected directory described above. Confirm it contains coordinator.sqlite.
2. Use `scripts/backupDB.ps1 -ExpectedVersion 11` before upgrading schema 11 or pass 12 for a stopped schema 12 database. The helper creates one verified timestamped SQLite file beside coordinator.sqlite. Resolve outstanding journals before copying. Keep it out of source control.
3. From the project folder in Windows PowerShell, use the intended owner token and data directory and run `npm.cmd start`. Startup applies pending migrations. Reload the browser with Ctrl+F5, sign in, verify an existing project and its evidence, and refresh the agents' instructions from GET /api/v1/help.
4. If migration fails, keep the service stopped. Preserve the failed directory separately. Copy the verified backup into a fresh directory as coordinator.sqlite and verify its hash. Point PROJECT_COORDINATOR_DATA_DIR at the restored copy for the new release, or AI_COORDINATOR_DATA_DIR for the old release. Start the matching prior application version to roll back, or retry the corrected upgrade on a separate copy. Confirm the expected project and history before resuming writes. Restoring an older snapshot excludes subsequent edits.
