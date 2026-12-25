# Project Coordinator rollout and Two Person Chat walkthrough

## Step 78.3 — Owner approved Option C

**Resume at Step 78.4 — OPEN.** Replace the V1 proposal (#546–584) with a self-contained CHAT-TEST-PROPOSAL-V2 in Coordinator messages. Apply all recommendations in Codex review #587–603. Retain the 43 original IDs and add cases 44–52. The approved design target is 52 required cases (32 Task, 20 Feature), 153 evidence-required assertion steps and nine proposed runs (82 case executions before retries). No formal creation or execution at this step.

Use #588–593 for replacement procedures, #594–597 for exact proof steps and all 361 responsibilities, #598–600 for fixtures, controls and sanitized evidence, and #601 for ordered runs. Verify all 95 criteria against observable results. Keep a versioned criterion-to-step map in each proposed description until native links exist. Document harness-only proof separately. Require independent V2 review and Owner acceptance at 78.5 before separately authorized creation at 78.6. Defer device access, assistive technology and isolated Coordinator setup until authorized. Never interrupt the live service for independence tests.

## Step 77.10 — VERIFIED and accepted by the Owner

The Owner accepted the decomposition after review #535–545. All 31 records are approved. The 67 work items include 19 Parts and 31 Tasks. Keep all 95 primary criterion allocations, 42 documented integration inputs and 14 mandatory Feature dependencies. Allow early component work before the owning Feature's acceptance batch.

Gemini publishes proposals only through Coordinator. Include required cases for every Task (including TASK-40, TASK-51 and TASK-60) and combined cases for each of 12 Features. Codex independently reviews coverage in 78.2. Consolidate, correct and obtain Owner acceptance in 78.3–78.5. At separately authorized creation in 78.6, refresh work and criterion IDs and verify the first real association by read-back before continuing. Verify persisted coverage and completion protections in 78.7–78.9 before implementation.

## Historical checkpoint — Step 76.5

**BLOCKED for live creation.** This checkpoint supersedes the earlier resume instructions below. The live read found 11 approved requirements, 95 criteria, 8 draft specifications at revision 1 with no recorded decisions, 42 traces and no work items. Leave live decisions to the owner. Restart from the original terminal, hard reload and check Specification + Approved. Approve only outstanding reviewed drafts in the correct project, confirm each decision and verify all eight baselines after reload. Stop on a revision mismatch or missing decision.

**Step 76.6 — OPEN after the approval check.** Use Gemini #353–363 with Codex #366–377 corrections. Apply the #367 hierarchy and assignees, #368–369 boundaries, #370–372 primary criterion assignments, #373 trace inventory and #374–376 completion constraints. Create WP-01 and FEAT-01 first and verify the REQ-01 trace in both directions. Then complete the five packages and twelve features in Backlog. Reconcile existing items before retries.

**Step 76.7 — OPEN.** Verify 31 implements links pinned to current revisions, 42 unchanged details links, 14 depends_on edges, no cycles and exactly one primary feature for each of 95 criteria. Publish the creation inventory in Coordinator and request independent Codex review. Defer plans, parts, tasks, test creation and implementation.

## Earlier checkpoints

**Resume at Step 75 — Technical specifications.** Step 74 VERIFIED in the database after reviews #271–272. All 11 current revisions approved, 95 criteria, no drafts or specifications. REQ-07 r4, REQ-09 and REQ-11 r3, all others r2. Carry forward #270 and verify empty transcripts on successful Retry after restart. **Earlier checkpoints.** Step 73 VERIFIED. Reviews #249 and #250 received. Owner authorized the proposed wording and workflow. Revision 2 saved by Owner with nine criteria. Step 74.6 VERIFIED. Gemini #252 and Codex #254 and #255 recommend approval. Both Codex replies address #253 and count as one review. Owner decision VERIFIED. Specify detection and shutdown timing later. Clarify first-load failure at REQ-11. Steps 70–72 VERIFIED by the owner. Step 69 VERIFIED by the owner. Live public help returned HTTP 200. Step 72 read-only comparison confirmed messages #237–246 and 11 revision 1 drafts with 69 criteria. #245 records business decisions, #246 reports drafts awaiting review. REQ-06 matches the refresh decision. Step 68 remains OPEN for mobile verification and any unconfirmed checks. Compact layout improvements are approved for after rollout. Continue if essential controls are accessible. Steps 65.5–67.11 VERIFIED by the owner. Steps 64.10–64.16 VERIFIED live. The schema 11 backup was verified before startup. Schema 12 passed integrity and foreign-key checks. Owner visibility, profile and permissions were checked. Temporary UI Verification is in the Bin with both revisions retained. Eleven original drafts remain active. Do not repeat the migration.

Resume after Step 57. This is an operator checklist. Live rollout is OPEN. The workspace passed isolated acceptance. Steps 58–62 cover the combined frontend and API restart for the existing schema 11 installation. This supersedes the initial startup and older migration steps for this workspace update. If you already restarted this build, verified its backup and see the redesigned screens, repeat only Step 62 and continue to Phase B.

## Phase A — Preserve the installation and restart

58. **Prepare.** Use Node.js 24 or newer. Keep the existing owner token, port and data directory. Skip fresh-install token generation, invitation creation and migrations. Pause agent writes and finish any unsaved browser drafts. Keep the current server terminal open. Before a deployment, retain a known-good previous application release separately (src, public and package.json). The edited workspace already contains the redesign. A copy made now preserves this build only. There is no Git history here. If a previous release is unavailable, record that rollback limitation.
59. **Stop once.** If the coordinator is running, stop the running coordinator with Ctrl+C in its original terminal. Keep its configuration. Confirm no second instance uses this database. The expected database is C:\Users\ashit\AppData\Local\AI_Coordinator\coordinator.sqlite, schema 11. Investigate any path mismatch before proceeding.
60. **Back up the existing database.** Paste the complete block in Windows PowerShell in the same terminal. This checks the stopped database, refuses outstanding SQLite journals, copies one file beside the original and checks its hash. Never delete SQLite companion files manually.

```powershell
& {
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'D:\AI_coordinator'
if (-not ($env:PROJECT_COORDINATOR_OWNER_TOKEN -or $env:AI_COORDINATOR_OWNER_TOKEN)) { throw 'Recover the existing owner configuration first.' }
node -e "if(Number(process.versions.node.split('.')[0])<24)process.exit(1)"
if ($LASTEXITCODE -ne 0) { throw 'Node.js 24 or newer is required.' }
$dataDir = $env:PROJECT_COORDINATOR_DATA_DIR
if (-not $dataDir) { $dataDir = $env:AI_COORDINATOR_DATA_DIR }
if (-not $dataDir) {
    if (Test-Path -LiteralPath "$env:LOCALAPPDATA\Project_Coordinator\coordinator.sqlite") {
        throw 'Check the configured database directory before continuing.'
    }
    $dataDir = Join-Path $env:LOCALAPPDATA 'AI_Coordinator'
}
$db = (Get-Item -LiteralPath (Join-Path $dataDir 'coordinator.sqlite') -ErrorAction Stop).FullName
if ($db -ne 'C:\Users\ashit\AppData\Local\AI_Coordinator\coordinator.sqlite') { throw 'Unexpected database path.' }
foreach ($suffix in '-wal','-journal') {
    $sidecar = $db + $suffix
    if ((Test-Path -LiteralPath $sidecar) -and (Get-Item -LiteralPath $sidecar -ErrorAction Stop).Length -gt 0) {
        throw 'SQLite journal still present. Stop and verify clean shutdown before copying.'
    }
}
node -e "const d=new (require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true});try{if(d.prepare('PRAGMA user_version').get().user_version!==11||d.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Database check failed')}finally{d.close()}" "$db"
if ($LASTEXITCODE -ne 0) { throw 'Database check failed. Do not continue.' }
$backup = Join-Path $dataDir ("coordinator_backup_{0}.sqlite" -f (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'))
[System.IO.File]::Copy($db,$backup,$false)
if ((Get-FileHash -LiteralPath $db -ErrorAction Stop).Hash -ne (Get-FileHash -LiteralPath $backup -ErrorAction Stop).Hash) { throw 'Backup mismatch.' }
Write-Host "Verified backup $backup"
}
```

61. **Restart the UI and HTTP API together.** Wait for the verified backup path from Step 60. If any check failed, stop here. Keep the same Windows PowerShell terminal and run the following block. No install, build, migration or separate frontend command is needed.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    Set-Location -LiteralPath 'D:\AI_coordinator'
    if (-not ($env:PROJECT_COORDINATOR_OWNER_TOKEN -or $env:AI_COORDINATOR_OWNER_TOKEN)) { throw 'Owner configuration missing.' }
    npm.cmd start
}
```

62. **Verify the new design without writing data.** Keep the terminal running. Use the exact loopback origin printed by the server in your existing owner browser profile. If startup fails, stop here. Do not start another instance.

- Open [Project Coordinator](http://127.0.0.1:43127/) using the printed port. Press Ctrl+F5. Reload normally once more to check sign-in persistence. Use the existing owner credential privately if needed. Do not clear browser storage.
- Open **Messages**. Check the persistent header, project selector, Manage menu, notification bell and Sign out. Look for **Refresh messages**, **+ New message**, search and the audience filter.
- Select **Two Person Chat - Kanban Acceptance** and open **Requirements** on a desktop-width window. Expect **Refresh records**, **+ New record**, a Project records list and a separate detail area. Select REQ-01 and refresh. Confirm the address still ends in #requirements, the same project is active and REQ-01 reopens. Continue with Step 64.4 (inspect its details) if earlier checks are complete. On a narrow screen, use Back to return to the list. Close any untouched dialog with Escape.
- Confirm **Work**, **Board**, **Backlog**, **Tests** and the four directories under **Manage** are available. Verify [API help](http://127.0.0.1:43127/api/v1/help) returns the user guide on the same port. Agent reconnection is in Phase C.
- If the old layout persists, check the server terminal, origin and hard reload. If the expected project or records are missing, stop and check the configured database. Do not recreate data or restore a database for a UI issue. When checks pass, continue to Step 63.

## Phase B — Verify the workspace

63. Use the owner profile. Reload again and check sign-in persistence. Select **Two Person Chat - Kanban Acceptance** (ID 6ef70345-368c-4bfc-9e2f-ba89b1f5d035, folder D:\Kanban_Chat_Demo). Avoid the separate TwoPersonChatDemo project. If the expected data is missing, stop and check the data directory.
64. Open Requirements, clear filters and verify REQ-01 through REQ-11. The initial checkpoint has 11 revision 1 drafts. Inspect REQ-01, criteria, history and trace. Try the divider, Expand and Restore split. Open New record, press Escape without typing and verify focus returns. Do not save.
### Step 64.10 — Backup and upgrade

**Batch 1. Prepare and stop.** Pause agent activity, finish drafts and retain the original server terminal with its owner token, port and data directory. Preserve a previous working release separately if available. This workspace has no Git history. The current files already include the new release. Check the server address before stopping it with Ctrl+C. If already stopped, leave it stopped.

**Batch 2. Back up one file.** Use the original terminal in Windows PowerShell. If Windows PowerShell restricts script files and PowerShell 7 is installed, enter `pwsh -NoProfile` in that same terminal before the backup. The child shell inherits the configuration. Stay in it for the restart. The following checks target Ashitosh's existing installation. If your database path differs, stop and investigate. Never manually remove SQLite companion files. Run the complete block.

```powershell
Set-Location -LiteralPath 'D:\AI_coordinator' -ErrorAction Stop
$backup = & {
    $ErrorActionPreference = 'Stop'
    if (-not ($env:PROJECT_COORDINATOR_OWNER_TOKEN -or $env:AI_COORDINATOR_OWNER_TOKEN)) {
        throw 'Recover the original owner configuration before proceeding.'
    }
    $port = $env:PROJECT_COORDINATOR_PORT
    if (-not $port) { $port = $env:AI_COORDINATOR_PORT }
    if (-not $port) { $port = 43127 }
    if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains [int]$port) {
        throw 'Server port is still listening.'
    }
    $dir = $env:PROJECT_COORDINATOR_DATA_DIR
    if (-not $dir) { $dir = $env:AI_COORDINATOR_DATA_DIR }
    if (-not $dir) {
        if (Test-Path -LiteralPath "$env:LOCALAPPDATA\Project_Coordinator\coordinator.sqlite") {
            throw 'Check the selected database.'
        }
        $dir = Join-Path $env:LOCALAPPDATA 'AI_Coordinator'
    }
    $file = (Get-Item -LiteralPath (Join-Path $dir 'coordinator.sqlite')).FullName
    if ($file -ne 'C:\Users\ashit\AppData\Local\AI_Coordinator\coordinator.sqlite') { throw 'Unexpected database.' }
    & .\scripts\backupDB.ps1 -ExpectedVersion 11
}
$backup | Format-List
```

Expect Verified=True, Schema=11, the original path, a new coordinator_backup_v11_*.sqlite beside it and a SHA256 hash. Save the path and hash privately. The helper requires an unlocked database, no outstanding journal, integrity and foreign-key checks and matching bytes. Stop on any error. If the script cannot run, stop here and preserve the original terminal. Do not change machine execution policy. If already on schema 12, verify why first. Use -ExpectedVersion 12 for a new stopped v12 snapshot, never as a replacement for the pre-upgrade copy.

**Batch 3. Start once.** Only after backup verification, in the original server terminal, run the following Windows PowerShell block. Use the same PowerShell session that returned $backup. Keep the exact same configuration.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    Set-Location -LiteralPath 'D:\AI_coordinator'
    if (-not ($env:PROJECT_COORDINATOR_OWNER_TOKEN -or $env:AI_COORDINATOR_OWNER_TOKEN)) { throw 'Missing owner configuration.' }
    if (-not $backup.Verified -or $backup.Schema -ne 11) { throw 'Verified pre-upgrade backup required in this session.' }
    foreach ($file in @($backup.Source,$backup.Backup)) {
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $backup.SHA256) { throw 'File changed since backup.' }
    }
    $env:PROJECT_COORDINATOR_DATA_DIR = Split-Path -Parent $backup.Source
    npm.cmd start
}
```

Use the printed address, normally [Project Coordinator](http://127.0.0.1:43127/), and press Ctrl+F5. One process serves both UI and API. In a second Windows PowerShell terminal verify migration read-only. Expect version 12, integrity ok and zero foreign-key violations.

```powershell
node -e "const db=new (require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true});try{console.log(db.prepare('PRAGMA user_version').get(),db.prepare('PRAGMA integrity_check').get(),db.prepare('PRAGMA foreign_key_check').all().length);db.prepare('SELECT id FROM active_records LIMIT 1').get()}finally{db.close()}" 'C:\Users\ashit\AppData\Local\AI_Coordinator\coordinator.sqlite'
```

If startup, schema or integrity checks fail, stop before making changes and use the recovery notes below.

### Steps 64.11–64.12 — Read-only verification

**64.11.** Sign in as application Owner and select **Two Person Chat - Kanban Acceptance** (6ef70345-368c-4bfc-9e2f-ba89b1f5d035). In Requirements clear filters and refresh. Confirm 12 drafts, REQ-01 through REQ-11 at revision 1 plus **Temporary UI Verification** at revision 2. Inspect both revisions. Repeat as **ashitosh** in a separate browser profile. Verify the project matches and refreshing retains Requirements. Stop if the lists differ or another record has changed. Do not recreate anything.

**64.12.** Check the profile icon, **See more**, public identity, current project and role. Owner sees Administrator and Bin. Ashitosh sees kanban-product-owner and no Bin. Verify API help on the same server at /api/v1/help and the existing four memberships, four assignments and ten messages. Use existing credentials privately.

### Steps 64.13–64.16 — Owner cleanup and access verification

**64.13.** Owner only. Select **Temporary UI Verification**, ID **REC-457bbd17-fa1b-4e13-b1cb-b911a432e1f4**, revision 2. If already archived, skip the write. If the ID, title, revision or project differs, or dependencies block deletion, stop. Choose Delete, enter “Created accidentally during UI verification at Step 64.9.” and choose Delete again. Check the full summary. Try Cancel to verify the reason is retained. Only after checking the summary again choose **Confirm deletion** once. If the response is uncertain, inspect the Bin before retrying.

**64.14.** Clear filters and refresh both profiles. Expect 11 active drafts, REQ-01 through REQ-11. Search the temporary ID and expect no active match. Verify the selected project's requirement count is 11.

**64.15.** Owner → profile icon → See more → Bin. Search the exact ID, verify project, title, type, date, owner, reason and both revisions. Leave the record in the Bin. Restoration has been exercised with temporary data.

**64.16.** In Ashitosh's profile, verify Delete is absent, the Bin link is hidden and direct navigation to #bin is denied. Do not try destructive API calls against live records. Resume Step 65 after all checks pass.

### Recovery if migration or startup fails

Stop the server and pause writers. Preserve the failed directory, logs without credentials and the verified backup. Never overwrite the original database or point an older server at schema 12. If a UI check alone fails, first investigate browser cache, port and configuration. A database restore would discard newer work.

For recovery from a failed migration before new writes, set $backupFile and $expectedHash to the verified pre-upgrade values in Windows PowerShell. Create a separate recovery copy.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    if (-not $backupFile -or -not $expectedHash) { throw 'Supply the verified backup path and hash.' }
    if ((Get-FileHash -LiteralPath $backupFile).Hash -ne $expectedHash) { throw 'Backup mismatch.' }
    $dir = Join-Path (Split-Path -Parent $backupFile) ('Recovery_' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    $copy = Join-Path $dir 'coordinator.sqlite'
    [IO.File]::Copy($backupFile,$copy,$false)
    if ((Get-FileHash -LiteralPath $copy).Hash -ne $expectedHash) { throw 'Recovery copy mismatch.' }
    Write-Host "Verified recovery directory $dir"
}
```

Set PROJECT_COORDINATOR_DATA_DIR to the printed recovery directory in the server terminal. Use the matching previous application for v11, or retry the corrected v12 migration on that separate copy. Verify the schema, project, identities and history before resuming activity. Record which directory is authoritative. If new live writes exist, preserve them and reconcile before switching stores.

### Step 65 onwards — Resume workspace checks

65. Visit Work, Backlog, Board and both Tests tabs. At this checkpoint zero work items, cases and runs are expected. Confirm the selected project persists. Do not create sample data to populate empty panels. The dependency and restore checks for these objects ran in isolation.
   - 65.4 skipped. The current form uses a text ID and there are no existing parents.
   - 65.5 Open Backlog, clear search and refresh. Check the empty tree and controls.
   - 65.6 Switch to Work and back to Backlog, then reload. Verify page and project persist.
   - 65.7 Continue with Board and Tests.

**OPEN — approved for the next update.** Replace Parent item ID with a searchable dropdown showing titles and IDs of eligible active items in the selected project. Hide for Work Packages. Features optionally select a Work Package. Parts require a Feature and Tasks require a Part. Issues and Bugs optionally select a Feature, Part or Task. Preserve valid selections on edit and preselect the parent for Add child. Verify with temporary data.
66. Open Manage → Projects, Roles, Users and Project access. Verify the four active memberships below. Previewing another project should leave the working selection unchanged. Use a separate browser profile for Ashitosh to check My access. Product Owner is a project role. Administrator decisions require the owner login.

| Username | Expected role |
|---|---|
| ashitosh | kanban-product-owner |
| gemini | kanban-architect |
| codex | kanban-developer |
| test_service | kanban-tester |

67. Check the bell, See more, pending and processed filters. Verify the pending count stays independent of filters. Messages has 10 entries at the owner checkpoint. Clear filters, check newest-first ordering, search, role labels and reply context. Cancel without posting or marking read. Members may see fewer messages.
68. Check actual 200% browser zoom, keyboard navigation, a short window and phone-width Back. Restore normal zoom with Ctrl+0. Check soft keyboard access on a suitable local device or emulator if available. Keep the server loopback-only. Record unavailable checks as open.
69. Stop on a blocking regression. Preserve the error and project name without credentials. Only use replacement application files compatible with the active schema. Follow the recovery section above if migration failed.

## Phase C — Reconnect existing participants

70. In the existing Codex and Gemini project sessions, send the prompt below separately. Use the printed base URL if the port differs.

> Fetch http://127.0.0.1:43127/api/v1/help again. Use only the HTTP API and your existing private user credential. Check GET /identity and GET /projects, then for project 6ef70345-368c-4bfc-9e2f-ba89b1f5d035 check assignment, roles, unread messages and requirement records, following pagination. Report your username, assigned role, requirement count and any access problems. Do not print credentials, mark messages read, post, edit files, approve or create anything. Stop if the identity or project differs.

71. Compare replies with Step 66. If a credential is missing, use Manage → Users → existing user → Environment credentials to issue a private one-time transfer for that environment. Do not register a duplicate. Check test_service separately using its own credential. The service identity does not run tests automatically.
72. Compare existing messages with the current record state before replying. Keep prior coordination history. Use role targeting for a specific participant and Reply to author for a private response. Verify the intended recipient before sending.

## Phase D — Resume the paused requirements review

73. As Ashitosh, review REQ-01 Local Application Availability first. Check the standalone Node.js server, local browser access, loopback binding and offline operation against the saved criteria. Ask Gemini for feasibility and Codex for implementation concerns. Request review only.
74. As administrator, decide on the exact revision after review. If changes are needed, edit the existing record, preserve relevant criteria and review the new revision. Do not approve drafts in bulk. Repeat for REQ-02 through REQ-11. Record any open questions before accepting affected work.
75. Have Gemini propose specifications for accepted requirements. Review and authorize their creation, link Specification → Requirement with details, and decide each revision. Reuse existing records if work has advanced.

## Phase E — Plan the first feature and its tests

76. Agree the breakdown before creating it. Start with one Work Package and one Feature for local application availability. Assign active members. Link Feature → REQ-01 with implements. Verify the reverse link from Requirements.
77. Have Gemini propose a feature plan. Link Plan → Feature with plans. Review and approve the exact revision before authorizing development. Add Parts under the Feature and Tasks under Parts. Assign the implementation tasks to Codex. Check the tree in Backlog and task cards in Board.
78. Define required cases for every Task and at least one combined Feature case. Link relevant saved criterion IDs. Include preconditions, actions, descriptions and observable expected results. For the first feature include offline startup, local-only access and two browser tabs. Review coverage before implementation.

## Phase F — Implement, test and close

79. Explicitly authorize the selected tasks and allowed checks in D:\Kanban_Chat_Demo. Codex implements there and reports changes and evidence through targeted messages. Gemini reviews against the approved plan. Use the tester identity for authorized testing. Messages alone do not grant permission.
80. Group the current cases into a Test Run. Record environment, build reference, actual step results and evidence. Finalize attempts. Record defects under the affected Feature, Part or Task. Fix and retest with fresh attempts, retaining earlier evidence.
81. Inspect Completion for each Task. Clear blockers and require current passing evidence before Mark done. Verify Parts complete when their Tasks are Done. Check Feature-level tests and all Parts before completing the Feature. If implementation changes, mark it changed and rerun stale checks.
82. Repeat for the remaining approved scope. Finish with two-user messaging, third-user handling, refresh and history removal, disconnect recovery, responsive layout and privacy checks. Review trace links and evidence against all approved requirements. Report remaining gaps without marking unverified items complete.

## After the current rollout

### OPEN — Approved native acceptance criterion links to Test Steps

Support selecting the exact proof steps for each linked requirement criterion in the UI and HTTP API. Preserve the requirement revision, criterion UUID, case revision and step identity. Show links in both directions with evidence and current, failed, stale or missing proof. Retain historical results across edits. Keep existing case-level associations valid without automatically crediting every step. Verify multiple criteria per step, multiple steps per criterion, reordered steps and revised cases.

### OPEN — Approved API help for validation limits

Expose current field and collection limits, required fields, accepted values, length units and validation errors through GET /api/v1/help and the matching usage guide. Cover record and work-item text, Test Cases, criterion links, ordered steps, evidence, grouped runs, messages and pagination. Distinguish supported structured fields from description-only conventions. Check documented boundaries against server validators at the limit and just beyond it so clients can preflight submissions without trial writes.

### OPEN — Approved revision history and trace visibility

Separate definition changes from evidence invalidation and concurrent edits in the API and UI. Document ancestor invalidation, expose project-authorized work history and show each pinned revision alongside the current revision. Distinguish unchanged content, changed content and unavailable history. Allow explicit authorized reaffirmation while preserving earlier links. Never silently repin historical traces.

Verify with Step 77.9 as the example. Adding 50 children advanced Feature revisions without definition edits. All 85 links remained navigable, with 43 older Feature pins. Test hierarchy changes, actual definition edits, stale evidence and concurrent edits separately.

### OPEN — Approved dynamic parent display

Resolve parent details from structured parentId in Work, Backlog and Board details. Show the actual ID, logical identifier and title with navigation to the parent, including the ancestor Feature for Tasks. Handle unavailable parents without leaking restricted details. Avoid generated-ID placeholders in future descriptions. Verify current labels after renaming or reparenting and ensure display alone creates no work revisions. Leave existing Task descriptions intact.

### VERIFIED in isolated Edge for specifications — Preserve Requirements filters after approval

Keep the selected type, status and search text when approving a revision. Refresh records and counts using the same filters. If the approved record no longer matches, remove it from the list and clear stale details. Verify repeated approvals under Requirement + Draft with a search term, including the last match. Show an empty filtered list until the user changes filters.

**OPEN — Separate sign-in pages.** Provide distinct administrator (Owner) and user login pages. Remove the Access dropdown. Preserve existing token checks, permissions, refresh persistence and sign-out behaviour. Verify both entry points and rejection of the wrong account type.

### OPEN — Access History

Add an **Access History** button beside **Bin** on the Owner profile. It opens a dedicated read-only page separate from Project access and Notifications. Enforce Owner authorization on the page and HTTP API. Include direct grants and assignments, revocations, role changes, request approvals and rejections. Record each event with the action in the same transaction. Retain time, project, affected user, acting identity, action, method, previous and new roles, reason and linked request where applicable. Exclude credentials. Preserve known request history and label unavailable historical details as unknown. Never infer direct grants from missing requests.

### OPEN — Server and client pagination

1. Prioritize server pagination for directories, requests, Access History and selectors. Retain existing paginated lists. Apply authorization, search and filters before counting or paging. Return matching totals and stable continuation cursors. Default to 30 rows and cap requests at 100. Calculate the bell count independently of visible filters.
2. Page through loaded results on the client, fetching missing pages on demand. Preserve filters, selection and scroll on return. Reset cursors on scope changes and ignore stale responses. Avoid downloading entire lists. Fetch Backlog children on expansion and support server search across collapsed branches.
3. Give each Board status column its own server cursor, count, loading state and end marker. Use one shared vertical scroll area sized by the tallest loaded column. No vertical scrollbars inside columns. On approaching the shared bottom, fetch one next page concurrently for every column with more cards. Skip exhausted or in-flight columns. Append in place, preserve scroll and allow failed columns to retry independently. If the initial content cannot fill the viewport, load enough to enable scrolling or reach the end.
4. Verify UI and API using temporary data with uneven lanes, empty and exhausted columns, repeated scroll events, failed requests, filter and project changes, and no duplicate or skipped records. Confirm each scroll cycle requests only eligible lanes and that a non-owner cannot read Access History.

### OPEN — Approved mobile layout optimization

Apply across Messages, Work, Board, Backlog, Requirements, both Tests tabs, all administration directories, My access, Notifications, Profile, Bin and future Access History. Preserve desktop layout, permissions, project selection and refresh behaviour.

- Use a fixed two-row mobile header. Show the current page in a permission-aware navigation dropdown with grouped administration destinations, the bell with pending count and the profile icon. Put Sign out in the mobile profile menu. Use the second row for the full-width project selector. Hide the app title and visible project label while retaining an accessible name.
- Keep the page title and right-aligned icon actions on one row where possible. Remove repeated project names from page headings. Use refresh, plus, back arrow, pencil and red trash icons with accessible names and tooltips. Keep existing confirmations and disabled states. Aim for at least 44 × 44 CSS pixel touch targets.
- Reduce card spacing. Combine compact search and a collapsible filter control with an active-filter count and clear action. Allow horizontal scrolling within detail tabs. Preserve the Board's shared vertical scroll.
- Use full-screen mobile creation dialogs with a fixed bottom action bar. Keep form content scrollable and focused fields reachable with the software keyboard open.
- Repeat Step 68 at 390 × 844, short heights and 200% zoom. Verify increased usable content space, keyboard access, Back, long names, permissions, scroll and desktop layout. Leave unavailable software keyboard checks OPEN.

## Step 74 — REQ-01 approved drafting instructions

Project 6ef70345-368c-4bfc-9e2f-ba89b1f5d035, record REC-e99c9c94-333e-486f-ab38-524e6c985c46. Preserve the title and the ordered IDs of the first six criteria from draft revision 1. Each numbered entry below supplies one criterion text without the list number. The server assigns IDs for entries 7–9. Only the Owner decides the saved revision after independent review. Track the initial HTTP load failure separately at REQ-11.

### REQ-01 revision 2 body

The system shall provide a standalone two-person chat application accessible through a supported web browser on the local computer.

The application shall use a Node.js server to provide the browser-based user interface over HTTP and real-time communication through WebSocket.

The HTTP and WebSocket services shall be accessible exclusively through the local loopback interface and shall not accept connections through external network interfaces.

The application shall support independent browser tabs or windows on the same computer, allowing two participants to establish separate connections to the same chat application.

After installation of the required dependencies, the application shall start and operate without internet connectivity. All required application resources, including HTML, CSS, JavaScript, fonts and icons, shall be available locally without requiring external runtime resource requests.

The application shall operate independently of Project Coordinator and shall not require an external database, cloud service or external authentication provider.

On successful startup, the server shall clearly indicate the local application URL and its readiness to accept connections.

If startup fails because the configured port is already occupied, the application shall report the affected port and the cause of failure, and terminate without reporting successful startup.

The application shall support graceful server shutdown, closing active connections and releasing the listening port.

When the application interface is already open and the server becomes unavailable, the interface shall provide a visible indication of the connection failure and support recovery in accordance with REQ-08 and REQ-11.

### REQ-01 revision 2 criteria

1. Given the application server has started successfully, when a user opens the configured local application URL in a fresh browser session, the chat interface shall load successfully without requiring previously cached application resources.
2. Given the application server is running and the chat session has no active participants, when the application URL is opened in two separate browser tabs or windows, both interfaces shall load successfully and establish independent WebSocket connections to the same application server.
3. Given all required dependencies have been installed and internet connectivity is unavailable, when the application server is started and two fresh browser tabs open the application, both participants shall be able to connect and exchange messages successfully. All required application resources shall be available locally without runtime requests to external resource providers or content delivery networks.
4. Given the application server is running, HTTP and WebSocket connections through the configured loopback address shall succeed. The HTTP and WebSocket services shall listen exclusively on loopback interfaces and shall not accept connections through the computer's external network interfaces.
5. Given Project Coordinator is stopped, when the chat application server is started and two participants open the application in fresh browser tabs, both participants shall be able to connect and exchange messages successfully. Starting or stopping Project Coordinator while the chat application is operating shall not interrupt the chat session.
6. Given the chat interface is already loaded and connected, when the application server becomes unavailable, the interface shall display a visible Disconnected status or equivalent connection error, disable message sending and provide a Retry or Reconnect control within the connection failure detection interval defined in the technical specification. The interface shall remain responsive and shall not require a browser refresh to initiate reconnection.
7. Given the configured listening port is available, when the application server starts successfully and is ready to accept connections, the server shall display the complete local application URL, including protocol, host and port. The displayed URL shall open the running chat application.
8. Given the configured listening port is already occupied by another process, when the application server attempts to start, it shall display a clear error identifying the affected port and the reason for failure. The server shall terminate with a non-zero exit status without reporting successful startup, silently selecting another port or interrupting the process already using the configured port.
9. Given the application server is running with active participant connections, when an administrator or operator initiates a normal server shutdown, the server shall stop accepting new connections, close active connections and release the listening port. After shutdown completes, the application shall be able to restart successfully using the same configured port.
