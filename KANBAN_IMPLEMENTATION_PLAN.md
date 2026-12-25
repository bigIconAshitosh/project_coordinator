# Kanban implementation plan

Status: Phases 1–4 implemented. Phase 5 VERIFIED on temporary data. Live rollout OPEN. Schema v11 uses user IDs for memberships, assignments and assignee validation. Human, AI and Service account users follow the same completion rules. This implements the project Board, Backlog, Requirements, Trace and Tests scope. Git, separate permission roles, reusable suites and release automation are later work. See KANBAN_PROPOSAL.md for the object model.

## UI and API parity

For each delivered user operation, include a browser control and a documented HTTP API in the same delivery batch. The browser calls that API and inherits the same validation, permissions and revision checks. API results are the source of truth. Verify both entry points before marking a workflow complete. This applies to work items and links, requirements and decisions, grouped runs and step outcomes, and completion or reopening. Internal bookkeeping stays internal.

## Phase 1. Project boundary and records

- Add the next SQLite migration in src/migrations and register it in src/db.js. Add work items, project-scoped public number sequences, typed links and activity. Use foreign keys and project-scoped uniqueness. Back up the live database before eventual startup. Never rebuild existing project, identity or message tables.
- Add src/work-items.js and project routes in src/server.js. Provide GET and POST /api/v1/projects/:projectId/work-items and GET and PATCH /work-items/:id under that project. List filters include type, parent, state and assignee, with bounded cursor pagination. Whitelist fields and link types and validate parent type, membership, same-project references and hierarchy or dependency cycles. Reject stale edits with 409 using a record revision. Store mutations and activity together.
- Support owner and active project members via projectAccess on every read and write. Assignees must be active project members, with Owner as an explicit owner principal where applicable. Preserve old assignee labels in history after revocation and show current inactive assignments for reassignment. Reject nonmembers even when an item ID is known.
- States are Backlog, Ready, In Progress, In Review and Done. A blocker is an explicit reason or blocking link. Keep Done unavailable for gated items until Phase 4. Derive Part and Feature progress separately from workflow.
- Exit checks: migration preserves existing data, project isolation, valid parent assignment, race-safe numbering, stale writes and blocker/cycle validation.

## Phase 2. Project views and trace

- Add Board, Backlog and Requirements views under the current selected-project header in public/index.html, public/app.js and public/app.css. Use a Task board by default and a Feature board selector. Reuse item detail across boards and tree. Show type text and icon, assignee, parent breadcrumb, blocker and completion summary. Start with a keyboard-friendly state control. Any later drag-and-drop must call the same state endpoint.
- Add requirement and document persistence and src/requirements.js. Version requirements, criteria references, Specifications and Feature Plans. Implement Change Requests with affected record links, disposition and approval history. Proposal approval and authorization to edit or execute project code remain distinct. Require owner authority for approved baselines and formal change decisions in this MVP. Group project visibility remains common.
- Add per-item trace GET and typed link writes. Return incoming and outgoing links with access checks and bounded pagination. Link requirement revisions to Features and criteria to test cases. Show hierarchy independently of relationship links. The panel should answer what this item implements, what implements it, what verifies it, and what changed.
- Reset project-scoped lists on project change and disregard late responses. Retain selected project when switching views. Show an explicit reason when an edit or move is rejected. Update API.md and COORDINATOR_GUIDE.md alongside deployed view contracts.
- Exit checks: same IDs open from the board and backlog, trace works in both directions, versions survive edits, approvals obey owner authority, and no cross-project leakage on search or links.

## Phase 3. Tests and grouped runs

- Add src/testing.js and migration tables for case, case_revision, ordered step, test_run, case_execution, step_result and evidence references. Case owner is a Task or Feature, with explicit required status and criterion links. Steps are contained within a revision. Keep case revisions immutable after use. Test runs capture label, environment and work/build reference. Each selected case creates an execution pinned to exact case and work revisions. Never silently upgrade an execution to the latest case.
- Proposed API under the project prefix: GET/POST /test-cases, GET /test-cases/:id, POST /test-cases/:id/revisions, GET/POST /test-runs, GET /test-runs/:id, POST /test-runs/:id/executions and PUT /test-runs/:id/executions/:executionId/steps/:stepId. Add explicit finalize actions for executions and runs. Validate step membership, actor, state and optimistic revision. Show clear 400, 404 or 409 failures. Finalized executions cannot be rewritten. Retest creates a new execution with a new attempt number, including within the same run.
- In Tests view, open a reusable case separately from a grouped run. Let users select several cases when opening a run, then enter each step's actual result, verdict and evidence. Include Not Run, Pass, Partial Pass, Fail and Partial Fail. Require notes for incomplete or failed outcomes when submitted as final. Keep drafts editable. Derive case and run summaries independently. A run closes after its executions are finalized, even if some failed.
- Exit checks: grouped runs can contain pass, fail and retest attempts, another case's step cannot be written, old results remain interpretable after procedure edits, and evidence links do not execute commands or expose credentials.

## Phase 4. Completion rules and reopening

- Add one shared server evaluator in src/completion.js. Use it for work-item details, board summaries and state transitions. A Task needs at least one required case and every required case must have a passing latest applicable finalized execution. A Feature needs at least one Part, every Part complete, and the same gate for its own integration cases. A Part requires at least one Task and every Task Done. A Work Package reports Feature progress. Unresolved blocking links prevent completion. An empty scope never passes a gate automatically.
- An execution passes only when all required steps are Pass. Partial outcomes, stale revisions and missing evidence where required are blockers. Match evidence to current case revision and work revision. Record drafts separately from finalized attempts so an unfinished attempt does not overwrite a recorded verdict. A newer finalized failure for the current revisions supersedes an earlier pass. A run-level failure never cancels passing executions of other cases.
- Add explicit complete and reopen API actions through the work transition route. Recheck the full gate and revisions inside a transaction. On rejection return machine-readable blockers with item and case IDs. On a relevant body of work changing, advance its work revision, invalidate affected evidence and recompute Part and Feature state. Reopening a child invalidates its parent's completion and affected feature checks. When there is no Git integration, provide an explicit implementation-changed action. Changing an assignee, label or layout does not invalidate evidence. Record every automatic reopening in activity.
- UI shows each missing or failing case and links to the relevant procedure or result. Both drag-and-drop and API callers eventually use the same gate. Link requirements to their latest applicable evidence via Trace without inferring that an approved requirement has been implemented.
- Exit checks: successful Task and Feature gates, empty or partial failure cases, separate case and run verdicts, newer failure replacing a pass, stale case and work revisions, reopening cascades, and concurrent completion or test updates.

## Phase 5. Acceptance and rollout

- Verify a full sample project using isolated data. Create a requirement and change proposal, approve a revision, link a Feature, Plan, Part and two Tasks, run their checks in a grouped run with one failure, retry that case, complete the Tasks, complete the Feature integration check, and trace evidence back to the requirement. Reopen one Task and confirm the Feature gate reopens. Use two identities plus an outsider to verify both standard membership and rejection.
- Add focused HTTP and migration checks in test/ and extend test/browser.mjs for project switching, board and backlog, inverse trace, multi-case results, keyboard operation and visible gate failures. Run npm.cmd test and node test/browser.mjs in Windows PowerShell only under authorized execution scope. Record actual results in IMPLEMENTATION_PLAN.md.
- Release sequence: stop service, back up live data, restart to apply the migrations, reload browser and refetch /api/v1/help. Verify against temporary data before live rollout. Document restoration from backup if the migration fails.

## Phase 6. Owner triage, change impact and reviews

Deliver these first after the core board and tests are usable.

- **Needs attention.** Add a project-scoped view of blocked work, pending decisions, failed or stale required tests, unassigned cards and outstanding reviews. Derive each entry from its source record. Link directly to the decision, item or test execution. Keep this separate from chat unread status. Verify that resolving the issue removes it from the queue and that another project cannot see it.
- **Change impact preview.** Before a baseline change is approved, show potentially affected requirements, specifications, plans, work and tests from Trace. Let the owner confirm what needs review. Save the approved review set with the change decision and flag those records. Recheck revisions on approval. Verify that historical results remain readable and unrelated cases retain their applicability.
- **Review handoff.** Let an assignee send a work revision for review with a summary, evidence and known gaps. A reviewer can accept or request changes against that revision. Show both actions in history and in Needs attention when open. Independent review is optional per project or item type. Test evidence gates still apply. Verify that a decision about an older revision cannot accept a newer one.

## Phase 7. Personal queues and team workflow

- **My work and saved filters.** Combine assignments, review requests and failed checks assigned for investigation. Save project views such as Blocked Features or Ready Tasks with no assignee. Apply current project access whenever a saved view is opened.
- **Optional work claims.** Keep the accountable assignee separate from the participant actively working. Allow one live claim per item and an owner release or reassignment for stale claims. Make competing claims atomic. Verify a rejected claim leaves the current assignee and claim intact.
- **Dependencies and workload.** Extend typed links into blocked and recently unblocked views. Show counts and evidence-backed progress. Add optional work-in-progress limits after real usage. Keep the same controls accessible from both Board and Backlog.
- **Templates and discussions.** Provide Feature plan, Bug report, Change Request and test procedure templates. Keep checklist progress separate from required evidence gates. Link Coordinator messages to cards and allow an explicit preview before converting a message into a draft Issue or Change Request.

## Phase 8. Release readiness and history

- **Milestones and release snapshots.** Show planned scope, completion, verified evidence and accepted known issues. Freeze the specific requirement revisions, applicable results and linked work at release acceptance. Include Git references when available. Verify a later edit cannot rewrite a historical release.
- **Test suites and regression history.** Save a reusable case selection. Starting a run pins the selected case revisions. Show recurring failures and missing checks for the current work revision. Verify that editing a suite does not alter a past run.
- **Export and archive.** Export a readable Feature or Release report with requirements, traces, test evidence, decisions and unresolved issues. Apply project visibility and exclude credentials. Archive projects with readable history and no ordinary work mutations.
- **Git remains a separate increment.** Start with commit and pull request evidence. Plan any commit, push or merge automation separately.

Phases 6–8 are the agreed expansion roadmap. Core implementation and each expansion batch still require explicit implementation approval. Confirm interfaces, migrations, and execution coverage when each batch is planned.

## Implementation checkpoint

- Phase 1 work-record foundation: VERIFIED in the API and migration suite. Schema v7 and the work-item API now support project-scoped creation, list, read, revision-checked edits, parent validation, assignments, activity recording and typed link creation. Dependency cycles are rejected.
- Phase 5: VERIFIED for isolated acceptance and recovery. See IMPLEMENTATION_PLAN.md.
- Phases 6–8: deferred per owner direction. The rollout has not touched the live database.

Phase 1 parity update: the header's Work view lists, creates and opens work items, changes assignee or state, edits hierarchy or blocker, and shows and adds links. The assignee API lists active project members. Work item detail exposes project-scoped incoming and outgoing work links. This initial work list precedes the full Board, Backlog and Trace views.
Phase 1 browser/API parity: VERIFIED. The API suite passed. Edge created and edited a Feature through Work, created its child Part, and added and displayed a relationship. Temporary data only.

Phase 2: VERIFIED for the API and browser flows exercised. Schema v8, project records and revision approvals, Board and Backlog, and bidirectional revision-pinned work/record trace are implemented. Change approval preserves the target baseline until a new target revision is approved. Test-case trace links and completion gates depend on Phases 3–4. No live database was migrated.

Phase 3: VERIFIED for the exercised API and Edge workflows. Schema v9 stores immutable case revisions, ordered steps, grouped runs, attempts, per-step results and evidence. The API check covered two cases, a partial failure, a revised-case retest, finalization, and project isolation. Edge created a case, exercised the run and result forms, and displayed finalized evidence. Verification used temporary data.

Phase 4: VERIFIED for the exercised API and Edge flows. Schema v10 separates work revision from edit revision and adds per-step evidence requirements. Work summaries, detail and transitions share server evaluation. Reopenings and rollups record activity. Trace points to current executions. No live migration.

Phase 4 follow-up: VERIFIED with temporary data. Both HTTP and migration tests passed. HTTP checked stale case versus work revisions and exclusion of historical evidence from current Trace results. Headless Edge checked unsaved edits, Task completion and reopening, the changed work revision, and navigation to the prior evidence and procedure. No live data changed.
