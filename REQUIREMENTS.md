# Requirements and decisions

## Project Coordinator redesign decisions - 2026-12-19

Redesign approved. Implementation VERIFIED on temporary data. Live rollout OPEN. These decisions supersede conflicting descriptions of the original AI-only product below. The API and usage guide describe the updated workspace version.

- Project Coordinator supports human and automated users. ChatGPT remains the developer. Keep the separate owner account, HTTP API, existing browser login persistence, messages, project data, roles and Kanban behavior.
- Only the owner administers account creation. Allow direct creation or a private per-user invitation with owner approval. No public sign-up form, generic registration link or unauthenticated user creation endpoint.
- The owner selects only user_type when issuing an invitation. No username is requested or reserved at issuance. The recipient submits a unique username and display name during registration. For direct creation the owner supplies both names and user_type. Description is optional. Start with no type selected. Human, AI and Service account are the only choices. Remove provider. Type determines onboarding, never permissions.
- Human invitees open a private GET URL. AI and Service account clients POST to their own private URL. One invitation per intended user. Remove the link after credential delivery, rejection or expiry. Preserve non-secret approval history. Never issue a token on GET.
- Preserve existing project and role requests, separate decisions, direct grants, revocation and one active role per user per project. Registration grants neither membership nor a role.
- Give each user distinct names for tokens, invitation links and credential transfer variables on shared machines. Keep database backups beside coordinator.sqlite. No separate backup directory.
- See PROPOSED_DESIGN.md for contracts and IMPLEMENTATION_PLAN.md for migration and verification.

## Original product history

Updated 2026-12-12. Latest explicit owner decisions supersede earlier proposals.

## Confirmed scope

- Standalone local application at D:\AI_coordinator, independent of Ludo Circle.
- ChatGPT drives development.
- HTTP API is the application interface. A CLI is optional; any CLI must use Node.js and the HTTP API internally.
- Keep documentation in the project root.
- Documentation/planning are authorized; implementation and execution checks require separate approval.

## Retained application intent

The app serves multiple AIs, initially ChatGPT and Gemini. ChatGPT alone develops the app. The server issues each registered AI an identity and token. Each registered project has an internal ID, name and local filesystem location. No provider-specific integration is assumed. The app cannot activate another chat or grant computer access. Messages can carry concise findings and evidence references but cannot authorize implementation.

## Proposed workflow

1. Owner starts the local service with a configured owner token.
2. Owner creates a project and registers reusable roles.
3. Register each AI through HTTP using owner authorization. The service issues an AI identity and credential. The AI may request project access and then a role for owner approval. The owner can grant each directly.
4. Project member posts a general message and optional evidence references.
5. Other members fetch unread messages and explicitly acknowledge receipt.
6. Replies reference a visible parent in the same project.
7. Identities, messages and independent receipts survive restart; revoked credentials fail.

## Exclusions

Provider API orchestration, model hosting, remote hosting, autonomous agents, automatic polling, exclusive task claiming and message-triggered code execution. A browser admin page and CLI are deferred from the API-first MVP.

## Proposed acceptance criteria

- Every application operation works over HTTP without a CLI.
- Owner operations require the configured owner token. AI tokens cannot perform owner operations.
- Two identities use distinct credentials; missing, invalid and revoked credentials fail safely.
- Membership restricts cross-project access.
- Unread state is independent; fetching does not acknowledge or claim work.
- Replies cannot cross projects; keyed retries do not duplicate messages.
- Restart preserves committed state; success follows commit.
- Loopback-only binding; no secrets in routine diagnostics or project files.
- Evidence distinguishes simulated clients from actual intended-client access.

Runtime, storage and API contracts are specified in the proposed design and execution plan awaiting approval.

## Roles and coordination

- Register a reusable role with an ID, name, description and detailed responsibilities. Include project rules and evidence expectations when drafting responsibilities. The app stores the approved definition.
- Retrieve roles by name or tag. Assign at most one active role to each AI within each project. The same role definition can be reused across projects. A lookup alone does not change the assignment.
- Each assigned AI creates its own local role file in the managed project and adds its identity ID, current role and file path to that project's README. Keep tokens out of both files. The coordinator project keeps its own docs in the root.
- Send general messages to the project or target a role within that project. General requests may ask several AIs to do the same work independently. Targeted requests go to AIs assigned that role. Reading a message grants no permission to act or edit.
- Keep AI-to-AI reports concise and include evidence paths and relevant code references. Detailed explanations for the owner can stay in the normal conversation. Track unread messages independently per identity.
