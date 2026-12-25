# Owner visibility, profiles and Bin

Approved with the dependency interaction below. Implement in six phases. Phase 3 covers storage and APIs, Phase 4 covers records and Bin UI, Phase 5 extends deletion to work and testing, Phase 6 covers verification and rollout.

Pause the walkthrough after 64.9. The observed live baseline is 12 draft requirements in Two Person Chat - Kanban Acceptance. Temporary UI Verification is REC-457bbd17-fa1b-4e13-b1cb-b911a432e1f4, revision 2, both revisions by ashitosh. Keep the live record untouched until the owner completes the deletion flow.

## 1. Visibility investigation and correction

VERIFIED in isolation for member-created records. Live reproduction OPEN. The shared project access check permits owners and the records query has no creator filter. An already open list could stay stale until manual refresh. Added focus and tab refresh outside dialogs, project label, Clear filters and projectTotal. The HTTP suite and isolated Edge run passed. Edge exercised an owner view with a separate member HTTP credential creating and editing a draft, comparing list counts and history access, restoring selection and clearing filters. Separate live profiles still need confirmation after restart. No live data changes.

- Compare separate owner and member browser profiles on the exact same project ID. Compare the unfiltered HTTP list, totals, detail and history with rendered rows after another user creates and edits a draft. Check project preview versus selection, saved login, multiple projects, filters, paging, late responses and refresh after switching tabs.
- The current project access check accepts owners and the records query has no creator restriction. Identify the failing layer before modifying it. Distinguish no project, empty, filtered, loading and failed states. Display active project and filtered count, offer Clear filters and preserve selection on refresh. Revalidate when returning to the tab without discarding drafts.
- Check records, work hierarchy, trace, cases and runs for owner coverage independent of author, assignee, state and membership. Preserve project isolation and existing private credential boundaries. Only the application owner has administrator authority.

## 2. Profile and navigation

VERIFIED in isolation. Added GET /me/profile in src/users.js and src/server.js and the header menu and read-only profile in public/index.html, public/app.js and public/app.css. The owner-only Bin destination is a placeholder until Phases 3–4. Windows PowerShell `node --test test/api.test.js` passed with test/demo.mjs checks for anonymous denial, owner scope and the Service account field list. `node test/browser.mjs` passed with a member role, member Bin denial, owner navigation, mobile menu bounds, Escape and profile reload. Updated API.md, COORDINATOR_GUIDE.md and README.md. No migration or live restart.

- Add an accessible avatar button beside the bell, using a generic icon or initials. Anchor a popover with display name, username if present, account type, active project and role when applicable, and See more. Support Escape, outside click, keyboard focus return and narrow screens. Retain Sign out.
- Add #profile with identity, public ID, description and memberships with roles. Show the owner as administrator without inventing an ordinary user or membership. Use authenticated self data, adding GET /api/v1/me/profile if needed. Never display tokens or invitation URLs. Keep account editing and photo uploads outside this release.
- Add an owner-only Bin button to Profile and protect #bin on direct navigation, refresh and identity changes.

## 3. Soft deletion and HTTP contract

VERIFIED in isolation. Schema 12 adds object_deletions and active_records. The [Bin contract](API.md#bin-contract) includes a read-only dependency check for Phase 4. All trace endpoints and criterion references in any saved test case revision block deletion. Windows PowerShell `npm.cmd test` passed six tests with temporary data, including a v11 upgrade with two revisions, member denial, blocked writes, active record filtering, history, retries, restart, pagination and repeat deletion after restore. No live migration or deletion. Browser controls remain OPEN for Phase 4.

- Start with project records (requirement, specification, plan, change). Extend to work packages, features, parts, tasks, issues, bugs, test cases and runs after dependency tests. Keep projects, users, roles, access, messages and credentials outside this first scope. Steps, criteria, attempts and evidence stay with their parent.
- Add a versioned SQLite migration with a deletion history table. Key active entries uniquely by project, type and object ID. Capture title, revision, prior state, reason, server timestamp and authenticated actor. Preserve all revisions, evidence and original IDs. Record restore actor/time separately. No purge or automatic expiry.
- Proposed owner-only routes under /api/v1: POST /projects/:projectId/bin with type, objectId, expectedRevision and reason, GET /bin with project, type, search and cursor filters, GET /bin/:entryId and POST /bin/:entryId/restore. Validate reasons after trimming (1–1000 characters). Authorize on server, derive metadata server-side, reject stale versions and duplicate actions atomically. Support safe retries.
- Exclude deleted items from active lists, direct access, counts, searches, selectors, exports if present and editing. Block deletion when active children, dependencies, pinned test history or required coverage would be compromised. Return blockers with links. Never cascade silently or let removal satisfy completion. Keep historical references readable as archived references.

## 4. Owner workflow and recovery

VERIFIED in isolation. Added public/bin-view.js, served by src/server.js, and updated public/index.html, public/app.js and public/app.css. Windows PowerShell `npm.cmd test` passed all six tests. `node test/browser.mjs` passed with temporary data including member restrictions, blank reason validation, both confirmation cancellations, dependency blocking, two-revision inspection, project filtering, search, mobile Back, restoration and rejection of a concurrent edit during confirmation. Updated README.md and COORDINATOR_GUIDE.md. Live rollout remains paused at Step 64.9. No live data changes or restart.

- When dependencies block deletion, keep Delete visible and grey for the owner with aria-disabled and prevent activation. Hover or focus explains what blocks deletion. Provide a focusable dependency control for keyboard and touch. Show the object type, blocking IDs and titles, View dependencies and Close. Recheck on the server at submission. Hide Delete entirely for non-owners.

- Delete in the selected object's detail actions opens a required reason dialog. Delete in that dialog opens a separate final confirmation showing project, type, title, ID, revision and reason. Confirm moves it to Bin. Cancel returns to the previous dialog with reason intact. Escape or closing never commits. Disable duplicate submits, show errors in context and refresh affected counts after success.
- Bin defaults to the selected project with an explicit All projects option. Use the existing split layout with searchable, paged rows, type/project filters, newest deletion first, read-only details and revision history. Show deletion date/time, actor, reason and previous state. Display timestamps locally.
- Restore with confirmation to the original project after dependency checks. Preserve ID and history. Revalidate completion and approvals before reactivating stale results. Keep restored entries in audit history, outside the active Bin.

## 5. Work and testing

VERIFIED in isolation. Extended src/bin.js, src/server.js, src/db.js, src/work-items.js, src/testing.js and src/completion.js. Connection-local views use existing schema 12. Extended public/bin-view.js, public/app.js, public/test-view.js, public/index.html and public/app.css. Windows PowerShell npm.cmd test passed six tests, including all eight added types, blocked hierarchy completion, current passing and failing evidence, stale attempts, archived write denial and dependency-ordered restoration in test/demo.mjs. Windows PowerShell node test/browser.mjs passed in isolated Edge including run, case and feature deletion and recovery, mobile run layout and prior regression checks. Updated README.md, COORDINATOR_GUIDE.md and API.md. Live migration and the walkthrough remain paused for Phase 6.

Apply the same dependency checks, disabled action, confirmations, Bin and restore to packages, features, parts, tasks, issues, bugs, cases and runs. Verify completion and historical evidence before and after restoration.

## 6. Verification and rollout

**VERIFIED in isolation. Live rollout OPEN at [Step 64.10](COMBINED_ROLLOUT.md#step-6410--backup-and-upgrade).**

- Windows PowerShell `npm.cmd test` passed all seven tests. Added a schema 11 fixture with 12 drafts and two revisions of one record in test/migration.test.js. Exercised scripts/backupDB.ps1 on both schema versions using PowerShell 7. Verified byte equality, rollback after a deliberate schema collision, recovery to a separate directory, upgrade, archive, restart from a schema 12 backup, both revisions and restore. Integrity and foreign-key checks passed.
- `node test/browser.mjs` passed using temporary Edge data. Covered member and owner access, project switching, menu and profile, prevented deletion, reason validation, both confirmation cancellations, concurrent revision conflict, Bin search, mobile Back, evidence, completion and ordered restoration. Temporary test stores and profiles were cleaned up.
- Reviewed the live installation read-only. Schema 11, 12 draft requirements, four memberships and assignments, ten messages, no work items, test cases or runs. No live backup, migration, restart or deletion performed. Updated README.md, COORDINATOR_GUIDE.md, API.md and COMBINED_ROLLOUT.md. PowerShell blocks were syntax checked. The live owner and Ashitosh checks, physical keyboard checks and owner cleanup remain OPEN.

- Test HTTP and Edge against temporary data with two projects, multiple identities, prohibited direct actions, delayed loads, cancellation, empty reasons, conflicts, repeat submits, linked records, deleted visibility, restore, restart, migration and mobile navigation. Update README, API, help and rollout instructions.
- Before live migration, stop and verify a single-file backup beside the database. Update schema checks for the new release. Verify the owner sees 12 drafts first. The owner can then move only the temporary record to Bin, verify 11 active requirements for both profiles and inspect both saved revisions in Bin. Test restore in isolation. Resume Step 65.
