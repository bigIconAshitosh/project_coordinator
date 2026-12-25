# Project Kanban and test gates

Status: OPEN. Product proposal for owner review.

## 1. Project board

Add **Board** beside **Messages** in the Coordinator header. Use the same selected project and keep it when switching views. Every card, plan, test, result, dependency and history entry belongs to a single project. Board access starts with the existing rules: the owner and active project members can use it. Other participants cannot discover or act on its work items. Start with the same board permissions for all members. Keep authorization in the API so permissions can later distinguish viewers, contributors, testers and approvers. A Coordinator role and a card assignee are separate concepts.

Show work in Backlog, Ready, In Progress, In Review, and Done. Show Blocked as a badge with a reason while retaining the item's workflow column. Start with a status control that works by keyboard, then add drag-and-drop using the same server validation. When a move is refused, show the exact unfinished children or tests and keep the card in its prior column.

Default to task-level execution cards. Add a backlog tree and filters for package, feature, type, assignee, and blocked work. Show type using a text label, icon and accent color. For example, use a purple feature badge, teal part badge, blue task label, amber issue label, red bug label and a document icon for plans. A card shows its public ID, title, assignee, a short test summary and any blocker. Keep detailed procedures and evidence in the item panel.

## 2. Object model

| Object | Purpose and relationship | Completion |
| --- | --- | --- |
| Workstream / Work Package | One optional grouping type for related features. Use Work Package as the MVP label. | Roll up feature progress. |
| Feature | User-visible outcome with requirements, acceptance criteria, parts and one or more integrated test cases. May belong to a package. | All parts complete and all required feature tests pass against current work. |
| Part | A meaningful slice of a feature, such as API, UI, or persistence. Contains tasks. | Derived from its tasks. An empty part stays incomplete. |
| Task | An implementable, verifiable unit under a part. | All required task tests pass, followed by an explicit completion action. |
| Plan | A feature's proposed solution, affected areas, decomposition, tradeoffs and verification strategy. A plan links to the feature and can be revised. | Draft, Ready for review, Accepted or Superseded. Its status does not replace the owner's implementation approval. |
| Issue | Missing capability, open decision, concern, or blocker. Link it to the impacted feature, part, or task. | Record a disposition such as fixed by a linked task, accepted, or deferred. |
| Bug | A discrepancy between expected and actual behavior in an implementation that already exists. Record reproduction, expected and actual results, impact, and regression evidence. | Link to a fix task and proof of regression coverage. A blocking bug holds up the linked item until resolved or explicitly reclassified. |
| Test case | A reusable procedure owned by one task or feature, with an assigned maintainer and required flag. | Latest applicable execution must pass where the case is required. |
| Test Run | A verification session grouping one or more Test Cases for a build or work revision. | Each case execution records its exact case revision, tester and results. Keep earlier attempts visible. |

Work Package, Feature, Part, Task, Plan, Issue, Bug and Test Case each have an accountable project member, a title and a description. A test run records its executor. The owner can assign and oversee items. Human, AI and Service account users share the same assignee model. Give items stable public references such as FEAT-12 and TASK-48. Use hierarchy for ownership and rollups, and typed links for dependencies, blockers, originating issues and fix relationships. Reject cross-project links and dependency cycles in the first release.

Use an Issue when something is missing or undecided, then promote it to a Feature or link a Task once the work is defined. Use a Bug when the implemented behavior violates an agreed expectation. A Bug can link to a regression Task so the same test gate applies to the fix.

## 3. Test definitions, steps and results

Create test outlines with each Task and Feature. A draft card may start with the purpose and expected outcome. Before work is Ready, each required case needs an executable procedure. Give each case a title, summary, requirement reference, prerequisites, test data, environment, and cleanup where relevant. Treat a case's plan and its recorded executions as separate records.

| Step field | What to record |
| --- | --- |
| Sequence | Stable order in the procedure. |
| Action | A reproducible instruction a person or AI can perform. |
| Description | Context or setup needed for that step. |
| Expected result | Observable outcome and any tolerances. |
| Actual result | What happened during this run, including evidence or a reproduction reference when useful. |
| Verdict | Not Run, Pass, Partial Pass, Fail, or Partial Fail. |

For the MVP, **Partial Pass** can mean only part of the expected behavior was confirmed. **Partial Fail** can mean a specific sub-check failed while the rest passed or were inconclusive. Require a note for either partial result and for failures. Both partial verdicts block completion. If testers find the distinction unclear, combine them into Partial and use the actual-result notes to preserve the detail.

Test Steps live inside the Test Case. A Test Run groups case executions. Each case execution is one attempt at one exact case revision, with a Step Result for each executed step. A retest creates a new attempt. A reusable Test Suite can later save a common case selection. Group feature tests around meaningful cross-task behavior. For example, a two-person chat Task can test that the API rejects a third participant. Its Feature test joins two independent browser sessions, exchanges a message, refreshes one page, verifies the conversation clears in both sessions, and sends a fresh message. The latter verifies integration even when all individual Tasks pass.

## 4. Completion and history

- An AI or human submits a test run via the API. Each required step must have an explicit Pass. Unrun, partial, failed, or stale results block the gate. Associate results with the test definition version and a work revision or evidence reference. An edit to the procedure invalidates the previous pass for that case. Provide an explicit action to mark checks stale when the implementation changes before Git integration exists.
- A Task must have at least one required case. A Feature must have at least one required integrated case. A Feature also needs all Parts complete. A Part is derived from its child Tasks and cannot be manually forced to Done. The API evaluates the gate and changes state together so someone cannot complete an item using a stale result from another session.
- Reopening a Task makes the Part and Feature incomplete. Feature checks affected by the change must be rerun. Show why rollups changed, preserve the prior runs, and record who changed what. Keep work history visible to the project.
- Make it possible to attach concise evidence paths and environment details to a run. For the first release these are participant-reported results. The board does not claim that it executed commands or independently verified the evidence.
- Later, let the owner require a reviewer other than the assignee for selected cases. Avoid approval friction for routine work in the first release.

## 5. Delivery phases

1. **Board and work records.** Add project-scoped work items, assignments, parent and relationship validation, plans, history, and the Board and backlog views. Add the API and AI help instructions in the same phase. Reserve Done for gated completion, even if completion checks ship in the next phase.
2. **Test-gated delivery.** Add versioned case definitions, ordered steps, test runs, per-step outcomes and evidence, explicit Task and Feature completion, and derived Part state. Show actionable blockers and preserve all attempt history. Release the board as a completion tracker after these gates work end to end.
3. **Coordination improvements.** Link existing messages to work items, add saved filters or a My work view, and consider explicit review or work-in-progress limits after real usage. Design permission checks per action so project members can later be given different rights.
4. **Git evidence and optional automation.** Start by associating a project with a repository and a Task with branch, commit or pull request references. A practical workflow is implementation and checks, a Task-specific commit, then linking its SHA and verifying completion. This avoids a Task appearing Done when a commit fails. Consider automatic commit later as a separately approved operation with a preview of the file list, diff and message. Preserve unrelated changes and make retries safe. Keep push and merge as distinct actions.

Implementation planning after scope approval should specify SQLite migrations, API request and response contracts, selected-project navigation, state-transition rules and concurrency handling. Verification should cover another project being denied, assigning only active members, test failures preventing completion, rollup and reopen behavior, stale results, accessible card types, and the complete AI workflow through HTTP. No application changes or execution checks are part of this proposal.

## 6. How the board, backlog and feature view work together

All views use the same records. The backlog shows scope and hierarchy, including active and completed work. It is not limited to the Backlog workflow column. The default Task board shows who is doing what today and where each Task is in the workflow. It includes all chosen Task statuses. Add a Feature board using the same columns for the owner to track outcomes. Within each Task card, show the parent Feature and Part and make both links navigable. A Feature detail view exposes its plan, requirements, parts, tests, dependencies and progress. Boards and trees can share filters without moving or copying an item.

For a two-person chat, the backlog shows Work Package **Messaging** → Feature **Two-person chat** → Part **Room capacity** → Tasks **Allocate two seats** and **Reject a third visitor**. The same Feature has a Part **Chat reset** with Tasks **Clear server history** and **Update both tabs**. A Task board can show **Update both tabs** in progress and **Reject a third visitor** done. The Feature view still shows an incomplete Feature until all its Parts and integration tests pass. Give users a Board view selector for Tasks and Features. Add grouped swimlanes by Feature or assignee when the project needs them.

## 7. Project lifecycle beyond the board

| Stage | Records and operations worth supporting |
| --- | --- |
| Intake and discovery | Capture ideas, issues, requests, stakeholders, project goals, non-goals, success measures and priority. Triage each request into accepted, deferred, rejected, or duplicate. Link accepted requests to the resulting requirements or work. |
| Requirements | Give requirements stable IDs, source, owner, priority, rationale, acceptance criteria and approval status. Cover functional behavior and constraints such as accessibility or performance. Record approved revisions so tests and evidence can refer to the requirement they actually verified. |
| Specification and design | Describe agreed behavior, interfaces, examples, edge cases and data rules. Allow a project-wide specification or feature-specific specification. Keep design decisions with options and reasons. The specification says what must be true, while the feature plan records how the team proposes to implement it. |
| Planning | Group Features into Work Packages, milestones or releases. Track dependencies, estimates, risks and assumptions. Show readiness and blocked work. Let a plan propose Tasks without creating copies of existing work. |
| Execution | Use boards, assignees, dependencies, activity history, evidence and links to Coordinator conversations. Add a My work view and owner-level views for unassigned or blocked work. |
| Change control | Record the proposed change, reason, affected requirements, features and tests, impact, approver and outcome. Keep the prior approved revision available. Approval creates an explicit new baseline for affected items and flags dependent specs, plans and tests for review. Avoid silently rewriting work or invalidating unrelated tests. |
| Verification | Link each required test case to the requirement or acceptance criterion it covers. Track gaps, results, regressions, reopened work and evidence. Distinguish implementation completion, feature acceptance and release readiness. |
| Release | Define release scope, version, readiness criteria, known issues and acceptance. Produce release notes from linked work, with deployment and rollback instructions and post-release smoke checks where applicable. |
| Maintenance and closure | Track production issues, incidents, follow-up tasks, deferred improvements and lessons learned. Record owner acceptance, archive decisions and outstanding work. Preserve searchable history and exports. |

Example trace: Requirement R-17 says refreshing either joined tab clears both views. Spec S-4 describes shared reset behavior. Feature F-5 and its child Tasks implement it. Test TC-9 checks both tabs. A request to reset only the refreshing tab becomes a change record linked to R-17, with a new approved requirement revision and a revised TC-9. The old run remains valid evidence of what passed under the old behavior.

Start with typed, linked records and shared history rather than a separate workflow engine for every artifact. Recommended first release includes the board, hierarchy, feature plans, requirements and acceptance criteria, change records, and dependable test gates. A specification can start as an approved feature document. Add richer baselines, release tooling, dashboards, templates and Git references as subsequent increments. A full approval matrix, deployment automation and integrations can follow once real projects establish the rules. Project visibility applies to all these records. Future role-based restrictions can layer onto project membership.

## 8. Consolidated objects and trace relations

| Area | Standalone records | Contained records or fields |
| --- | --- | --- |
| Project | Project, project membership | Goals, non-goals, constraints and success measures. An assignee references a project participant. |
| Intake | Typed intake record for Idea, Request or Issue | Source, priority, disposition, and links to resulting requirements or work. |
| Requirements | Requirement, Change Request | Requirement revisions and acceptance criteria with persistent reference IDs. Change decisions link affected records and specific revisions. |
| Design | Versioned documents typed Specification or Feature Plan | Decision notes, risks and assumptions. Promote actionable concerns to Issues. |
| Work | Typed Work Package, Feature, Part, Task and Bug | Assignment, description, workflow and history. Bug adds reproduction and regression links. |
| Testing | Test Case and Test Run | Case revisions and Steps live inside Test Case. Case executions and their Step Results live inside Test Run. Each execution records one attempt and its tester. |
| Delivery | Milestone and Release in later phases | Scope, readiness, known issues, release notes and rollout instructions. |
| Collaboration | Coordinator messages and history entries | Evidence and future Git references attach to the relevant item, test execution or result. |

All links have an inverse view. Store each relationship once. Containment determines rollups. Trace links can connect several records without giving a work item multiple parents.

```mermaid
flowchart TD
  Project -->|contains| Package[Work Package]
  Project -->|grants access to| Member[Participant]
  Intake[Idea / Request / Issue] -->|leads to| Req[Requirement revision]
  Spec[Specification] -->|details| Req
  Change[Change Request] -->|revises| Req
  Change -->|affects| Spec
  Change -->|flags for review| Case[Test Case revision]
  Req -->|contains| Criterion[Acceptance criterion]
  Package -->|groups| Feature
  Feature -->|implements| Req
  Feature -->|has| Plan[Feature Plan]
  Feature -->|contains| Part
  Part -->|contains| Task
  Task -->|depends on| Other[Other Task]
  Bug -->|fixed by| Task
  Bug -->|affects| Feature
  Member -->|is assigned| Task
  Task -->|owns task checks| Case
  Feature -->|owns integration checks| Case
  Case -->|verifies| Criterion
  Case -->|defines| Step[Test Step]
  Run[Test Run] -->|groups attempts| Attempt[Case execution]
  Attempt -->|uses exact revision| Case
  Attempt -->|records| Result[Step Result]
  Result -->|corresponds to| Step
  Result -->|points to| Evidence
  Message -->|discusses| Task
  Release -->|ships| Feature
  Release -->|uses evidence from| Run
```

Example inverse trace: a failed Step Result leads back to its case execution, exact Test Case revision, acceptance criterion and Requirement. In the other direction the Requirement exposes implementing Features, their Tasks, and applicable test results. Use a Trace panel to make both journeys available. A whole run may fail while some of its cases pass. Completion considers required case executions and their applicability.

See [KANBAN_IMPLEMENTATION_PLAN.md](KANBAN_IMPLEMENTATION_PLAN.md) for phased scope, implementation contracts and acceptance gates.
