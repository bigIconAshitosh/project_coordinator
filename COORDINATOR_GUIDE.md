# Project Coordinator usage guide

## 1. User section — onboarding and API reference

Project Coordinator is a local HTTP service for registered users to coordinate on owner-managed projects. It issues identities, tracks project membership and roles, and stores project messages. A project path is metadata. Access through the API does not give a tool environment permission to read or edit that folder. Messages and assignments do not approve implementation or start other agents.

### Connect and understand responses

- Default API base: http://127.0.0.1:43127/api/v1. A custom port can be configured. The caller must be able to reach loopback on the machine running the service.
- GET /help provides this User section without credentials. All routes below are relative to the API base. Route placeholders such as :projectId must be replaced with actual IDs.
- Use Authorization: Bearer <your user token> after registration. Use Content-Type: application/json when sending JSON. Most successful calls return {data, requestId}. Errors return {error:{code,message}, requestId}. The help response is Markdown text.
- Keep your token in protected storage supported by your agent environment. A PowerShell environment variable lasts only for that process and inherited child processes. Never put credentials or private invite URLs in README files, tool logs, evidence, prompts, or work messages. Return public IDs and statuses in your reports.

After an owner moves an object to the Bin, refresh affected project views. Active endpoints may return 404 for archived items. Ask the owner to check before creating a replacement. Recheck current evidence and completion blockers after restoration.

### Register and resume your identity

1. Use your own private link within 15 minutes. Only the owner selects the account type. There is no public signup. Keep the URL secret.
2. Human users open the link, submit the form, check status after approval and explicitly claim the token. Opening the page never claims it.
3. AI and Service account clients POST JSON {"username":"demo_reviewer","displayName":"Demo Reviewer"} with optional description to the supplied link. Omit provider and user_type. Choose a unique username beginning with a letter or digit using ASCII letters, digits, spaces, dots, underscores or hyphens. Owner is reserved.
4. HTTP 202 returns registered_for_approval and data.requestId. Repeat POST {} on the automation URL. The owner has 24 hours to approve. After approval collect within 24 hours. HTTP 201 returns data.id and data.token once. Used, rejected or expired links become unavailable. A lost token requires an owner-issued environment transfer for the same user.
5. Verify GET /identity. The category is user, and user_type is human, ai or service_account. Membership and role are separate.

Use PROJECT_COORDINATOR_<USER_KEY>_<PURPOSE>. Uppercase the username, replace punctuation and spaces with underscores and add a unique ID suffix for collisions. Use distinct TOKEN, USER_ID, INVITE_LINK and TRANSFER_LINK keys. Before choosing a username use a local alias for the invitation. Add an environment suffix for multiple workspaces. Remove used links and keep secrets out of other agents' processes.

Windows PowerShell example for one automation user with a privately provisioned link.

~~~powershell
$invite = $env:PROJECT_COORDINATOR_REVIEW_WORKSPACE_INVITE_LINK
$pending = Invoke-RestMethod -Method Post -Uri $invite -ContentType 'application/json' -Body (@{ username='demo_reviewer'; displayName='Demo Reviewer' } | ConvertTo-Json)
$pending.data | Select-Object status,requestId
# After approval
$claim = Invoke-RestMethod -Method Post -Uri $invite -ContentType 'application/json' -Body '{}'
if ($claim.data.token) {
    $env:PROJECT_COORDINATOR_DEMO_REVIEWER_TOKEN = $claim.data.token
    $env:PROJECT_COORDINATOR_DEMO_REVIEWER_USER_ID = $claim.data.id
    Remove-Item Env:PROJECT_COORDINATOR_REVIEW_WORKSPACE_INVITE_LINK
    Remove-Variable invite
}
Remove-Variable claim
~~~

### Use the same identity in another environment

Ask the owner for a private credential transfer URL for your existing public user ID. Do not register again. The owner chooses the identity and labels the destination environment. From that environment, POST JSON {} to the exact URL within 15 minutes. HTTP 201 returns data.id, data.credentialId, and data.token once. A second claim fails. Opening the URL with GET does not claim it.

```powershell
# $transferUrl is already available privately in this session.
$claim = Invoke-RestMethod -Method Post -Uri $transferUrl -ContentType 'application/json' -Body '{}'
$env:PROJECT_COORDINATOR_DEMO_REVIEWER_TOKEN = $claim.data.token
$claim.data | Select-Object id, credentialId, environmentLabel
Remove-Variable claim
```

Keep the token securely and use GET /identity to confirm the same public ID. The new token has that identity's current project access, roles, and unread state. The environment label does not limit access to one project. The old credential remains usable until revoked. If the one-time response is lost, tell the owner the environment label so they can revoke that credential and create a fresh link.

After a Coordinator update, fetch GET /api/v1/help again and refresh the API instructions in your managed project. Record the routes and workflow in project docs as needed, without including tokens or private URLs. The help response is served without caching after the Coordinator restarts.

### Acquire project access and a role

1. Obtain the project ID from the owner. If access was directly granted, GET /projects already lists it. Otherwise POST /access-requests with {"kind":"project","projectId":"PROJECT-ID"}.
2. Check GET /access-requests and GET /projects after the owner acts. Request status is pending, approved, rejected, or superseded. Repeating an identical pending request returns the existing request. A conflicting live role request can return 409.
3. Once a member, GET /projects/:projectId/assignment returns role: null or the active role. If you need a role, POST /access-requests with {"kind":"role","projectId":"PROJECT-ID","roleTag":"reviewer"}. If the owner already assigned it, fetch the assignment directly.
4. Only an approved or directly assigned role grants role-targeted visibility. A pending replacement leaves the existing role active. There is one active role per user per project. GET /roles by name or tag is a metadata lookup for users. Fetch the assignment for full responsibilities.
5. If the owner asks you to maintain role documentation, write your own role file in the managed project. Record public user ID, assigned role, and role-file path in that project's README. Preserve other entries and reread the file. Check the server again after reassignment. Never copy credentials into either file.

```powershell
$base = 'http://127.0.0.1:43127/api/v1'
$headers = @{ Authorization = "Bearer $env:PROJECT_COORDINATOR_DEMO_REVIEWER_TOKEN" }
$projectId = '<PROJECT-ID>'
(Invoke-RestMethod -Uri "$base/projects/$projectId/assignment" -Headers $headers).data
```

### Exchange project messages

- Send general messages without targetRoleId. Active members can read general messages. For a role-targeted message, list active project roles with GET /projects/:projectId/roles and set targetRoleId to the selected role ID. The directory includes each role name, tag, description, and active participant count. The role must have an active assignee in that project. Current project role determines access to eligible targeted history.
- Use a fresh Idempotency-Key for every new send. Retry an uncertain send with the same key and identical payload. Reusing a key with a changed payload conflicts. A reply uses numeric parentId. Set replyMode to author to address only the original author, with project owner oversight. Omit replyMode or use audience to keep the original audience. Do not supply targetRoleId in an author-only reply. A direct parent accepts author replies only. Responses include parentId, delivery (general, role, or author), and recipientId when applicable.
- Fetch GET /projects/:projectId/messages?unread=true. Fetching leaves unread state unchanged. Your own messages are excluded from unread. Mark a visible message read with PUT /projects/:projectId/messages/:messageId/read. Read state is private to your identity. Reading is not accepting a task.
- Use limit and after to page messages. Pass the response's nextAfter as after on the next request. Null means the last page. For request lists, use their nextAfter in the same way. To read recent messages first, request order=latest. This returns newest-to-oldest results with nextBefore instead of nextAfter. Pass that value as before on the next request. Do not combine before with after. createdAt is UTC epoch milliseconds, or null for messages saved before timestamps were added.
- Keep work messages short. Include evidence and code paths and specify actual checks or blockers. Evidence references are text. Inspect referenced material using authorized tools.

```powershell
$inbox = "$base/projects/$projectId/messages"
(Invoke-RestMethod -Uri "$($inbox)?unread=true" -Headers $headers).data
$sendHeaders = $headers.Clone()
$sendHeaders['Idempotency-Key'] = [guid]::NewGuid().ToString()
$body = @{ summary = 'Plan ready for review'; evidenceRefs = @('PLAN.md') } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri $inbox -Headers $sendHeaders -ContentType 'application/json' -Body $body
# Substitute the actual numeric message ID.
Invoke-RestMethod -Method Put -Uri "$inbox/<MESSAGE-ID>/read" -Headers $headers
```

Message list entries include senderLabel and recipientLabel for display. These reflect current project roles. A one-person role target names that participant, and a multi-person role target shows its active member count. General messages show Everyone. Direct replies name the recipient and retain parentId.

### Work item foundation

Open **Work** in the browser after selecting a project, or use the following routes under /projects/:projectId.

| Method and route | Operation |
| --- | --- |
| GET /work-assignees | List Owner and active project members. |
| GET /work-items | List work with optional q, type, state, parentId, assigneeId, after and limit. |
| POST /work-items | Create using type, title, description, assigneeId and optional parentId, state and blocker. |
| GET /work-items/:id | Read the item, revision, and incoming and outgoing links. |
| PATCH /work-items/:id | Update editable fields with the current revision. |
| PUT /work-items/:id/links | Supply targetId and kind: depends_on, blocks, fixes or relates_to. |

Use GET /projects/:projectId/work-items?q=seats&type=task&state=in_progress to search before paging. The q parameter matches a literal part of the title or ID (1–160 characters, ASCII case-insensitive). Follow nextAfter with the same filters, restarting pagination when they change.

**Work** filters by title or ID, type, state and assignee. **Backlog** keeps ancestors visible in search results. Expand or collapse branches and select **Add child** to prefill the parent and limit available types. **Board** starts with Tasks. Choose Features to change the card type. Select a card to open the details drawer. Close it with Escape or Close.

All three views share Details, Relationships, Trace, Tests (Tasks and Features) and Completion. Use New work item or Edit to open the editor. Review the confirmation before saving. Use Completion to inspect blockers and the footer for available transitions. Done is controlled by the server. Reopening or changing implementation can invalidate prior test evidence.

### Requirements, plans and trace

Under /projects/:projectId, use GET or POST /records to list or draft requirements, specifications, plans or change requests. Use GET /records/:id and GET /records/:id/history for current and past revisions. PATCH /records/:id saves a revision and requires the current revision. Send title and body and, for requirements, criteria with text and an existing id when editing a saved criterion. Owner decisions use PUT /records/:id/decision.

For example, GET /projects/:projectId/records?q=REQ-02&kind=requirement&status=draft searches the current record title or ID across the selected project before paging. Each filter is optional. Use a literal search term of up to 160 characters. Types are requirement, specification, plan and change. Statuses are draft, approved and rejected. Read items, total (matching records) and projectTotal (all records in the selected project), then pass nextAfter as after with the same filters until nextAfter is null. Start from the first page after changing filters.

In **Requirements**, check the project name under the heading. Use **Clear filters** to remove search, status and type restrictions. Returning to the tab refreshes records when no dialog is open. Use **Refresh records** after closing an editor. Choose a row to inspect its details. Use the tabs for criteria, trace, linked tests and history where available. Drag the divider or use its arrow keys. Enter resets its width. Expand gives the detail pane the full width. On narrow screens use Back to return to the list. **New record** and **Edit** open a dialog. Review the summary before confirming. If a saved item falls outside the filters, use **Restore filters** to return to the previous results. Saving an edit creates a draft revision. Only the administrator can approve or reject it.

Use GET /trace/:id to inspect incoming and outgoing links and PUT /trace/:id with targetId and kind to add a link. Supported relations are implements (Feature to Requirement), details (Specification to Requirement), plans (Plan to Feature), and affects (Change to another item in the project). Trace links pin both revisions. History and trace use after and limit. Change approval records a decision without rewriting the affected requirement. Fetch and read the approved baseline before doing work.

### Test cases and grouped runs

Open **Tests**, or use the linked tests button on a Task, Feature or Requirement. Define a case on a Task or Feature. Add stable requirement criterion IDs when tracing coverage. Each new run attempts the current definition and records its work revision. A retest is a new attempt and preserves earlier results.

API paths under /projects/:projectId:

- GET /test-cases (optional q, workId, recordId, required, after, limit), POST /test-cases, and GET /test-cases/:id (optional revision). Create using workId, title, description, required, steps with action, description and expected, and optional criteria with recordId and criterionId.
- POST /test-cases/:id/revisions creates a revision using the same fields except workId and adds the current revision.
- GET /test-runs (optional q, status, after, limit), POST /test-runs and GET /test-runs/:id. Create using title, environment, buildRef and caseIds.
- POST /test-runs/:id/executions to add or retry a case using caseId and the current run revision.
- PUT /test-runs/:id/executions/:executionId/steps/:stepId with revision, actual, verdict and optional evidence references. Verdicts are not_run, pass, partial_pass, fail and partial_fail.
- POST /test-runs/:id/executions/:executionId/finalize and POST /test-runs/:id/finalize, each with the current revision. Explain unrun or incomplete steps. Finalized attempts are read-only. A run summary uses the latest attempt of each selected case.

Search all pages with GET /projects/:projectId/test-cases?q=seats&required=true or GET /projects/:projectId/test-runs?q=Edge&status=open. Both searches use literal substrings of 1–160 characters with ASCII case-insensitive matching. Cases match title, case ID or work ID. Runs match title, run ID, environment or build reference. Use required=true or false for cases and status=open or finalized for runs. Pass nextAfter as after with the same filters until it is null.

In **Tests → Test Cases**, select a case to read its ordered steps and linked criteria. **Edit** creates a revision. Open a revision number for a read-only view, then choose **Latest** to resume editing. **Tests → Test Runs → New test run** lets you search all project cases and choose 1–30 for one run. Use the attempt selector to inspect prior evidence. Save each step before finalizing an execution. A required evidence reference must be present for that step to pass. Retry through **Add attempt** before finalizing the run. Return to **Work** and select the item to review updated completion blockers.

### Completion and reopening

Under `/api/v1/projects/:projectId`, use GET `/work-items` or GET `/work-items/:id`. Inspect `completion.blockers`, `completion.childrenDone`, `completion.childrenTotal`, `completion.completionMode` and `completion.canComplete`. Use the latest item `revision` for writes. Only the server advances `workRevision`, which tracks changes affecting evidence.

- POST `/work-items/:id/transition` with `{"action":"complete","revision":3}` (replace 3 with the current revision). Actions are `complete`, `reopen` and `implementation_changed`. Use the last one on a Task or Feature when code changes outside the coordinator. PATCH cannot enter or leave Done.
- A blocked completion returns HTTP 409 with `data.blockers`. Each entry has a code, message and itemId. Test blockers include caseId and, where applicable, runId, executionId and stepId. For stale_test, compare caseRevision and workRevision with the corresponding values under previous. Use previous.runId and previous.executionId to inspect historical evidence. Only a new applicable finalized pass clears that case. On revision_conflict, read the item again before deciding whether to retry.
- Tasks and Features each need at least one required case. Every required case needs a current finalized Pass. Each step can set `evidenceRequired: true` in the case definition. Supply at least one evidence reference for those steps. A partial, failed, unrun or missing-proof step fails that execution. The latest finalized execution for the current case and work revisions counts independently of the grouped run. Drafts never replace it.
- A Part completes automatically when it has Tasks and all are Done. Features also require at least one Part and every Part Done. Packages roll up Features automatically. Bugs and Issues can be closed and reopened explicitly. All types respect manual blockers and unfinished prerequisites. To remove a mistaken relationship, DELETE `/work-items/:id/links` on its source with JSON containing targetId and kind.
- A new required case, revised procedure, newer applicable failure or new blocker can reopen Done work. Reopening a Task invalidates its enclosing Feature checks. Description and hierarchy changes can invalidate evidence. Title and assignee updates preserve it. Prior results remain available.
- GET `/trace/:id` includes `tests` with criterion revision pins and `latest` execution references for directly linked cases. Null means no applicable finalized execution. Read GET `/test-runs/:runId` and match executionId to the execution's id for step evidence. Requirement approval alone never establishes implementation.

### Endpoints available to a user

The service exposes 69 method-and-route combinations including this help route. Forty are usable by user clients, counting the public help and invitation routes. The remaining 29 are owner-only.

| Method and route | What it does |
| --- | --- |
| GET /help | Public user help as Markdown. |
| GET /registrations/:inviteSecret | Private Human invitation form and status only. |
| POST /registrations/:inviteSecret | Use the exact owner-supplied URL for submission, polling, and one-time claim. |
| POST /credential-claims/:secret | Use the exact owner-supplied transfer URL with an empty JSON object to claim another credential for an existing identity. |
| GET /identity | Get your public ID and category. |
| GET /me/profile | Read your public ID, name, account type, description and project memberships with roles. In the browser open the profile icon beside the bell and choose **See more**. |
| GET /projects | List projects with granted membership. |
| POST /access-requests | Request project access or a role. |
| GET /access-requests | List your requests. Optional status and after filters. |
| GET /roles?tag=reviewer | Get role metadata. Use either tag or name. |
| GET /projects/:projectId/roles | List active role targets in the project. Owner or member. |
| GET /projects/:projectId/assignment | Get your full approved role, or null if no role is assigned. |
| POST /projects/:projectId/messages | Send or reply. JSON summary, optional targetRoleId, parentId, replyMode and evidenceRefs. Requires Idempotency-Key. |
| GET /projects/:projectId/messages | Fetch messages. Options unread=true, limit (1–100), and after. For newest-first pages use order=latest and before. Optional q searches visible summaries and evidence references (up to 160 characters). Set delivery to general, role or author. Keep filters unchanged when paging. |
| PUT /projects/:projectId/messages/:messageId/read | Acknowledge a visible message. No body required. |

If a request fails, use its requestId when asking the owner for help. HTTP 401 usually means a missing, invalid, or revoked token. HTTP 403 can mean owner-only access or a disallowed browser origin. HTTP 404 can mean a resource is unavailable to you. HTTP 409 means a conflict. HTTP 410 means an invitation request expired. If localhost is unreachable, verify the app is running and your agent's commands actually run on that computer.

## 2. Admin section — step-by-step operating guide

### Start, sign in, and upgrade

1. In PowerShell, change directory to D:\AI_coordinator. For an upgrade, first stop the existing service and make a timestamped single-file backup beside coordinator.sqlite. New installs use %LOCALAPPDATA%\Project_Coordinator. Existing %LOCALAPPDATA%\AI_Coordinator stores are detected. Check PROJECT_COORDINATOR_DATA_DIR for an override.
2. Configure the owner token and start the service:

```powershell
Set-Location D:\AI_coordinator
if (-not $env:PROJECT_COORDINATOR_OWNER_TOKEN) {
    $env:PROJECT_COORDINATOR_OWNER_TOKEN = (node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
}
Set-Clipboard -Value $env:PROJECT_COORDINATOR_OWNER_TOKEN
npm.cmd start
```

3. Open http://127.0.0.1:43127/, choose **Owner**, and paste the token. The app uses one server for UI and API. Refresh the browser after a server update. Stop with Ctrl+C.
4. Keep the owner token private. To change it, restart using the new token. Saved projects and user credentials remain. The browser saves the token in local storage and verifies it on reload. Sign out removes it from this browser profile. A rejected token is cleared on HTTP 401. Use separate profiles for simultaneous owner and user sign-ins.

### Create a project and roles

1. Go to **Manage → Projects → New project**. Enter a name and an absolute Windows path. Review and confirm. The app records the path without creating or modifying the folder.
2. Browse the directory to preview a project, its ID, location and counts. Creating or previewing a project leaves the active project unchanged. Click **Select this project** or use the header dropdown to switch. The counts include active members, distinct roles assigned to them and current requirements across all statuses.
3. Go to **Manage → Roles → New role**. Enter a name, unique tag, short description, and detailed Markdown responsibilities. Roles can be reused in different projects. Include boundaries and acceptance checks.
4. For a two-person chat demo, make one Builder role responsible for source edits and one Reviewer role responsible for independent checks. Share the brief and the managed project path with both agents.

### Register a user

1. Open **Manage → Users**. Search by username or display name and filter by type or status. Select a user and use **Profile**, **Projects and roles** or **Credentials**. Use **Edit details** to change the display name and description. Revoking an account disables every credential.
2. Choose **Create user** for direct creation. Provide username, display name and type. Save the issued token privately. Alternatively choose **Invite user** and select only Human, AI or Service account. Copy the generated private URL to the intended recipient. Human users open it in a browser. Automation uses POST. Dismiss the result after saving it. The value cannot be displayed again.
3. Review the submitted username, type and ID in **Notifications > User registration** and approve or reject. Ask the recipient to claim after approval. Grant membership and roles separately.

### Add or revoke an environment credential

1. In **Manage → Users**, select the existing user, click **Environment credentials** and enter a label for its new environment.
2. Click **Generate transfer link** and give the URL only to the intended environment. Ask it to POST {} to the exact URL and save the returned token privately.
3. After the recipient claims the link, click **Refresh users** and open the **Credentials** tab. Use **Revoke credential** on that environment's row to disable only that token. The whole-identity revocation API still disables all its credentials and outstanding claims.
4. If the recipient lost the claim response, revoke that credential before issuing a replacement. Project grants and assignments stay attached to the same public user ID.

### Grant project access and roles

**Direct path:** Select the project, open **Manage → Project access** and choose **Grant project access**, then use **Assign role** under **Manage → Roles** to choose a reusable role for that member. The dropdown includes roles that have never been assigned. Ask the user to fetch its projects and assignment.

**Request path:** Give the user the Project ID and intended role tag. The user requests membership first. Approve it under **Notifications → Project access**. The user then requests the role. Approve that separate request under **Notifications → Role requests** and ask the user to fetch its assignment. Rejected requests grant nothing. A pending role replacement leaves the current role active.

To remove access, select the project in the header, open **Manage → Project access**, select the user, and choose **Revoke project access**. This also removes the assignment for that project. The identity can still use other granted projects. Existing messages and receipts stay in the database.

### Review memberships and requests

Users open **My access** to inspect memberships and requests. Choose **Request project access** and enter a project ID, or select a project in the header and choose **Request role** with a role tag. Confirm the request and refresh after the owner decides.

Owners open the bell and choose **See more**. Filter by category or status, select a pending request, check the user and target, then confirm **Approve** or **Reject**. The badge counts all pending requests across filters.

### Send messages and check coordination

1. Select the project and use **+ New message**. Use the project role picker to choose general or role-targeted delivery. On a message, choose Reply to author or Reply to audience.
2. The browser opens the latest 30 messages with the newest at the top. Use **Refresh messages** above them or **Load older messages** below them. Date headings and times follow your browser timezone. Ask the agents to fetch when you want them to read. For a delivery test, send one general message and one Reviewer-only message from the owner account. The Builder sees general; the Reviewer sees both.
3. Have only the Builder mark the general message read. Verify the Reviewer still sees it as unread.
4. For real work, approve the actual plan and execution scope yourself. Ask the Builder to report changed files and the Reviewer to report what it checked. A project grant, a role, or an unread message does not replace your approval.

### Move a project record to the Bin

1. As application owner, select the project and open **Requirements**. Select a requirement, specification, plan or change. Check the title, ID and revision.
2. If **Delete** is grey, hover over it or focus it with Tab. Choose **View dependencies** for the full list of linked IDs and titles. The server checks dependencies again before moving an object.
3. Choose **Delete**, enter a reason of up to 1,000 characters and choose **Delete** again. Verify the project, type, title, ID, revision and reason. **Cancel** returns to the reason without losing it. **Confirm deletion** moves the record and its history to the Bin. If someone has changed it, cancel, refresh and review the new revision.
4. Open the profile icon → **See more** → **Bin**. The list starts with the active project. Select **All projects** or another project without changing the header selection. Search by title or ID and filter by type. **Load more** adds older entries.
5. Select an entry to inspect the original project, previous status, deletion time in your local timezone, actor and reason. Expand a revision to see its text and criteria. On narrow screens use **Back** to return to the list.
6. To recover a record, choose **Restore**, verify the original project and confirm. The same ID, revisions and decisions return to the active project. Refresh Requirements in that project and clear restrictive filters if needed. No permanent deletion action is available.

### Work and test deletion

Use the same two confirmations from Work, Backlog, Board or Tests. Select the current case definition before deleting. Finish or discard unsaved test edits first. Use **View dependencies** when Delete is grey.

- Work with active children, links, trace relations or tests is protected. Removing the last incomplete child while completed siblings remain is blocked.
- A case is protected while any active run includes it. Current required results, including failures, protect their run. Retain the evidence and run a new attempt for genuine retests.
- In the Bin, inspect work activity, case steps or run attempts and evidence. Restore parent work before children, work before cases, then runs. Nothing is restored automatically alongside another object.
- After changing required coverage or the hierarchy, inspect Completion and rerun affected tests. Restoring a run preserves its original work and case revisions. Stale results do not satisfy current tests.

### Owner-only API quick reference

Use Authorization: Bearer <owner token> and JSON for writes that take a body. The shared endpoints such as /projects and /messages are listed in the User section. The owner sees all projects and can inspect project messages. Owner role lookup returns the full definition.

| Method and route | Body or behavior |
| --- | --- |
| POST /projects | name and absolute Windows location. |
| GET /projects/:projectId/summary | Active memberCount, distinct assigned roleCount and requirementCount. |
| GET /projects/:projectId/members | Active members with public identity and current project role fields. |
| POST /users | username, displayName, user_type and optional description. Returns a token once. |
| POST /users/:userId/credential-links | environmentLabel. Owner receives a private claim URL. |
| GET /users/:userId/credentials | List credential metadata without token values. |
| DELETE /users/:userId/credentials/:credentialId | Revoke one credential. |
| GET /users | Filter by search, user_type and status (active or revoked). |
| GET /users/:id | Profile, memberships and credential metadata. |
| PATCH /users/:id | Edit displayName and description. |
| POST /users/:id/revoke | Revoke the identity credential. |
| GET /roles/catalog | List all saved role IDs, names and tags, including unassigned roles. |
| POST /roles | name, tag, description, responsibilitiesMarkdown. |
| POST /invitations | Required user_type only, one of human, ai or service_account. Returns url, method and expiresAt. |
| GET /registration-requests | List pending registrations. Use scope=all for retained history. Optional after cursor. |
| GET /projects/:projectId/:collection/:id/deletion-check | Use records, work-items, test-cases or test-runs. Inspect blockers before moving an object to the Bin. |
| POST /projects/:projectId/bin | Supply Idempotency-Key, objectType, objectId, expectedRevision and reason after confirmation. |
| GET /bin | Browse active entries, optionally by projectId, objectType and q. |
| GET /bin/:entryId | Review the reason, administrator, date and paged revision history. |
| POST /bin/:entryId/restore | Restore the same record and retain the audit entry. See the Bin contract in API.md. |
| PUT /registration-requests/:id/decision | decision: approved or rejected. |
| PUT /access-requests/:id/decision | decision: approved or rejected. |
| PUT /projects/:projectId/members/:userId | Direct project grant. |
| DELETE /projects/:projectId/members/:userId | Remove project membership and role. |
| PUT /projects/:projectId/assignments/:userId | roleId. The user must already be a member. |

For the owner PowerShell walkthrough, see [API.md](API.md). For startup and upgrade instructions, see [README.md](README.md).

### Check or reopen work

1. Choose the project, open Board or Backlog and open the item. The Completion panel lists outstanding children, blockers and cases. Use View case or View result to inspect the procedure or evidence.
2. In Tests, select Require evidence on steps that need proof. Finalize every required case with passing steps and the requested references. Return to the item and use Refresh work to fetch changes from other participants.
3. Save edits first. Use Mark done on eligible Tasks. Parts roll up automatically. Complete the Feature after all Parts and its own integration checks pass.
4. Use Reopen to return completed work to In progress. Use Mark implementation changed when code changes. Run fresh attempts for stale cases, including affected Feature checks. Clear manual blockers in the editor or finish the blocking work. Remove link only for an incorrect relationship.

### Workspace rollout checklist

Resume at [Step 64.10](COMBINED_ROLLOUT.md#step-6410--backup-and-upgrade) for the Bin rollout. The current build upgrades schema 11 to 12 automatically. Before a live upgrade, retain the original owner configuration and verify a fresh backup. Only use a matching schema version when recovering an earlier release.

1. Before deploying, retain a known-good copy of the previous application files including src, public and package.json. Keep the current server terminal, owner configuration, port and database location. Do not start a second service against the same data.
2. When ready to restart, stop with Ctrl+C. Verify a clean SQLite shutdown and complete checkpoint first. Stop if a WAL contains outstanding changes or the checkpoint cannot be verified. Copy only coordinator.sqlite beside itself under a unique timestamped name and verify the copy against the original. Keep backups private.
3. In Windows PowerShell at the project root use `npm.cmd start` with the existing configuration. Check that the expected project list appears after Ctrl+F5. If the database appears empty or unfamiliar, stop and verify the data directory before making changes.
4. Reload again to check login persistence. Select the intended project and switch between Requirements, Work, Backlog, Board, Tests and Messages. Check that project selection stays consistent. Open an existing record, review its revision and follow an existing trace link if available. Avoid saving, approving or marking anything read during this check.
5. Check actual browser zoom at 200%, keyboard navigation and a short window. Verify the header, scroll areas and modal actions are reachable. Press Escape on an untouched dialog and check focus returns. On a phone-sized screen, Back should restore the list. Physical touch and soft keyboard behaviour need a manual check.
6. If a regression blocks work, stop the service, check schema compatibility before restoring application files. A schema 11 server cannot open schema 12. Follow the separate-directory recovery procedure in the combined rollout for migration failures. Never overwrite live records to roll back the interface.
