# HTTP design for the first release

## Project Coordinator target design - 2026-12-19

Design approved. Implementation VERIFIED on temporary data. Live rollout OPEN. The original routes below document earlier design. Use /api/v1/users in place of /api/v1/ais, including credential and revocation routes. Use userId, userName and category user. Preserve owner. Retain existing access-request paths, request kinds and approval semantics.

### Owner directory and registration

Manage > Users lists ID, username, display name, type and active/revoked status. The owner can inspect a selected user's project memberships, roles and credential labels/status, create or invite users and manage credentials. Link to existing project access and role controls. Never display stored tokens or reusable invitation secrets. Pending invitations are separate from active accounts. Ordinary users cannot enumerate this directory.

- POST /invitations takes only user_type, one of human, ai or service_account. Reject blank, missing or invalid types. Bind only the type to the invitation. The recipient chooses username and displayName in the Human form or first automated POST. Reject type overrides. Validate username uniqueness on submission and enforce it atomically at account creation. Show the submitted username and fixed type for owner review. Use a distinct local invitation alias for environment variables before a username exists.
- POST /invitations returns a unique random URL once. Store only a digest of its secret. GET /registrations/:secret under /api/v1 serves the form only for a valid Human invitation. Opening or previewing it never submits, approves or claims. Use no-store, no-referrer, no third-party assets and no secret-bearing request logs. Do not expose a generic form. Human submission and explicit Check status / Claim token buttons call the same invitation-specific API. Automated clients use POST directly.
- First submission creates one pending request. Repeated pending POSTs return 202 and the same ID. Keep existing windows of 15 minutes to submit, 24 hours for approval and 24 hours after approval to claim. Expired invitations are unusable immediately. Delete secret digests on expiry via startup and scheduled cleanup. On successful claim atomically create the user, issue one credential and remove the invitation digest. Return the token once, never in a URL. Remove rejected links immediately. Retain decision metadata separately without recoverable secrets. A lost credential is replaced by an owner-issued transfer for the same account.
- Use PROJECT_COORDINATOR_<USER_KEY>_<PURPOSE>, for example PROJECT_COORDINATOR_GEMINI_AI_TOKEN. Normalize usernames to uppercase, replace spaces and punctuation with underscores, and prevent case-insensitive key collisions by reserving unique keys or adding a unique ID suffix. Use separate INVITE_LINK, TRANSFER_LINK, USER_ID and TOKEN suffixes. When multiple environments for one user share a shell, add a distinct environment key. Clear links after use. Do not share secrets across agent processes. Shared server settings PROJECT_COORDINATOR_PORT and PROJECT_COORDINATOR_DATA_DIR apply to one server. PROJECT_COORDINATOR_OWNER_TOKEN belongs only to its owner process. No shared participant token fallback.

Use a loopback Node.js service, UTF-8 JSON and SQLite. Startup requires a high-entropy owner token supplied through the process environment from a trusted local session. The server generates random AI tokens and stores only their hashes. Owner access uses the configured token without an enrollment or setup endpoint. Credential responses use Cache-Control: no-store. Redact headers and credential bodies from diagnostics. Validate the Host header against the configured loopback address and port, disable CORS, and accept browser requests only from the exact local app origin and reject cross-origin browser requests.

## Historical first-release routes (superseded by API.md)

| HTTP route under /api/v1 | Access and contract |
| --- | --- |
| POST /projects | Owner. Accept name and absolute Windows location. Return generated ID and metadata. |
| GET /projects | Owner lists all. AI lists its assigned projects. |
| POST /ais | Owner. Accept display name and optional provider label. Return generated ID and token once. |
| GET /ais | Owner. List public identity metadata for management and recovery. |
| POST /ais/:id/revoke | Owner. Disable credential while preserving history. |
| POST /roles | Owner. Accept name, unique tag, description and responsibilitiesMarkdown. Return the role and generated ID. |
| GET /roles?name=... or ?tag=... | Authenticated caller. Require exactly one lookup field and return the matching reusable definition. |
| PUT /projects/:id/assignments/:aiId | Owner. Accept roleId. Insert or replace one project assignment. |
| GET /projects/:id/assignment | AI. Return its assignment and role definition. |
| POST /projects/:id/messages | Assigned AI or owner. Accept summary, optional targetRoleId, parentId and evidenceRefs and require an Idempotency-Key header. Validate project and target. Replies inherit the visible parent's audience. |
| GET /projects/:id/messages | Assigned AI sees its allowed audience; owner can inspect all. Support unread=true for AI and a bounded cursor ordered by message sequence. |
| PUT /projects/:id/messages/:messageId/read | Assigned AI. Upsert its receipt for a visible message. |

Use 201 for creation, 200 for reads and successful updates, and stable JSON errors with request IDs. Use 400 for invalid fields, 401 for invalid credentials, 403 for forbidden owner-only operations, 404 for unavailable resources, 409 for conflicts, 413 for payload limits, 415 for unsupported media type and 503 for temporary storage failure. Limit regular bodies to 64 KiB, role writes to 1 MiB, summaries to 4,000 characters and page size to 100. Compare parsed validated payloads in canonical field order for idempotency.

SQLite enforces foreign keys and uniqueness for role names, tags, project/AI assignments, author/project/idempotency keys and AI/message receipts. Index project message order and receipt lookups. Message audience uses current assignments. Keep evidence paths and code references as text. Reading a message has no bearing on approval to perform work.
