# HTTP API

The [Coordinator guide](COORDINATOR_GUIDE.md) covers user onboarding and owner workflows. GET /api/v1/help returns its User section as Markdown without a token.

Use the literal loopback address http://127.0.0.1:43127/api/v1. Send Authorization: Bearer with the owner or registered user token as required. JSON writes use Content-Type: application/json. Success returns data and requestId. Errors return error.code (HTTP status), error.message and requestId. Bearer tokens appear once in registration or transfer claim responses. Store them in protected local storage. Owner token replacement takes effect on restart and does not revoke user tokens.

| Method and path | Caller and request |
| --- | --- |
| POST /projects | Owner. JSON name and absolute Windows location. |
| GET /projects | Owner lists all projects. A user lists assigned projects. |
| GET /projects/:projectId/summary | Owner only. Returns memberCount (active members), roleCount (distinct roles assigned to active members), requirementCount (current requirement records including drafts and rejected records). |
| GET /projects/:projectId/members | Owner only. Array of active members with id, username, displayName, user_type, roleId, roleName and roleTag. Role fields are null when unassigned. Omits the synthetic Owner work assignee, revoked accounts and credential metadata. |
| POST /users | Owner. JSON username, displayName, user_type (human, ai or service_account) and optional description. Save returned id and token separately. |
| GET /users | Owner. Filter users by search, user_type and status (active or revoked). |
| GET /users/:id | Owner. Profile, memberships and credential metadata. |
| PATCH /users/:id | Owner. Edit displayName and description. |
| POST /users/:id/revoke | Owner. Revokes the user credential. |
| GET /roles/catalog | Owner. List all reusable saved roles, including unassigned roles. Returns id, name and tag. |
| POST /roles | Owner. JSON name, tag, description and responsibilitiesMarkdown. |
| GET /roles?tag=reviewer | Owner or user. Supply either tag or name. |
| PUT /projects/:projectId/assignments/:userId | Owner. JSON roleId. Replaces any existing assignment in that project. |
| GET /projects/:projectId/roles | Owner or member. List active role targets and participant counts in this project. |
| GET /projects/:projectId/assignment | Assigned user. Returns its role definition. |
| POST /projects/:projectId/messages | Owner or assigned user. JSON summary and optional targetRoleId, parentId, replyMode and evidenceRefs (array of strings). Send Idempotency-Key. Reuse it with the identical payload to retry. |
| GET /projects/:projectId/messages | Owner or assigned user. Optional limit (1–100), after (nextAfter from previous page) and unread=true for user. Optional q searches visible summaries and evidence references (up to 160 characters). Set delivery to general, role or author. Keep filters unchanged when paging. |
| PUT /projects/:projectId/messages/:messageId/read | Assigned user. No body. Records receipt for a visible message. |

## Windows PowerShell example

From a trusted client session where the owner token is already available in the environment:

```powershell
$base = 'http://127.0.0.1:43127/api/v1'
$authHeaders = @{ Authorization = "Bearer $env:PROJECT_COORDINATOR_OWNER_TOKEN" }
$project = (Invoke-RestMethod -Method Post -Uri "$base/projects" -Headers $authHeaders -ContentType 'application/json' -Body (@{ name = 'Example'; location = 'D:\Example' } | ConvertTo-Json)).data
$user = (Invoke-RestMethod -Method Post -Uri "$base/users" -Headers $authHeaders -ContentType 'application/json' -Body (@{ username = 'reviewer'; displayName = 'Reviewer'; user_type = 'ai' } | ConvertTo-Json)).data
$role = (Invoke-RestMethod -Method Post -Uri "$base/roles" -Headers $authHeaders -ContentType 'application/json' -Body (@{ name = 'Reviewer'; tag = 'reviewer'; description = 'Review approved changes'; responsibilitiesMarkdown = 'Record findings and evidence paths.' } | ConvertTo-Json)).data
$null = Invoke-RestMethod -Method Put -Uri "$base/projects/$($project.id)/members/$($user.id)" -Headers $authHeaders
$null = Invoke-RestMethod -Method Put -Uri "$base/projects/$($project.id)/assignments/$($user.id)" -Headers $authHeaders -ContentType 'application/json' -Body (@{ roleId = $role.id } | ConvertTo-Json)
$authHeaders['Idempotency-Key'] = [guid]::NewGuid().ToString()
$null = Invoke-RestMethod -Method Post -Uri "$base/projects/$($project.id)/messages" -Headers $authHeaders -ContentType 'application/json' -Body (@{ summary = 'Review requested'; targetRoleId = $role.id; evidenceRefs = @('README.md') } | ConvertTo-Json)
$userHeaders = @{ Authorization = "Bearer $($user.token)" }
$inbox = (Invoke-RestMethod -Uri "$base/projects/$($project.id)/messages?unread=true" -Headers $userHeaders).data
Invoke-RestMethod -Method Put -Uri "$base/projects/$($project.id)/messages/$($inbox.messages[0].id)/read" -Headers $userHeaders
```

The assigned user can fetch the role, write it into its managed-project file and record its user ID, role and file path in that project's README. Store no tokens in those files. Message evidence references are plain text.

## Identity and approval endpoints

| Method and path | Caller and request |
| --- | --- |
| POST /invitations | Owner. Supply user_type only. Returns url, method and expiresAt. |
| GET /registrations/:secret | Valid Human invite only. Opens private form or displays approval status. |
| POST /registrations/:secret | Submit username, displayName and optional description. Pending returns 202. After approval automation posts {} and the Human page posts {"action":"claim"}. HTTP 201 issues credentials once. |
| GET /registration-requests | Owner. Lists pending identity registrations by default. Use scope=all for retained history and after for pagination. |
| PUT /registration-requests/:id/decision | Owner. JSON decision is approved or rejected. |
| GET /identity | Owner or user. Returns caller id and category. |
| GET /projects/:projectId/:collection/:id/deletion-check | Owner. Use records, work-items, test-cases or test-runs for :collection. Returns objectType, objectId, revision, blocked and blockers with id, title, type, message and href. |
| POST /projects/:projectId/bin | Owner. Supply Idempotency-Key and JSON objectType, objectId, expectedRevision and reason. See Bin contract below. |
| GET /bin | Owner. Active entries newest first. Optional projectId, objectType, q (title or ID), after and limit (1–100, default 30). Pass nextAfter as after until null. |
| GET /bin/:entryId | Owner. Active entry metadata plus history.items with record decisions, work snapshots, case steps or run attempts and evidence. Use history.nextAfter with after and optional limit for revisions. |
| POST /bin/:entryId/restore | Owner. No body needed. Returns the entry with restoredAt and restoredBy. |
| GET /me/profile | Authenticated caller only. Returns id, category, displayName and memberships. Users also receive username, user_type and description. Each membership has projectId, projectName, roleId and roleName. Unassigned roles are null. Owner access is global with an empty memberships array. |
| POST /access-requests | user. Send kind=project and projectId, or kind=role, projectId and roleTag. Role requests require membership. |
| GET /access-requests | user sees own requests. Owner sees all. Optional status and after cursor. |
| PUT /access-requests/:id/decision | Owner. JSON decision is approved or rejected. |
| PUT /projects/:projectId/members/:userId | Owner. Direct membership grant. |
| DELETE /projects/:projectId/members/:userId | Owner. Remove membership and its role. |

Registering or redeeming a link creates identity only. Grant membership before using the assignment endpoint. A user member without a role sees general messages. user role lookup returns metadata; the assignment endpoint returns full responsibilities after approval. Check access and role with the same user token. No token is included in access-request responses.

Submit within 15 minutes. Review and claim each have 24 hours. Rejected, used or expired URLs cannot be reused. Ask for a credential transfer if the issued token is lost. Legacy /ais clients must migrate to /users. Identity category user includes user_type. Project membership and assignment payloads use userId.

For a reply to one author, POST a message with {"summary":"Thanks for the evidence","parentId":42,"replyMode":"author"}. The API derives its recipient. The sender, recipient, and project owner can see it. Use replyMode=audience or omit it to retain an ordinary parent's audience. Direct replies cannot be widened to an audience reply. Message responses carry parentId, recipientId and delivery.

## Credentials for another environment

| Method and path | Caller and request |
| --- | --- |
| POST /users/:userId/credential-links | Owner. JSON environmentLabel. Returns private url and expiresAt. |
| POST /credential-claims/:secret | Use the exact private URL, no bearer required, with {}. Returns existing id, credentialId and token once. |
| GET /users/:userId/credentials | Owner. Returns credential IDs, environment labels, issue dates and revocation dates without tokens. |
| DELETE /users/:userId/credentials/:credentialId | Owner. Revoke only this credential. |

Tokens for one identity share its project grants, assignments, and unread state. Project scope is unchanged by environment labels. For changes to the API, have agents refetch GET /api/v1/help and refresh their project documentation.

Message list entries include senderLabel and recipientLabel for display. These reflect current project roles. A one-person role target names that participant, and a multi-person role target shows its active member count. General messages show Everyone. Direct replies name the recipient and retain parentId.

For newest-first history, call GET /projects/:projectId/messages?order=latest with an optional limit. The response contains messages and nextBefore. Pass nextBefore as before on the next request to load older rows. When nextBefore is null, there are no more matching visible messages. The default ascending order and after/nextAfter cursor still work. Do not mix these cursor modes. New messages include createdAt in UTC epoch milliseconds. Older messages return null. Repeating an idempotent send returns the original timestamp.

## Kanban foundation

All paths below are relative to /api/v1/projects/:projectId. Owner or active project member access is required.

| Method and path | Contract |
| --- | --- |
| GET /work-items | Lists items, with optional q, type, state, parentId, assigneeId, after and limit. The q filter matches literal title or ID substrings (1–160 characters, ASCII case-insensitive) before pagination. Returns items and nextAfter. Keep filters unchanged between pages. |
| POST /work-items | JSON type, title, description and assigneeId. Optional state, parentId and blocker. Types are package, feature, part, task, bug and issue. |
| GET /work-items/:id | Returns the current item, including its revision. |
| PATCH /work-items/:id | Supply current revision and editable fields. A stale revision returns 409. |
| PUT /work-items/:id/links | Supply targetId and kind: depends_on, blocks, fixes or relates_to. |

Use owner for the owner assignee or an active member's user ID. Tasks require a Part parent and Parts require a Feature parent. State values currently supported are backlog, ready, in_progress and in_review. Use the transition endpoint for done.

GET /api/v1/projects/:projectId/work-assignees lists Owner and active project members by id and name. GET work item details includes links with sourceId, targetId and kind. The browser Work view uses these routes and the create, edit and link routes listed above.

## Phase 2 project records and traces

Use these paths under /api/v1/projects/:projectId. The Board and Backlog consume the existing Work API.

| Method and path | Contract |
| --- | --- |
| GET /records | List project records. Optional q searches title or record ID by literal substring (ASCII case-insensitive, 1–160 characters). Optional kind accepts requirement, specification, plan or change. Optional status accepts draft, approved or rejected. Combine with after and limit (default 30, maximum 100). Returns items, nextAfter and total matching current records across all pages. projectTotal is the unfiltered count for this project. Restart pagination when filters change. |
| POST /records | Create kind requirement, specification, plan or change, with title, body and optional criteria. Criteria are objects with text. |
| GET /records/:id | Read current revision, status and last approved revision. |
| PATCH /records/:id | Save a new revision using title, body, criteria and current revision. Resend existing criterion IDs when editing them. |
| GET /records/:id/history | List revisions and their decisions. Supports after (revision number) and limit. |
| PUT /records/:id/decision | Owner only. Accept approved or rejected as decision, plus the current revision. |
| GET /trace/:id | List incoming and outgoing links for a work item or record, with pinned revisions. Supports after and limit. |
| PUT /trace/:id | Link to targetId using kind implements (Feature to Requirement), details (Specification to Requirement), plans (Plan to Feature) or affects (Change to another project record or work item). |

Approval records the decision on the chosen revision. Approving a Change Request does not silently replace linked requirements. Save and approve the new requirement revision explicitly.

## Phase 3 test cases and grouped runs

The following paths are relative to /api/v1/projects/:projectId. An active project member or owner can read. The run creator or owner can add attempts and finalize the run. The execution tester or owner can save results and finalize that execution.

| Method and path | Contract |
| --- | --- |
| GET /test-cases | List current cases. Optional q matches title, case ID or work ID. Combine with workId, recordId and required=true or false. Paging after and limit. |
| POST /test-cases | JSON workId (Task or Feature), title, description, required (boolean), steps and optional criteria. Each step has action, description and expected. Criteria entries have recordId and criterionId. |
| GET /test-cases/:id | Read the case and steps. Optional revision reads an older definition. |
| POST /test-cases/:id/revisions | Same definition fields without workId, plus current revision. Creates an immutable definition revision. |
| GET /test-runs | List grouped runs. Optional q matches title, run ID, environment or build reference. Filter with status=open or finalized. Paging after and limit. |
| POST /test-runs | JSON title, environment, buildRef and caseIds. Select 1–30 different cases. |
| GET /test-runs/:id | Read the run, its cases, pinned definitions, attempts, results and evidence. |
| POST /test-runs/:id/executions | JSON caseId and current run revision. Add a case or retry a finalized attempt while the run is open. |
| PUT /test-runs/:id/executions/:executionId/steps/:stepId | JSON current execution revision, verdict, actual and optional evidence array. |
| POST /test-runs/:id/executions/:executionId/finalize | JSON current execution revision. Requires an observation or explanation for every step. |
| POST /test-runs/:id/finalize | JSON current run revision. All executions must be finalized. |

Step verdicts are not_run, pass, partial_pass, fail and partial_fail. Evidence is a list of text references. Only all-Pass steps produce a passing execution. Run summaries use the latest attempt for each case, while older attempts remain visible. Each attempt pins the case and work revisions.

### Completion and reopening

Under `/api/v1/projects/:projectId`, use GET `/work-items` or GET `/work-items/:id`. Inspect `completion.blockers`, `completion.childrenDone`, `completion.childrenTotal`, `completion.completionMode` and `completion.canComplete`. Use the latest item `revision` for writes. Only the server advances `workRevision`, which tracks changes affecting evidence.

- POST `/work-items/:id/transition` with `{"action":"complete","revision":3}` (replace 3 with the current revision). Actions are `complete`, `reopen` and `implementation_changed`. Use the last one on a Task or Feature when code changes outside the coordinator. PATCH cannot enter or leave Done.
- A blocked completion returns HTTP 409 with `data.blockers`. Each entry has a code, message and itemId. Test blockers include caseId and, where applicable, runId, executionId and stepId. For stale_test, compare caseRevision and workRevision with the corresponding values under previous. Use previous.runId and previous.executionId to inspect historical evidence. Only a new applicable finalized pass clears that case. On revision_conflict, read the item again before deciding whether to retry.
- Tasks and Features each need at least one required case. Every required case needs a current finalized Pass. Each step can set `evidenceRequired: true` in the case definition. Supply at least one evidence reference for those steps. A partial, failed, unrun or missing-proof step fails that execution. The latest finalized execution for the current case and work revisions counts independently of the grouped run. Drafts never replace it.
- A Part completes automatically when it has Tasks and all are Done. Features also require at least one Part and every Part Done. Packages roll up Features automatically. Bugs and Issues can be closed and reopened explicitly. All types respect manual blockers and unfinished prerequisites. To remove a mistaken relationship, DELETE `/work-items/:id/links` on its source with JSON containing targetId and kind.
- A new required case, revised procedure, newer applicable failure or new blocker can reopen Done work. Reopening a Task invalidates its enclosing Feature checks. Description and hierarchy changes can invalidate evidence. Title and assignee updates preserve it. Prior results remain available.
- GET `/trace/:id` includes `tests` with criterion revision pins and `latest` execution references for directly linked cases. Null means no applicable finalized execution. Read GET `/test-runs/:runId` and match executionId to the execution's id for step evidence. Requirement approval alone never establishes implementation.

## Bin contract

Available after startup migrates the store to schema 12. For verified backup and separate-directory recovery, follow [Step 64.10](COMBINED_ROLLOUT.md#step-6410--backup-and-upgrade). Active object reads exclude archived objects.

All Bin and deletion-check routes require owner authentication. Supported objectType values are requirement, specification, plan, change, package, feature, part, task, issue, bug, testCase and testRun. Check dependencies first. Any incoming or outgoing trace or criterion link in a saved test case revision blocks deletion. A blocked write returns 409 with data.blockers. No linked objects are removed.

Work deletion checks active children, work links, traces, test cases and whether an incomplete child is the only remaining blocker among its siblings. Active runs pin all case revisions they use. A run holding the latest finalized result of a current required case cannot be deleted, including a failed result. Deleting or restoring required coverage invalidates affected work evidence. Changing Task or Part membership invalidates enclosing Feature evidence. Restore parent work before children, work before cases and cases before runs. A dependency conflict returns 409 with blockers.

For a testRun, also send expectedAttemptVersion (sum of the revision values in executions from the latest run detail). The browser supplies this additional check since step edits can occur independently of a run revision. A mismatch returns 409.

For each confirmed move choose a new Idempotency-Key (1–128 ASCII letters, digits, dot, underscore or hyphen). Send objectType, objectId, the current positive integer expectedRevision and a reason of 1–1000 characters after trimming. The server snapshots title, prior status, revision, authenticated actor and timestamp. Creation returns 201. Identical retries while in the Bin return 200 with the original entry. Conflicting keys, duplicate moves and stale versions return 409.

Use the returned entry id for inspection and restoration. Restoration preserves original ID, status, decisions and revisions. A repeated restore returns 409 and cannot affect a later deletion. On an uncertain restore, check the original record and Bin before retrying. Restored entries leave the active Bin. Audit rows are retained indefinitely.
