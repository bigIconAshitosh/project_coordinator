# New project chat prompt

Continue Project Coordinator at D:\AI_coordinator. Read AGENTS.md, README.md, REQUIREMENTS.md, PROPOSED_DESIGN.md and IMPLEMENTATION_PLAN.md in the root folder.

ChatGPT drives development. HTTP API is the application interface. A CLI is optional and deferred; if added, it must use Node.js and call the HTTP API internally for application operations. Multiple users can use the app, including ChatGPT and Gemini. Preserve project registration with local paths, user identity and token issuance, reusable roles, one role per user per project, and general or role-targeted messages with independent unread state. Participating users maintain their local role files and README entries in managed projects. Keep project documentation in the root files.

Inspect actual files and Git state; preserve existing work and do not initialize Git. Documentation and planning are authorized. Implementation needs explicit plan approval; execution checks need separate authorization. Do not install packages, create source, launch apps/servers or run tests/builds without authorization.

The HTTP MVP is implemented. Read API.md and the verification status in IMPLEMENTATION_PLAN.md. Review the owner-token configuration and the detailed execution plan before seeking implementation approval. Maintain status/evidence in IMPLEMENTATION_PLAN.md. Keep independent from Ludo Circle. Ask necessary questions together in the final response and wait for actual answers.


For operating instructions, read COORDINATOR_GUIDE.md. Use its Admin section to answer owner questions step by step. Users can retrieve the guide's User section with unauthenticated GET /api/v1/help.
