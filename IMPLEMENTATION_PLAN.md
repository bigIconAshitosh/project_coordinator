# Project Coordinator implementation plan

## Approved redesign - 2026-12-19

Requirements and design approved. Implementation VERIFIED for the isolated scenarios below. Live rollout OPEN. This section controls the redesign. Earlier release notes below are historical. Keep the local HTTP service, SQLite, owner account, persistent sign-in, approvals, messaging and Kanban. ChatGPT develops the application. No new authentication methods, permissions system, external services or physical folder moves.

### Delivery order

| Batch | Phases | Deliverable | Status |
| --- | --- | --- | --- |
| A | 1 and 2 | Migrated user model, HTTP contracts and all dependent queries | VERIFIED |
| B | 3 and 4 | Owner controls, user directory and invitation onboarding across UI and API | VERIFIED |
| C | 5 and 6 | Startup compatibility, branding, help and usage documentation | VERIFIED |
| D | 7 | Integrated acceptance, upgrade rehearsal and release evidence | VERIFIED |

Execute dependent changes together. Run focused checks with each batch and repeat full verification after integration. Do not deploy partial batches. A and B must ship together because the existing frontend calls /ais. Use temporary databases and isolated ports throughout. Record files, checks, failures and fixes here. Use IMPLEMENTED BUT UNVERIFIED until checks pass, BLOCKED for unresolved dependencies and VERIFIED only for exercised flows.

## Batch A - Identity and application contracts

### Phase 1 - Schema v11 and migration

1. Inventory foreign keys, indexes and callers in src/schema.sql, migrations 002-010 and src/db.js. Preserve historical migration inputs. Add src/migrations/011-users.sql and register it inside the existing startup transaction. Support both fresh installs and upgrades.
2. Rename ais to users, ai_credentials to user_credentials and aiId to userId in credentials, transfer links, memberships, assignments, receipts and request records. Keep user IDs, credential verifiers, revocation state, message participants, work assignments and test actors intact. Remove provider from public and active registration models.
3. Store unique username, displayName, user_type, optional description, creation timestamp and status. Map legacy accounts to ai, preserve names for display and generate deterministic unique usernames for collisions. Leave unknown historical creation times unset. Keep the owner outside the directory.
4. Separate invitation digests and deadlines from durable approval history. The current registration request references an invitation verifier, so rebuild that dependency before deleting secrets. Keep non-secret decisions and claimed account IDs. Expire untyped outstanding invitations and inform owners to reissue them. Preserve existing environment credentials.
5. Add fixtures for empty and populated v10 stores, duplicate display names, revoked accounts, pending invitations and linked project data. Check IDs, counts, credentials, integrity, foreign keys, repeat startup and rollback on injected failure.

Exit when fresh and upgraded stores open as v11, existing authorized accounts still authenticate, revoked accounts stay denied and preserved project relationships resolve.

### Phase 2 - HTTP identity, access and participation

1. Update src/auth.js, src/server.js, src/credentials.js and src/registration.js. Use one validator and transactional creation path for direct creation and approved invitation claims. Require explicit human, ai or service_account. Reject blank or unsupported types, provider and duplicate usernames. Treat username uniqueness case-insensitively and return a useful conflict without consuming an invitation.
2. Replace GET and POST /ais with /users under /api/v1. Move credential-links, credentials, credential revocation and account revocation to /users/:id. Return category user or owner from GET /identity. Use username for the account handle, displayName for presentation and userId/userName in place of aiId/aiName. Preserve existing generic actorId, author, recipientId and assigneeId.
3. Add owner-only directory detail and profile editing for display name and description. Provide search, type/status filters and membership/role summaries. Keep username, identity ID and assigned type stable. Never return verifiers, active secrets or stored tokens. Scope directory responses to the owner.
4. Update src/access.js, src/projects.js, src/roles.js, src/messages.js and src/work-items.js. Keep POST /access-requests, project and role kinds, separate owner decisions, direct assignment, revocation and notifications unchanged. Preserve one active role per user per project, role reuse and multiple users per role. Registration alone grants no project access.
5. Check sender labels, direct replies, role targeting, read receipts, work assignees, history and tester authorization. Exercise per-credential revocation separately from account revocation. Verify user type never increases privileges.

Exit when owner operations reject ordinary users, all three types can use identical membership workflows, and legacy AI-specific fields and /ais calls have no remaining active consumers in the integrated release.

## Batch B - User-facing workflows

### Phase 3 - Owner directory and existing screens

1. Update public/index.html, public/app.js and public/app.css. Rename sign-in modes to Owner and User. Replace Manage > AI identities with Manage > Users. Update notifications, dropdowns, validation, empty states and messages. Keep selected project across navigation.
2. List username, display name, type, status and project count. Support search and type/status filtering. Open a user for profile details, project memberships, assigned roles and credential labels/status. Link to existing project access and role controls with correct project and user selected. Keep pending invites separate from accounts.
3. Direct creation requires owner-supplied username, display name and explicit type. Description is optional. Show the token once with copy and dismiss controls. Support owner edits, transfer links, individual credential revocation and account revocation. Clear sensitive output when dismissed or switching users.
4. Invite user has exactly one input, user_type, initially unselected. Disable generation until selected. Never request or reserve a username at issuance. Display the private link once with method, expiry and copy control. Review requests by public ID, submitted username, display name and fixed type.

Exit when browser actions use the same protected API as automation, no ordinary user can open the directory, and existing access and role request forms still work.

### Phase 4 - Private invitation lifecycle

1. Owner POST /invitations accepts only user_type. Generate an independent random secret per invitation, store only its digest and return the unique URL once. Initial submission window is 15 minutes.
2. Human GET /registrations/:secret serves the form only for a valid Human invitation. Use no-store, no-referrer, local assets and redacted diagnostics. No generic signup page. GET never submits, approves, claims or reveals a token. AI and Service account links accept automation POST only.
3. The recipient supplies username, displayName and optional description on first POST. Reject type overrides. Validate uniqueness before accepting. Return 202 and one request ID. Concurrent or repeated pending submissions cannot create duplicate requests or replace the submitted identity. Allow 24 hours for owner review.
4. Owner approves or rejects via the existing registration decision endpoint. Human status checks must be read-only and distinct from the explicit Claim token action. Keep automation POST {} polling and one-time claim after approval. Allow 24 hours to claim. Do not issue credentials during automatic page loads.
5. In one transaction, verify approval, deadline and uniqueness, create the account and credential, record the decision outcome and erase the invitation digest. Return 201 with the token once. A competing claim cannot issue another credential. If delivery is lost, use an owner-issued credential transfer for the same account.
6. Reject expired links immediately. Remove rejected and claimed digests immediately, purge expired digests at startup and on a scheduled interval, and stop the timer on shutdown. Keep non-secret history. Ensure registration links never appear in logs or documentation examples.

Exit when valid Human GET, automated POST, type enforcement, username conflict, duplicate requests, rejection, all expiry windows, simultaneous claims and post-claim reuse have been exercised.

## Batch C - Configuration and documentation

### Phase 5 - Branding, storage and launch compatibility

1. Rename the application title, navigation, package.json name, launch.ps1 settings and test harness references. Keep Node.js 24+, port 43127, /api/v1 and coordinator.sqlite. Keep D:\AI_coordinator in place.
2. Prefer PROJECT_COORDINATOR_OWNER_TOKEN, PROJECT_COORDINATOR_PORT, PROJECT_COORDINATOR_DATA_DIR and PROJECT_COORDINATOR_EDGE, with temporary legacy server-setting fallbacks. Use the actual existing store before creating a fresh default. If both default paths contain databases and no explicit path is supplied, stop with an actionable selection message. Never move data silently.
3. Migrate ai-coordinator.login to project-coordinator.login on the same origin. Validate with /identity before restoring. Clear both keys on logout or 401, preserve saved login on temporary connectivity failure and retain cross-tab logout.
4. Use PROJECT_COORDINATOR_<USER_KEY>_<PURPOSE> with TOKEN, USER_ID, INVITE_LINK and TRANSFER_LINK. Normalize spaces and punctuation to underscores, uppercase names and prevent collisions using a stable ID suffix. Before registration use a distinct local invitation alias. Add an environment identifier for multiple credentials in one shell. Clear link variables after use. Never fall back to a shared user credential.

Exit when both old and new server configurations resolve the intended store, sign-in survives refresh and two same-machine identities operate independently.

### Phase 6 - Documentation and help

1. Update README.md, API.md, COORDINATOR_GUIDE.md, REQUIREMENTS.md, PROPOSED_DESIGN.md, NEW_CHAT_PROMPT.md and Kanban references. Keep historical migration names and legitimate AI classification examples. Preserve ChatGPT-only development instructions.
2. Rename the guide's AI section to User section and update the server help extractor and tests together. Check GET /help includes only public/user guidance. Recount operations from implemented routes.
3. Document the /ais to /users breaking change, identity fields, type-only invitations, Human and automated onboarding, user-specific environment examples, approvals, directory, lost-credential recovery and invalidated legacy invites. Use placeholders only.

Exit when examples match the running temporary API and owner-only guidance stays outside public help.

## Batch D - Final verification and release readiness

### Phase 7 - Isolated acceptance and recovery

| Check | Required evidence |
| --- | --- |
| Migration | Fresh install, v10 upgrade, rollback, restored backup, repeat startup and intact project history |
| Onboarding | Direct creation, Human invitation browser flow, AI and Service account POST flows, negative and concurrency checks |
| Permissions | Owner-only controls, outsider denial, no automatic grants, membership approval before role, revocation |
| Credentials | Two identities on one machine, independent environment credentials, login refresh, logout and revoked token handling |
| Regression | Notifications, project switching, messages and replies, unread state, Board, Backlog, Requirements, Trace, grouped runs, completion and reopening |
| Documentation | Refetched help, user examples, current route count and no private values |

Extend test/demo.mjs, test/browser.mjs, test/migration.test.js and related fixtures. Run npm.cmd test and node test/browser.mjs in Windows PowerShell on temporary stores and ports. Capture results and cleanup. Rerun failing flows after fixes. Mark the release ready only after API, browser and migration checks pass.

### Separate live rollout

Keep deployment outside these implementation batches. Stop the service, confirm the active path and create a verified timestamped single-file SQLite backup beside coordinator.sqlite. Use a consistent SQLite snapshot if companion files exist. Keep the previous app version available. Restart against the confirmed database, reload the browser, refetch help and check existing users, memberships, roles, messages and Kanban data. On failure stop, preserve the failed store, restore a verified backup copy with the matching application version and recheck data before resuming writes. Defer physical folder renaming until after verification.


### Redesign verification - 2026-12-19

Batches A-D VERIFIED for the exercises below using temporary data. The /users replacement, directory UI and user help shipped together in the workspace. The live service was not restarted, the live store was not opened or migrated, and the workspace folder has not moved.

- Windows PowerShell npm.cmd test passed 5/5. The HTTP demo covered all three account types, competing claims, type overrides, case-insensitive username conflicts, owner-only directory and edits, transfer and revocation, unchanged memberships and role approvals, messages, delivery and trace. Restart using legacy configuration preserved access. The help response included current user instructions.
- Temporary SQLite checks covered v1, v9 rollback and backup restoration, populated v10 to v11 including duplicate display names and a revoked user, integrity and foreign key checks, and all three invitation deadlines with cleanup. Historical users receive a unique legacy_ handle derived from the stored ID. Outstanding untyped registration URLs must be reissued.
- Windows PowerShell node test/browser.mjs passed in isolated Edge. Checked directory edits, type-only AI invitations, approval, user sign-in, Human form submission, explicit claim and new account login with no project, role requests, messaging, notifications, Kanban, old login key migration, refresh and logout. Human approval in this test used the owner HTTP API.
- The browser check initially selected the first of two stale cases ordered by random ID. It now chooses the intended case by title. No external AI providers were contacted. Real client credential provisioning and production data path selection remain rollout checks.
- Account-specific environment variable names are client conventions in the help examples. The server cannot set variables in another process. The original loopback-only scope remains in effect.

## Original MVP execution history

## Scope and status

ChatGPT builds this standalone Windows app. Multiple AIs, initially ChatGPT and Gemini, use its local HTTP API. The first release covers projects, AI identities, reusable roles, one role per AI per project, and general or role-targeted messages with independent read tracking. Keep the coordinator documentation in the root.

| Item | Status |
| --- | --- |
| Root documents and Git inspected | VERIFIED by static inspection. No Git repository. |
| Plan approval | VERIFIED. Owner approved implementation and all three check levels. |
| Source work | VERIFIED for the exercised HTTP flows through automated and live loopback checks. |
| Runtime, automated and live checks | VERIFIED. Node v24.19.0 with SQLite, npm.cmd test and npm.cmd run demo passed. |

Use Node.js with built-in HTTP, cryptography, SQLite and the test runner. Confirm the installed runtime supports the required SQLite API before starting source work. Use 127.0.0.1:43127 by default and keep data under %LOCALAPPDATA%\AI_Coordinator. Allow a separate data directory and port for checks. Keep the first release HTTP only. Defer CLI, UI, invitations, role version history, uploads, automated polling, task claims and background agents.

## Files and implementation order

| Batch | Files | Work and completion criteria |
| --- | --- | --- |
| 1. Service foundation | package.json, src/server.js, src/db.js, src/schema.sql, src/http.js | Define npm start and npm test. Validate configuration before listening. Open SQLite with foreign keys and a busy timeout. Apply the initial schema transactionally. Route versioned JSON requests and bound input and timeouts. Fail clearly on bad configuration, incompatible schema or port collision. Close HTTP and storage on shutdown. |
| 2. Identities, projects and roles | src/auth.js, src/projects.js, src/roles.js | Authenticate the configured owner and AI tokens. Register or revoke AI identities. Store project IDs and local path metadata. Register roles, resolve name or tag, and assign roles to project participants. Validate all references and enforce one assignment with a unique project/AI key. |
| 3. Messaging and integration | src/messages.js, test/api.test.js, API.md, README.md | Send and read messages, track unread state, and acknowledge messages. Add focused integration checks using real HTTP and temporary SQLite. Document startup, safe credential use and the demo, including AI-maintained managed-project files. |

Complete the source batches as one integrated delivery after approval, unless a prerequisite fails. Re-read each batch against the requirements. Record static evidence and mark source IMPLEMENTED BUT UNVERIFIED until authorized checks pass.

## HTTP operations and data

All routes start with /api/v1. The design document contains the route and authorization table. Store projects, AI identities with hashed token verifiers, roles, assignments, messages and receipts. Assigning a role also enrolls an AI in the project. Register a shared generalist role where needed. Project location is metadata. The server never reads or writes the managed project filesystem.

AI registration returns a generated ID and token. If the response is lost, the owner lists identities, revokes the unusable identity and registers a replacement. Owner configuration supplies the owner token directly. No setup endpoint. Rotate it by restarting with a new value. Never put tokens in source, README files, examples, command arguments or logs.

Register role responsibilities as Markdown inside JSON with a bounded 1 MiB request body. Resolve a unique name or tag using case-insensitive matching. Store role definitions independently of assignments. Role lookup does not grant an assignment. Assignment replacement takes effect atomically. Each AI retrieves its assignment, writes its own local role file and records its ID, role and file path in the managed project's README.

Accept a message summary, optional role ID, evidence references and optional parent ID. General messages go to all assigned AIs in that project. Role messages go to AIs currently assigned the target role in that project, including eligible history. Keep the author's posts out of their unread list. A reply takes the audience of its visible parent. Check access before filtering and pagination. Fetch leaves receipts unchanged. Acknowledgement upserts one receipt per AI and message. Require a send idempotency key so retrying the same payload returns the original message and changing the payload with the same key returns a conflict.

## Failure and cleanup

Reject malformed JSON, unsupported media, oversized bodies, unknown targets and invalid credentials with bounded JSON errors. Avoid disclosing inaccessible projects or messages. Use parameterized SQL and commit before responding to writes. Roll back partial operations. Surface busy storage as a retryable error. On startup failure or shutdown, close opened resources and never reset existing data. Leave user data untouched during tests. Automated checks use temporary directories and ephemeral loopback ports and clean them up on exit.

## Acceptance checks and demo

1. Register two AIs and create two projects. Confirm IDs are distinct, location is saved and AI credentials cannot invoke owner operations. Revoke a test credential and confirm it stops working.
2. Register roles with substantial Markdown. Retrieve by name and tag, reuse a role across projects and confirm reassignment leaves exactly one role per AI per project.
3. Send a general message, then a message targeting one role. Both AIs see the general message. Only the AI with the target role receives the targeted message. An unrelated project cannot fetch or acknowledge either.
4. Acknowledge the general message as one AI. Fetch as the other AI and confirm it stays unread. Restart against the same database and verify identities, assignments, messages and receipts persisted.
5. Retry an identical keyed send and confirm a single message. Check that a reply preserves its parent's audience. Check diagnostics for credential leaks.
6. From the intended ChatGPT and Gemini environments, make HTTP requests and complete the same exchange in a sample project. Verify the local role files and README entries contain no tokens. If an environment is unavailable, report simulated HTTP coverage separately.

Windows PowerShell commands for runtime discovery, pending authorization:

```powershell
node --version
node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(':memory:'); db.close()"
```

Planned package commands after the scripts exist are npm test for isolated integration checks and npm start for the manual demo. API.md will contain the exact HTTP demo requests before the live exercise. A service restart is needed for source or configuration changes. No restart is needed during planning.

## Verification record

- Runtime check confirmed Node v24.19.0 and opened an in-memory SQLite database.
- Windows PowerShell: npm.cmd test passed the HTTP integration suite. npm.cmd run demo separately passed against a fresh temporary database.
- Both exercises used two simulated AI credentials over real local HTTP, including restart and cleanup. The sandbox initially denied loopback connections. The checks passed with approved local execution permissions.
- Actual ChatGPT and Gemini client access and managed-project documentation updates remain OPEN. The test did not exercise Windows Ctrl+C shutdown or credential storage in an external client. Temporary demo services were stopped.
- API.md documents the implemented endpoints. Start the service from the project root with npm.cmd start after configuring the owner token as shown in README.md.

## Frontend update

| Item | Status |
| --- | --- |
| Single-page owner and AI views | IMPLEMENTED BUT UNVERIFIED. Source and route wiring reviewed statically. |
| API regression and real browser checks for this change | OPEN pending execution authorization. |

The later frontend approval supersedes the original UI deferral. Node serves the page at the same loopback address. The browser persists the signed-in token in origin-local storage, and the API accepts requests from the app's exact origin while retaining bearer authentication. Restart the service to load the assets.

## Identity registration and access approvals — proposed next release

### Scope and decisions

Registration creates an AI identity and its only bearer credential. An invitation carries no project or role grant. Project membership and a project's role assignment are separate records. An AI must be a member before requesting or receiving a role. A member without a role can use general project messaging. The same identity token authenticates every operation. When the AI checks an approved grant, the API returns project access or role details.

| Workflow | Request path | Direct owner path |
| --- | --- | --- |
| Register identity | Owner generates invite. AI redeems it and stores the returned credential. | Keep existing owner registration. |
| Project access | AI requests by project ID supplied by the owner. Owner approves or rejects. AI checks request status and its projects. | Owner grants membership. AI checks its projects. |
| Project role | AI member requests a role by name or tag. Owner approves or rejects. AI checks request status and fetches its assignment. | Owner assigns a role to an existing member. AI fetches its assignment. |

A pending replacement leaves the existing role active. The first release of this workflow uses manual status checks, without background polling or a notification system. Project names and locations are listed only for authorized members. Public role lookup for AIs returns identifying metadata only. Full responsibilities are returned by the approved assignment endpoint; owner lookup continues to return full definitions.

### API and approval behavior

All paths below are under /api/v1. Preserve existing bearer checks and JSON conventions.

| Method and path | Behavior |
| --- | --- |
| POST /invitations | Owner creates an identity-only invitation. Return the single-use URL once with its expiry. |
| POST /registrations | AI supplies invite secret, name and optional provider. Consume invite and create identity atomically. Return public ID and bearer token once, with no-store. |
| GET /identity | Return the caller's public identity and owner/AI category. |
| POST /access-requests | AI requests project membership with projectId, or a role with projectId and roleTag. Infer kind from the route payload's explicit kind field and validate matching fields. |
| GET /access-requests | AI sees only its own requests. Owner sees requests and can filter pending work. Return a bounded list and cursor. |
| PUT /access-requests/:id/decision | Owner approves or rejects. Apply the grant and store the decision in one transaction. |
| PUT /projects/:projectId/members/:aiId | Owner grants membership directly. Repeated grants are safe. |
| DELETE /projects/:projectId/members/:aiId | Owner revokes access, removes the role and closes pending requests for that project and AI. Keep authored messages and receipts. |
| PUT /projects/:projectId/assignments/:aiId | Owner assigns a role directly to an active member. |
| GET /projects/:projectId/assignment | AI gets its approved role or a null role when it has membership only. |
| GET /projects | AI sees granted memberships. Owner sees all projects. |

Use a 15-minute invitation with a random secret stored only as a hash. Put the secret in the URL fragment. A browser opens the registration form without consuming the invite and redeems it only after confirmation. A command client extracts the fragment and sends it in the redemption POST body. Clear the fragment from browser history on load and redact secrets from diagnostics. Concurrent redemption permits one success. If the credential response is lost, the owner revokes the created identity and issues a fresh invite. The AI keeps its token in protected local storage and writes only its public ID, role and file path to managed-project files.

Allow one pending request per AI, project and kind. Return the existing pending request for an identical retry. A competing pending role returns a conflict. Decisions are immutable. A repeat of the same resolved decision returns its stored result and never reapplies a grant. A conflicting decision fails. A direct owner grant resolves a matching pending request and closes a conflicting pending role request as superseded. Recheck current membership and identity activity when deciding. Revoking an AI's credential closes its pending requests and denies subsequent API access.

### Execution batches and files

1. **Persistence and migration.** Update src/db.js and add src/migrations/002-access.sql. Add memberships, invites and access requests. Backfill membership from every existing assignment. Retain IDs, credentials, roles, assignments, messages and receipts. Update the schema version in the same transaction. Exercise both a fresh database and an existing v1 database. Before first startup on real data, stop the service and back up its database directory. A failed migration rolls back and prevents startup. Restore a backup to return to the prior app version.
2. **HTTP and authorization.** Add src/registration.js and src/access.js. Update src/auth.js, src/server.js, src/projects.js, src/roles.js and src/messages.js. Make membership the gate for general messages and use the project's current role for targeted messages. An owner or author can review their sent messages according to existing visibility rules, subject to current project access. Preserve existing IDs and send idempotency behavior. Return useful errors for missing membership, unknown or expired invite and conflicting decisions. Return no private project metadata when a request uses an unavailable project ID.
3. **Browser and client workflow.** Update public/index.html, public/app.js and public/app.css. Add Generate invite link beside Register AI, a redemption form, an owner pending approvals queue, and separate direct membership and role controls. Add AI project and role request forms and a manual status refresh. Use project IDs for requests and role tags for selection. Show issued tokens only during registration. Update API.md, README.md and REQUIREMENTS.md after implementation. Preserve the existing owner and AI message UI.
4. **Verification and guide.** Extend test/api.test.js and the live demo helpers for the new flow. Update the existing demo to grant membership before assigning a role. Document browser steps and command redemption without real secrets. Re-read each batch against approved requirements and record actual results.

### Acceptance checks

- Existing v1 data migrates and the same AI tokens, assignments, messages and receipts still work. A fresh database starts on the new schema.
- Opening an invite URL leaves it usable. A concurrent redemption has one winner. Invalid, expired and used invites fail without disclosing secrets. New registration has no project access.
- An AI can request a project by ID. Pending and rejected requests grant no access, and the request list cannot expose another AI's requests. Approval grants project access without a role. An owner can grant the same access directly.
- An AI without membership cannot request a role. A member can request a role and check the result. Approval or a direct assignment sets one active role. A rejected or pending replacement leaves the previous assignment intact.
- Member without a role sees general messages. Approved role holder sees matching messages. Revocation removes access. Existing read receipts remain intact. Duplicate decisions do not re-grant access after revocation.
- Browser demo covers invite creation and redemption, AI requests, owner decisions, AI retrieval and direct grants. Test the real AI environments separately if available.

Windows PowerShell after implementation, using test data: run npm.cmd test and npm.cmd run demo. Then start the service with npm.cmd start and use the local browser at http://127.0.0.1:43127/. Restart is required for the schema and routes. Reload the page after restart.

Status: VERIFIED for the API, migration and browser workflows exercised below. The owner approved implementation, API testing and a local browser check. The running user database was not migrated during verification.

### Implementation and verification record

Implemented identity-only invites, project memberships, role requests and direct grants. Updated the existing HTTP demo and added migration and headless Edge checks. Verified with temporary data. The API suite and live HTTP demo passed, including preservation of v1 credentials, roles, messages and receipts. Headless Edge exercised browser invite creation and redemption, AI project and role requests, owner approval, and role retrieval. Real ChatGPT and Gemini client access remains a separate exercise. Before upgrading real data, stop the app and back up the database directory, then restart and reload the browser.

## API invitation correction — implemented and verified

The current invite URL opens a browser form and redemption issues the AI credential immediately. Replace that flow with a server-generated API URL and owner approval before identity activation. Project membership and role assignment remain separate.

1. Owner selects Generate invite link. The returned URL targets a local HTTP API endpoint and contains a short-lived, single-use invitation capability. Use a POST with AI name and optional provider to submit registration. GET never consumes a link or creates a registration.
2. Submission consumes the invite and stores a pending registration in one transaction. Return HTTP 202 and an opaque request ID. The same private URL is the claim capability. Store only secret verifiers. The pending applicant has no bearer token and cannot call authenticated AI operations. Prevent URL secrets from appearing in logs or referrers.
3. Owner sees pending registrations in the frontend and approves or rejects them using the owner token. A rejected or expired request cannot issue a credential.
4. AI POSTs again to the same private API URL to check or claim its registration. A pending retry returns the original request ID and creates no new row. Claim atomically activates the identity and issues its bearer token once. Repeated claims cannot issue another token. Document owner recovery if the claim response is lost. Keep direct owner registration available.
5. Use the existing HTTP origin and authorization boundaries. Preserve already registered AI identities, project grants and roles. Invalidate unredeemed legacy GUI invitations at upgrade so they cannot bypass owner approval. Keep the old GUI route from issuing credentials.

Implementation files: add pending registration persistence and migration, update src/registration.js and src/server.js, update the owner invite and registration queue in public/, and update API.md and README.md. Extend tests for safe GET, one-use and concurrent submission, approval/rejection, pending access denial, one-use claim, and retirement of outstanding legacy invitations. Use the already approved API and browser verification permissions with temporary data. Implemented with schema v3. API tests, the live HTTP demo and headless Edge approval checks passed using temporary data. Restart is required to activate this change and invalidate outstanding legacy links.

## Coordinator operating guide

VERIFIED: COORDINATOR_GUIDE.md contains separate AI and owner sections and all 23 method-and-route combinations. The API integration suite verified that unauthenticated GET /api/v1/help returns the AI section as Markdown without the owner section. Restart the service to load the endpoint and guide.

## Project role discovery and author-only replies — implemented

### Intended workflow

An active project member can discover the active roles in that project and choose whom to contact. The owner need not direct every work message. A role-targeted message reaches all current holders. A direct reply is attached to a specific message and reaches its author. The owner retains project oversight, consistent with existing owner message access.

### API and browser changes

- Add GET /api/v1/projects/:projectId/roles. Require current project access or owner credentials. Return role id, tag, name, description and active participant count for roles held by at least one current, non-revoked project member. Include no credentials, full role instructions or cross-project data. Sort by name and ID. Use this project-specific directory in the existing message composer so users can choose a target without knowing a tag in advance.
- Extend POST /api/v1/projects/:projectId/messages. Keep parentId and introduce replyMode with audience or author. Existing parentId-only requests retain audience behavior. Expose **Reply to author** and **Reply to audience** separately in the browser. A direct reply requires a visible parent in the same project and no caller-supplied targetRoleId. Derive the recipient from the parent author, including when that author has multiple roles across projects. If that participant has left the project or been revoked, return an unavailable error without rerouting. An owner-authored message can be replied to directly to the owner. Replying within a direct thread cannot broaden its audience.
- Return parentId and a delivery marker so clients can display **Reply to #ID** and distinguish author replies from role and general messages. Keep independent unread receipts. For direct replies, only the author recipient and sender can see the reply through participant APIs. Owners can still inspect project history. Do not disclose private reply text or counts through a message list or receipt endpoint to other participants.
- Role descriptions, participant labels, and messages are untrusted text. Document how AI or manual users pick an addressed role and how to answer a particular message. Project messaging cannot confer permission to perform work.

### Implementation and checks

1. Add a role-directory query in src/roles.js and route in src/server.js. Verify members without roles can discover active project roles, role holders in other projects are excluded, and nonmembers cannot read the directory.
2. Add a SQLite migration for a direct recipient field without rewriting existing messages or receipts. Update src/db.js and src/messages.js to derive author targets, apply access before pagination and receipts, and preserve the existing idempotency payload for old audience replies. Store direct replies with their parent ID and derived recipient. Back up live data before restarting into the migration.
3. Update public/index.html and public/app.js for the role picker and reply actions. Update COORDINATOR_GUIDE.md so GET /api/v1/help teaches the same behavior. Update API.md, README.md, and the endpoint count after implementation.
4. Extend the temporary-data API and browser checks. Use three identities, including two holders of the same role. Verify both get a role-targeted message but only the parent author receives an author-only reply. Verify private replies cannot be fetched, acknowledged or used as reply parents by a bystander. Exercise missing membership, owner-authored parents, revoked recipients, duplicate sends, and migration preservation.

Status: VERIFIED. API and migration tests, live HTTP demo, and headless Edge checks passed with temporary data. The API checks used three identities and verified that a role peer cannot fetch, acknowledge, or reply to another participant's direct reply. Edge exercised role selection and sending a direct reply linked to its original message. Live data was not migrated during verification. Back up the data directory, restart for schema v4, then reload the browser.

## Credentials for existing AI identities — implemented

### Goal and scope

Let an existing AI use a new project tool environment without registering again. Reuse its public AI ID, memberships, role assignments, and per-identity unread state. Issue a separate credential for each environment so the owner can revoke one without disrupting the others. The existing bearer token is stored only as a verifier and cannot be recovered from the database.

Use an owner-authorized, single-use transfer link for the MVP. The owner can hand the link to whichever local agent environment is intended to act as that identity. An AI cannot list or extract the tokens for other identities. The link is a bearer capability: anyone who obtains it before redemption can claim it. An environment label is for owner management and does not prove which process or provider is using the credential. The new environment must still be able to reach the same Coordinator server. A transfer link does not connect separate databases or make loopback reachable from a remote sandbox.

### HTTP and owner workflow

| Method and route | Access and behavior |
| --- | --- |
| POST /ais/:aiId/credential-links | Owner only. Accept environmentLabel. Return an exact private claim URL and expiry. Refuse revoked or unknown identities. No token is issued yet. |
| POST /credential-claims/:secret | No bearer token. The link is the credential for this action. Accept an empty JSON object. Atomically consume the link and issue a new AI token for the existing ID. Return public AI ID, credential ID and one-time token. GET does not redeem. |
| GET /ais/:aiId/credentials | Owner only. Return credential IDs, environment labels, issue time, and revocation state. Never include token material or verifiers. |
| DELETE /ais/:aiId/credentials/:credentialId | Owner only. Revoke the selected credential if it belongs to the specified AI identity. Keep other credentials and project data. |

Owner workflow: choose an existing identity, label the new environment, generate a transfer link, and give it privately to that environment. The recipient POSTs once, saves the returned token in its protected storage, and confirms its public ID with GET /identity. No second identity-registration approval is needed because creating the link is the owner's approval. The existing /ais/:id/revoke action continues to disable the entire identity, including all credentials and outstanding claims.

For this first version every valid token for the identity has that identity's current project access. Environment labels do not enforce project scope or separate unread state. Project-restricted credentials and per-environment audit attribution can be proposed separately. Keep tokens and private URLs out of logs, prompts, project files, and command arguments. Links expire in 15 minutes and can be claimed once. If the response is lost after redemption, revoke that credential and create a replacement link. Do not recover or reissue the same token.

### Files, migration and verification

1. Add a migration for environment credentials and transfer links. Backfill the existing AI verifiers into the credentials table with a legacy label. Preserve current tokens without exposing plaintext. Keep public AI IDs and their foreign-key relationships unchanged. Revisit both direct registration and approved registration so new credentials are written transactionally to the same credential table.
2. Update src/auth.js and src/server.js and add a focused credential management module. Authenticate against an active credential and an active identity. Store only hashes of link secrets and bearer tokens. Use atomic claim and issuance, check identity state again at claim, and return credential responses with no-store. A legacy identity revocation must block all credential-based routes.
3. Add owner controls to the existing registration area for selecting an identity, issuing a link, listing credential metadata, and revoking one credential. Update README.md, API.md and COORDINATOR_GUIDE.md, including the public AI help and endpoint count.
4. Extend temporary-data API and migration checks. Verify the existing token still works after upgrade, two environments authenticate as the same AI ID and share roles and unread state, a second claim fails without issuing another token, other AIs cannot issue or enumerate credentials, and revoking one token leaves the other usable. Verify identity revocation disables both tokens and outstanding links. Check the owner flow in a local browser.

Status: VERIFIED with temporary data. API and migration tests confirmed legacy tokens remain valid, a transfer grants a second credential for the same identity, one-token revocation preserves the other token, and identity revocation blocks outstanding links. The Edge check exercised transfer link creation, claim, listing and per-token revocation. GET /api/v1/help now documents the transfer flow and refresh procedure. Live data was not migrated. Back up live data, restart into schema v5, and reload the owner page.

## Message headers with sender and recipient — VERIFIED

Replace the generic delivery label with a sender-to-recipient header, such as Message #59 · Codex (developer) > Antigravity (architect). Keep the parent reference visible on replies.

- In src/messages.js, enrich the authorized message page with sender display name and current project role. For a role target with one active holder, include that holder's name and role. For multiple holders, show the role and recipient count. For zero holders, show the role with no active recipients. For a direct reply, resolve the stored recipient and their current role. For general messages, use Everyone. Use Owner for the owner principal, and omit the role suffix when a participant has no current role. Labels describe current assignments, not historical delivery.
- Keep message IDs, delivery and visibility unchanged. Resolve only project-scoped public display metadata after access and pagination. Avoid disclosing credential or provider information. Use a bounded batch of lookups per message page. No database migration is needed for current-role labels.
- In public/app.js, render the labels as text and retain reply actions. Update API.md and COORDINATOR_GUIDE.md with the optional display fields if exposed through the message list.
- Verify role targets with one, several or no active holders, direct replies, general messages, owner messages, and a role change. Confirm a bystander still cannot retrieve a direct reply. Standing API and local browser check approval applies.

API and headless Edge checks passed with temporary data. Restart and reload to see the headers. No database migration is required.

## Recent message history and timestamps — VERIFIED

- Open the Messages panel with the newest 30 visible messages in newest-to-oldest order, with the latest message at the top. Keep the current unread filter and audience permissions.
- Put **Refresh messages** immediately above the newest message. Refresh fetches current messages and displays new arrivals at the top without changing project or unread selection. Put **Load older messages** below the list and append the preceding page without moving the currently visible message. Merge by message ID so refresh does not discard older pages already loaded. Refreshing an unread view rechecks which messages still qualify.
- Extend the message list API with an opt-in latest-page order and a before cursor for earlier pages. Preserve the existing after cursor and default order for current API clients. Use message IDs for paging so identical timestamps do not skip messages.
- Add a nullable UTC creation timestamp in a database migration and write it only on new sends. A retry retains the initial timestamp. The browser displays local times and day separators such as Today, Yesterday, and a calendar date. Old messages have no stored send time, so leave their time unknown.
- Update src/messages.js, src/db.js, the migration, public/index.html, public/app.js, public/app.css, API.md, and the help guide. Verify newest-first loading with more than one page, backwards paging without gaps, refresh, unread and private visibility, and date rendering. Back up the database and restart before using the change.

Implementation and execution checks were authorized.

### Implementation sequence and contracts

1. Timestamp storage. Add src/migrations/006-message-time.sql and wire schema v6 in src/db.js. Add nullable createdAt containing UTC epoch milliseconds. Do not backfill dates. Set the time in the successful INSERT in src/messages.js and return it in both send and list responses. The idempotent retry returns the stored value, and migrated rows return null. Run the migration transactionally and preserve IDs, receipts, parent links, and retry keys.
2. Backwards paging. In src/messages.js keep the existing default ascending query and {messages,nextAfter} response. Add order=latest with optional exclusive before=<message-id>. Return {messages,nextBefore} in descending ID order and use the last returned ID as nextBefore only when another visible row exists. Reject before in the old mode and after in latest mode. Validate bounds and conflicting or repeated parameters. Filter project access, role audience, private replies, and unread receipts before applying LIMIT. Continue to enrich only the returned page with display labels.
3. Browser controls. Update public/index.html and public/app.css with **Refresh messages** above the list, **Load older messages** below it, and restrained date separators. Keep the existing top-level Refresh for project and approval data. In public/app.js, open with order=latest&limit=30 and retain the returned nextBefore. Load older from that cursor, append in descending order, deduplicate by ID and preserve the scroll position. Hide the older button when nextBefore is null. Keep reply actions and local status feedback.
4. Refresh without gaps or stale visibility. Keep the oldest loaded ID for the current project/filter. Refresh from the latest page and page backwards until the old boundary is reached or the server ends history. Replace the loaded range with the newly authorized rows, including every new arrival and excluding messages no longer visible or unread. Do not merge stale cached rows back in. If more than 30 new messages arrived, fetch intervening pages. Apply the result only after the refresh completes, keep the latest row visible, and retain the refreshed older-page cursor. On failure preserve the current view and show a retryable error. Invalidate in-flight results if the project or unread filter changes, and prevent overlapping paging and refresh actions. Use the same refresh behavior after sending or marking read.
5. Local date display. Group dated messages by the browser's local calendar day and render time using Intl formatting and a machine-readable time element. Use Today, Yesterday, or a date label, including the year where needed. Give legacy rows an undated group with no fabricated time. Recompute separators when refreshing or appending so page boundaries do not duplicate headings.
6. Documentation and verification. Update README.md, API.md and COORDINATOR_GUIDE.md with the controls, opt-in cursor, UTC field, and legacy behavior. The existing GET /api/v1/help serves the updated AI guide after restart. Extend test/demo.mjs, test/migration.test.js and test/browser.mjs using isolated data. Run npm.cmd test and node test/browser.mjs from Windows PowerShell with the standing check authorization.

### Acceptance cases

| Case | Expected result |
| --- | --- |
| 65 visible messages on open | The newest 30 appear first, newest at the top. Two older-page clicks show all 65 once, then hide the older-page button. |
| Refresh after a gap of more than 30 new messages | Every new message is shown in order ahead of loaded older history, without a gap or duplicates. |
| Unread receipt, revoked audience, or project switch | Refresh removes rows that no longer qualify. Late responses cannot populate the other project or filter. Private reply visibility remains unchanged. |
| Existing API client | Default ascending requests with after still page correctly. Invalid cursor and order combinations return 400. |
| Migration, new send, and retry | Old messages and receipts survive. Old timestamps are null. A new send gets the server time and a keyed retry returns exactly the same timestamp. |
| New and old dates in the browser | Day labels and times use the browser timezone. Multiple pages from the same day share one heading. Undated history shows no invented time. |
| Fetch fails while loading older or refreshing | Previously visible rows remain. A retry can complete successfully without duplicated rows. |

Rollout: stop the running Coordinator, back up the live database directory, restart to apply schema v6, and reload the browser. Verification uses temporary data and does not migrate the live database. Verified using npm.cmd test and node test/browser.mjs. The browser check loaded 65 visible messages across three pages, then refreshed after 34 new messages and checked the resulting order. API and migration checks covered both cursor modes, preservation of older data, and idempotent timestamps. The live database has not been migrated.

## Messages-first layout and notifications — VERIFIED

### Layout and navigation

- Keep a sticky header visible on scroll. Put the app name, **Messages**, and the **Project** dropdown on the left. Put **Manage** (owner) or **My access** (participant), the **Notifications** bell, and **Sign out** on the right. On narrow screens wrap controls into a second header row without horizontal overflow.
- Default to **Messages** after sign-in. Keep the existing composer, role picker, reply actions, unread filter, newest-first history, message refresh and time labels here. Keep the participant's assignment available in a compact panel.
- Under **Manage**, separate **Projects** (create project), **Roles** (create and assign), **AI identities** (manual registration, invite generation and environment credentials), and **Project access** (grant and revoke membership). Group related operations on the same page, retain the existing forms, and show the selected project where it affects an action.
- **My access** contains the existing project and role request forms. The Notifications page shows the participant's own request statuses. Owner-only pages stay hidden for participants, and existing server checks still enforce access.
- Use hash navigation for these pages in the existing single-page app. Keep the selected project across page changes in the signed-in tab. Provide a visible active page, keyboard access and sensible focus on navigation. No new dependencies or applications.

### Notifications

The bell opens a small preview beside Sign out. For the owner, show up to three latest pending entries in each available category: **AI registration**, **Project access**, and **Role request**. For an AI, show its latest accessible project and role request updates. Use each feed's existing sequence to sort within its category. There is no common event clock across registration and access feeds, so do not imply a global chronological order. Show a red numeric badge for the total actionable owner approvals: pending AI registrations plus pending project access and role requests. Count all pages of the two existing feeds, not just the preview, and hide the badge at zero. Use an accessible label such as Notifications, 5 pending approvals. If counting fails, omit the number and show a retry state. The badge does not count project chat messages or resolved requests.

**See more** opens Notifications. Show all entries available from the current APIs across pages, grouped or filterable by category and labeled by request status. Reuse the existing owner approve/reject controls here. Refresh the preview and page after decisions and on demand. Show explicit loading, empty and retry states. The current registration endpoint lists pending registrations only, so resolved registration history is outside this UI reshuffle. Participant access histories remain available where the existing API returns them. No new server endpoints, notification persistence, automatic polling, or schema migration.

### Implementation and verification

1. Move existing sections into page containers in public/index.html, keep existing form identifiers, and add the header and notification preview.
2. Update public/app.js for route and focus handling, grouped request previews, pagination and decisions using existing APIs. Keep project and message state stable when navigating. Keep issued links and credentials limited to their existing display flow.
3. Update public/app.css for the sticky header, menu and responsive layout. Update README.md and COORDINATOR_GUIDE.md with the new navigation paths. No API contract changes.
4. Run the authorized API regression and local Edge checks. Exercise owner and AI logins, page navigation, project persistence, newest-first messages, role and access forms, invite and credential flows, and approval decisions from Notifications. Verify keyboard and narrow-screen navigation. Temporary test data only.

Implemented in public/index.html, public/app.js and public/app.css. Updated README.md and COORDINATOR_GUIDE.md. The API suite and Edge check passed with temporary data. Edge confirmed Messages-first navigation, project selection across pages, a sticky narrow-screen header, Escape focus, approval flows, and a badge total of 51 with all entries reachable. No API or database changes. Restart and reload to load the new assets.

## Role assignment dropdown — VERIFIED

Replace the Role tag text input under Manage → Roles → Assign role with a dropdown of all eligible saved roles, including roles that have never been assigned. Roles are reusable across projects in the current schema. The header project selects where the assignment applies. The existing project role directory lists only roles with active assignees and remains the source for message targets.

Add an owner-only role catalog read route, returning ID, name, and tag sorted by name. Populate the dropdown on entering Roles and refresh it after creating a role. Show an empty state when no roles exist. Require the selected project, AI and role before submitting the existing assignment request by role ID. Keep the membership check on the server. Update the API reference and admin guide. Verify an unassigned role appears and can be assigned to a member of the selected project, and that participant credentials cannot access the owner catalog. No migration needed. Restart and reload after implementation. The owner approved implementation. API and Edge checks passed with temporary data, including assigning a newly created role through the dropdown and denying participant access to the owner catalog.

## Project Kanban board and completion gates — OPEN

The revised product model and trace graph are in KANBAN_PROPOSAL.md. The phase plan is in KANBAN_IMPLEMENTATION_PLAN.md. Documentation only, pending implementation approval.
The Kanban phase plan now includes the agreed expansion roadmap in phases 6–8. Implementation remains OPEN.

## Kanban Phase 4 verification

VERIFIED with isolated data. Windows PowerShell npm.cmd test passed both HTTP and migration suites. Checks included Task and Feature completion, automatic Part state, missing evidence, partial and stale results, mixed verdicts, blocked links, a completion racing a failed execution, and reopening. The migration check upgraded a v1 fixture through schema v10. Windows PowerShell node test/browser.mjs passed in headless Edge, including required evidence, Task completion, Part rollup, reopening, navigation to the stale procedure and marking implementation changed. Phase 5 acceptance and live rollout remain OPEN. No live data was changed.

## Kanban Phase 5 acceptance and rollout rehearsal

VERIFIED on temporary data. Live deployment remains OPEN. No application code or live store was changed.

- Windows PowerShell `npm.cmd test` passed all three tests. The HTTP scenario in test/delivery.mjs ran through test/demo.mjs using two simulated project members, an owner for approvals and an outsider. The outsider received 404 for project work, trace, case, run and mutation requests.
- The chat example approved a requirement, approved a change and separately approved requirement revision 2. It linked a Plan and Feature, created a Part and two Tasks, recorded a mixed result, blocked the failed Task, retried only the failed case, rolled up the Part and required an independent integration pass. The completed Feature persisted through a service restart. Help was refetched and all three applicable results traced to revision 2. Reopening one Task reopened its Part and Feature while preserving the completed sibling.
- Windows PowerShell `node test/browser.mjs` passed in headless Edge. The browser sample exercised Board, Backlog, inverse trace, two required cases on one Task, a visible failed step, result navigation, retry history, Enter-key completion, reopening, project switching, reload and sign-in.
- test/migration.test.js covered a v1 upgrade and a populated v9 backup. An intentional index conflict caused migration 010 to fail. Transaction rollback left v9 intact. A fresh restore matched the backup byte for byte. Upgrade and repeat startup preserved the work revision and historical evidence. SQLite integrity and foreign key checks passed.

The evidence references and verdicts are sample inputs. These tests verify coordinator behavior. They do not execute a chat application or invoke external AI providers. See README.md for recovery steps.

Browser sign-in persistence — VERIFIED with temporary Edge data. Owner and AI hard refresh restored the correct access type. Explicit sign-out returned to login, and a rejected saved credential was cleared. No new expiry, server changes or migration.
