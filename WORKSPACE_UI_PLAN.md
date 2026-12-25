# Project Coordinator workspace redesign

Plan approved · Batches 1–6 **VERIFIED** in isolation · Live rollout and manual checks **OPEN**

This plan covers the coordinator. The Two Person Chat walkthrough is paused. Preserve its records, messages, permissions and credentials. Use temporary data for verification. Do not create demonstration records in the live project.

## Delivery order

| Batch | Deliverable | Depends on | Status |
|---|---|---|---|
| 1 | Shared workspace and complete Requirements page | Existing record, trace and test APIs | VERIFIED |
| 2 | Work, Backlog and Board | Shared selection, editor and details | VERIFIED |
| 3 | Test Cases and Test Runs | Shared workspace and linked navigation | VERIFIED |
| 4 | Projects, Roles, Users and Project access | Shared directory and dialog controls | VERIFIED |
| 5 | My access, Notifications and Messages | Shared list, action and dialog controls | VERIFIED |
| 6 | Cross-page acceptance, documentation and rollout | All screens | VERIFIED in isolation · Live rollout OPEN |

Deliver each batch with its needed HTTP changes, UI integration, regression checks and documentation. Keep untouched routes usable between batches. Record per-batch evidence here, with OPEN, BLOCKED, IMPLEMENTED BUT UNVERIFIED or VERIFIED and any remaining gaps. No additional workflow decisions are implied by a layout change.

## Shared interaction contract

| Area | Behaviour |
|---|---|
| Application | Keep header, selected project, navigation, notification count and sign-out visible. Measure wrapping header and toolbar heights through layout. Preserve existing session expiry and logout. |
| Page | Pin title, Refresh and primary creation action above both panes. Keep section titles, filters, detail tabs and action footer outside scrollable bodies. Use available desktop width and height. Avoid a third page scrollbar. |
| Panes | Start near 32% list and 68% detail. Support pointer and keyboard resizing with minimum widths, reset and a remembered width per view. Expand details to the workspace width and restore the split without losing position. |
| Narrow screens | Switch to list then detail with Back when both panes cannot fit. Retain list position, selection and filters. Allow long headings, zoom, soft keyboards and short viewports without hiding actions. |
| Selection | First visit shows a selection prompt. Distinguish loading, no records, no matches, no selection and errors. Highlight selection. A different item starts at the top. Refreshing the same item preserves tab and scroll where possible. |
| Navigation | Keep view state in memory by signed-in identity, project and route. Preserve it across ordinary navigation, refresh actions and dialogs. Clear old project content on switch. Clear session state on logout. Persist only non-sensitive layout preferences beyond the session. |
| Access | Retain current owner and member restrictions in both UI and HTTP. A Product Owner role does not confer administrator permissions. Handle expired sessions, revoked access and missing records without displaying stale data. |
| Accessibility | Use labelled controls, keyboard-operable tabs and divider, visible focus, text with status colours and announced errors. Restore focus after closing dialogs or drawers. Use existing visual language and consistent status badges. |

### Shared editor and action rules

1. Create and Edit open a modal. Display the current project, object type and action. Use a pinned header and footer, scrollable form body, focus containment and inactive background. Do not mount duplicate forms with duplicate IDs.
2. Validate required fields and object-specific constraints first. Show a confirmation summary inside the dialog including project, title, affected user or item, revision and relevant counts. Go back retains input. Confirm creates one request. Prevent double submission.
3. Confirm creation, edits, approval, rejection, revocation and other destructive actions. Explain consequences before a state change. Keep ordinary sends, replies, reads and navigation free of redundant confirmations. Preserve existing test execution rules.
4. Cancel, Escape, close, project switch or route change with dirty inputs must offer Keep editing or Discard. Protect unsaved test execution input too. Do not silently change the target project, identity or revision during a save.
5. On confirmed success, close the editor, refresh the list, reveal and select the saved object, display details and announce success. If filters exclude a new item, temporarily reveal it with a visible restore-filters action. Use its returned ID to find it beyond page one. Never assume the first row is the saved object.
6. On validation or server failure keep the form and show actionable errors. For stale revisions preserve the draft and offer to inspect the latest revision before retrying. For uncertain writes check current state before retrying. A failed list refresh after successful creation must offer refresh only, without repeating the write.
7. For one-time invitations and credentials, replace the form with a protected result view until explicitly dismissed. Never put secrets into notifications, URLs for workspace state, persistent preferences, logs or screenshots.

## Batch 1 — Shared workspace and Requirements

### 1A. Establish the shared controls

- Map current route, identity, selected project, API wrapper, form listeners and shared Trace panel in public/index.html, public/app.js and public/app.css. Capture the current permission matrix and browser checks before changing markup.
- Add reusable pane, toolbar, tab, dialog, confirmation, status and feedback controls in the existing browser stack. Keep sign-in and private Human invitation screens independent. If scripts or styles are split, include them in the explicit static asset map in src/server.js.
- Guard async loads by session, project, route, item and request generation. Ignore late responses after rapid selection changes. Invalidate pending searches and pagination on context changes. Keep confirmation bound to the object displayed when opened.

### 1B. Build the first complete screen

- Top bar shows Requirements, Refresh records and New record. Left pane pins Project records, search, type and status filters. List title, type, revision and status for each record. Keep Load more accessible. Never label page length as the full count.
- Right pane begins empty with a selection prompt. Show title, type, revision and status above Details, Acceptance criteria, Trace, Tests and History. Hide irrelevant tabs by kind. Preserve trace creation, incoming and outgoing links, pinned revisions, history pagination and linked test navigation.
- Keep the default detail view read-only. Show Edit when permitted and Approve revision or Reject revision only to the administrator on eligible drafts. Confirm the selected revision, then reload its status and history.
- Move Requirement, Specification, Feature plan and Change request creation into one type-aware popup. Only requirements accept criteria. Support adding and removing criteria. Retain existing criterion IDs on edits and current revision on updates. Keep existing revision and test-staleness behaviour.
- Restore context when returning from linked tests or trace navigation. Ensure only the active detail owns the shared trace controls.

### 1C. Complete the HTTP support

- Reuse GET and POST /projects/:projectId/records, GET and PATCH /records/:id under the project, history, decisions, trace and linked test routes. No change to write authority or revision semantics.
- The current records list uses after and limit only. Add optional search, kind and status filters in src/requirements.js and its route. Match title, reference text such as REQ-02 and supported record IDs. Use existing record fields. Apply project restrictions and filters before pagination, with stable order, validated inputs, bound query values and matching totals. Preserve responses for existing clients.
- Update API.md, COORDINATOR_GUIDE.md and the served help content for changed contracts. Check actual help output against the guide.

**Exit checks** — Create a requirement with six criteria, cancel confirmation once, confirm once and verify one selected saved draft. Test the other three record types, editing without losing criterion IDs, owner decisions, stale revisions, a long history and trace links. Find a record beyond the first page, create under an excluding filter, simulate a failed refresh, switch projects mid-load and verify independent scrolling with long content.

## Batch 2 — Work, Backlog and Board

- Build one read-only work detail and one modal editor for all existing work types. Preserve valid parent types, assignment, blocker fields, links, trace, linked tests and server-reported completion reasons. Keep completion, reopening and implementation-change actions on their existing transition endpoints.
- Work uses a searchable list with type, state and assignee filters. Reuse existing work filters and add text search before paging where needed. Display the selected item, relationships, test coverage and completion in tabs.
- Backlog uses the hierarchy as its left pane. Preserve expanded branches, provide expand or collapse all, show progress from existing data and prefill a valid parent for Add child. Keep ancestor paths visible when searching. Never infer completion from the visible subset.
- Board stays full width with Tasks as the default. Keep board type and existing columns. Open work details in a dismissible right drawer, restore focus to the originating card and preserve column scroll. Keep card actions consistent with Work and Backlog.
- Refresh affected parents, cards and lists after a change. Avoid overwriting a newer selection if a previous request finishes late.

**Exit checks** — Open one task from all three views. Verify the same ID, revision, links and blockers. Create a valid child, reject invalid hierarchy, test blocked completion, passing completion and stale reopening. Check the tree and board after changes and navigation.

## Batch 3 — Test Cases and Test Runs

- Retain Tests as one route with Test Cases and Test Runs tabs. Give each a separate list, selection, filters, pagination and scroll state. Preserve links from Tasks, Features and requirement criteria.
- Test Cases shows description, version, required status, ordered steps, expected results and coverage. Create and edit through a popup. Keep saved criterion and work references intact. Display historical details only where available through the API.
- Test Runs shows grouped runs and a scrollable execution area. Use a popup to choose cases and create a run. Retain per-step status, evidence entry, case selection, progress, finalization and retest behaviour in the detail area.
- Preserve pinned test versions and prior results. Refresh affected work completion information after results change. Support complete-list search and existing work or record filters without dropping linked context.

**Exit checks** — Create linked task and feature cases, group them in one run, enter mixed results and evidence, verify blockers, retest and inspect prior results. Confirm unsaved execution input survives cancelled navigation and long step lists remain usable.

## Batch 4 — Administration directories

| Page | List and details | Actions and HTTP needs |
|---|---|---|
| Projects | List accessible projects, preview location, ID and available metadata. Show accurate member, role and requirement counts where authorized. | New project popup. Previewing or creating must not silently change the header selection. Use Select this project explicitly. Reuse GET /projects and add an owner summary read if needed for counts. |
| Roles | Distinguish reusable catalog entries from positions assigned in the selected project. Display full responsibilities and project assignments to authorized administrators. | New role and Assign role popups. Preserve role dropdown and existing catalog and project role APIs. Do not imply reusable roles belong to a single project. |
| Users | Search directory, view profile, memberships, roles and credential metadata. | Preserve profile edits, Create user, Invite user, transfer link and revocation. Retain mandatory type selection, Human GET and automation POST invitations, approval and one-time disclosure. |
| Project access | List actual members with selected membership and assignment details. | Grant and revoke dialogs show the project, affected user and impact on role access. Reconcile both directories after changes. |

The work-assignee picker includes a synthetic owner entry and is unsuitable as a membership directory. Check existing admin responses first. If necessary, add a project-scoped owner-only member listing with role metadata and safe counts. Avoid fetching a full credential-bearing profile per row. Use complete client-side filtering for bounded full catalogs and server filtering for paginated directories. Do not add new registration or permission workflows.

**Exit checks** — Preview without switching, explicitly switch, grant and revoke in temporary projects, verify role assignment and profile refresh, check owner-only data isolation and exercise all invitation types without capturing secrets.

## Batch 5 — Requests, notifications and messaging

- My access lists memberships and own requests. Show the selected request, target project, role and status. Move project and role requests into dialogs. Preserve duplicate-request handling and direct grants.
- Notifications keeps the bell, preview, See more and numbered pending badge. Combine registration, project and role entries in a tagged list, distinguishing category and ID. Keep each feed's paging state. Support pending and processed views for available history. Show the selected request and confirmed decisions. Recalculate pending counts independently of filters.
- Messages retains a single newest-first conversation feed with fixed Refresh and New message, search, audience filtering, dates, sender and recipient labels and Load older messages. Use a popup for new messages and replies with visible parent, author or audience and selected project.
- Preserve numeric parent IDs, role targeting, private reply rules, separate read receipts and idempotency keys. Retry uncertain sends with the same key and payload. Apply any search to the authorized message set before pagination and counting. Hidden messages must never leak through search or counts.

**Exit checks** — Verify distinct owner and user views, approvals, duplicate requests, badge refresh, older pages, targeted delivery, author-only replies, unread isolation and safe retries with multiple temporary identities.

## Batch 6 — Integrated acceptance and rollout

1. Review each route for parity with its original controls, project boundaries, empty states, loading, errors, disabled controls and recovery. Verify existing clients without new query parameters. No schema change or new dependency is anticipated.
2. Use an isolated temporary database and local browser profiles. Extend test/api.test.js and the existing browser checks as needed. Cover more than one page of data, very long records, two projects, owner and ordinary users, rapid route changes and expired or revoked sessions. Exercise the existing Kanban acceptance path end to end.
3. Check desktop, small laptop, phone width, high zoom, keyboard-only navigation, short viewports and modal focus return. Verify headers stay visible, independent scroll, divider limits, expanded details and mobile Back. Confirm no background interaction while a modal is open.
4. Update README.md, COORDINATOR_GUIDE.md, API.md and this status table as applicable. Separate static inspection, automated API evidence, browser evidence and outstanding manual checks. Clean temporary artifacts and stop only test services started for verification.
5. Before an authorized live rollout, preserve the previous application files for rollback. If taking a database backup, stop the service and verify SQLite is fully checkpointed before copying only the database file beside the original. Never overwrite live data to roll back a UI change.
6. Restart the coordinator because the server loads browser assets at startup. Reload the browser. Check sign-in persistence, project selection, Requirements and linked views without altering live records. Restore the prior application files and restart if a blocking regression appears.
7. Resume the Two Person Chat walkthrough by checking which requirement records already exist. Continue from the first unfinished action without duplicating drafts or assuming approval of their revisions.

## Evidence

Planning review only. Inspected the existing HTML, CSS, route handlers, list and editor behaviour, HTTP routes and relevant data access functions. No implementation, runtime checks, service restart or live data changes in this planning pass.

### Batch 1 — VERIFIED in isolation

- Shared split pane, tabs, confirmation dialog, responsive layout and Requirements workflow implemented in public/workspace.js, public/index.html, public/app.js and public/app.css. The server serves the new module. Record search and matching totals are implemented in src/requirements.js. API.md and COORDINATOR_GUIDE.md cover the contract and controls.
- Windows PowerShell `node --test test/api.test.js` passed using temporary data. test/demo.mjs checks the served help text, filters, literal matching, total counts, paging, invalid requests and existing workflows.
- Windows PowerShell `node test/browser.mjs` passed with headless Edge and temporary storage. Verified a six-criterion requirement beyond page one, filter recovery, independent scroll, edit and criterion identity, all four record types, approval and rejection, stale edits, failed refresh after save, mobile Back, 32 revisions including expanded history after refresh, inverse trace navigation and delayed response isolation after switching projects. Existing browser regression checks passed.
- No live server restart, deployment or data changes. Restart and reload to use the new assets. Full cross-page and device acceptance remains in Batch 6.

### Batch 2 — VERIFIED in isolation

- Implemented searchable Work, expandable Backlog with ancestor paths and Add child, and the Tasks-first Board with a right drawer. All use a single tabbed detail view and confirmed editor. Existing server completion and trace rules remain in force. The Work endpoint now supports literal title and ID search before pagination. Backlog and Board continue to fetch the full hierarchy in pages.
- Files changed in public include index.html, app.css, app.js and new work-view.js. Server updates are in src/server.js and src/work-items.js. Updated test/demo.mjs, test/browser.mjs, API.md, COORDINATOR_GUIDE.md, README.md and this plan.
- Windows PowerShell `node --test test/api.test.js` passed with temporary storage. Covered combined search filters, paging, invalid input, wrong parent type, served help and existing completion and reopening checks.
- Windows PowerShell `node test/browser.mjs` passed with temporary data and headless Edge. Compared the same task's revision, family, relationships and blockers across the three views. Verified child creation, branch folding, ancestor search, filters, drawer focus return, scroll restoration with 12 cards, delayed card response isolation, trace navigation, blocked and eligible completion, automatic Part completion, reopening and stale evidence. Requirements regression checks passed.
- No live restart or database change. Full device acceptance and rollout remain in Batch 6. Restart the service and reload the browser to use the new assets.

### Batch 3 — VERIFIED in isolation

- Implemented independent Test Cases and Test Runs panels in public/index.html, public/app.css and the new public/test-view.js. Integrated routing and linked views in public/app.js and guarded tab selection in public/workspace.js. Added the asset route in src/server.js and search and filters before pagination in src/testing.js. Updated API.md, COORDINATOR_GUIDE.md and README.md.
- Windows PowerShell `node --test test/api.test.js` passed. Added search, linked filter, run status, invalid query and served help checks in test/demo.mjs. Existing pinned revision, evidence, completion and reopening checks passed.
- Windows PowerShell `node test/browser.mjs` passed in isolated Edge. Test coverage includes case creation and revision, read-only history, linked requirement scope, mixed Task and Feature runs, saved and unsaved results, navigation cancellation, failed attempts, prior evidence, retry, run finalization, work blockers and completion. The browser check now waits for the intended requirement ID before checking its trace. Exercised 34 cases, 32 runs, a 30-step procedure, separate tab positions and mobile Back at 390 × 800.
- The run picker loads the project case list in pages independently of the Cases tab. Normal navigation back to Work, Backlog or Board refreshes completion from the server. No live restart or live data changes. Restart the service and reload the browser to use this phase. Broader cross-device acceptance remains in Batch 6.

### Batch 4 — VERIFIED in isolation

- Implemented Projects, Roles, Users and Project access using the existing split panes, tabs and confirmation controls. Updated public/index.html, public/app.css and public/app.js, and added public/admin-view.js. Creating a project selects its preview only. Explicit selection changes the working project.
- Added owner-only project summary and member reads in src/projects.js and src/server.js. Counts use active memberships, distinct assigned roles and current requirements of all statuses. Excluded revoked accounts and the synthetic Owner from member rows. Existing user revocation keeps historical membership records, while removing project access deletes the membership and role assignment for that project.
- Updated README.md, API.md and the administrator section of COORDINATOR_GUIDE.md. Owner-only endpoints remain outside the user help response.
- Windows PowerShell `node --test test/api.test.js` passed. Added checks in test/demo.mjs for authorization, missing projects, response fields, distinct role counts, membership removal and revoked users.
- Windows PowerShell `node test/browser.mjs` passed in isolated Edge. Covered preview, explicit project switching, blocked member access to admin pages, all three invitation types, one-time disclosure and dismissal, profile editing, cancellation, project grant, role assignment and replacement, member removal, profile refresh, credential transfer, individual credential revocation and account revocation. Existing coordination, Kanban and test workflows also passed.
- No live restart, live data changes, schema migration or new dependencies. Restart the coordinator and reload the browser to use Phase 4. Final cross-device acceptance and rollout remain in Batch 6.

### Batch 5 — VERIFIED in isolation

- Updated public/index.html, public/app.js and public/app.css for membership and request details, confirmed requests and decisions, notification filters and the newest-first conversation with compose and reply dialogs. The browser follows each feed cursor independently before filtering the combined list. Pending entries come first. Sequence numbers are local to each feed, so ordering across feeds is approximate.
- Updated src/messages.js and src/registration.js, API.md, README.md and COORDINATOR_GUIDE.md. Message filtering precedes pagination. Registration history is owner-only and optional.
- Windows PowerShell `node --test test/api.test.js` passed with test/demo.mjs coverage of evidence search, private replies, delivery filters and registration history permissions. `node test/browser.mjs` passed in temporary Edge with request decisions, the 51-item badge, processed history, older message search and audience changes. Existing administration and Kanban checks passed.
- No live restart, data changes, migration or dependency installation. Restart and refresh for these changes. Batch 6 remains open.

### Batch 6 — VERIFIED in isolation

- Static review covered navigation, project and owner boundaries, the split controls, modal interactions, refresh and error paths across the workspace. Phase 6 changed tests and documentation only. The existing API reference still applies.
- Windows PowerShell `npm.cmd test` passed all five tests, covering HTTP compatibility, persistence, authorization, trace, completion and reopening, migrations, backup recovery and invitation expiry.
- Windows PowerShell `node test/browser.mjs` passed with temporary SQLite data and an isolated Edge profile. The suite exercised the Kanban workflow, user and owner routes, multiple projects, long and paged records, approval, messaging, tests and evidence. Added checks for delayed responses across routes, active session revocation, keyboard divider limits and reset, expanded details, modal background and focus return, laptop and short layouts. The 640 × 360 CSS viewport with scale factor 2 approximates zoom. Test processes and temporary files were cleaned up.
- OPEN for the [live checklist](COORDINATOR_GUIDE.md#workspace-rollout-checklist), including retaining the previous application, restart, reload, read-only smoke checks, actual browser zoom and touch keyboard checks. No live service changes, backup or deployment performed.
- Read-only walkthrough checkpoint for **Two Person Chat - Kanban Acceptance** found REQ-01 through REQ-11 at revision 1, all drafts. Resume by reviewing REQ-01 Local Application Availability and its criteria before deciding whether to approve. Do not recreate the records or use TwoPersonChatDemo.

### Step 62.4 refresh correction — VERIFIED in isolation

Saved-login refresh in public/app.js now uses the authorized URL route and restores per-tab project and requirement IDs after checking identity and available projects. Fresh sign-in defaults to Messages. Windows PowerShell `node test/browser.mjs` passed in isolated Edge, including Board, Requirements with selected record, My access and blocked administrator routes. Restart and hard refresh the live application before checking Step 64.4.
