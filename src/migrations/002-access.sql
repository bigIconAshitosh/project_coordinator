CREATE TABLE memberships(projectId TEXT NOT NULL REFERENCES projects(id), aiId TEXT NOT NULL REFERENCES ais(id), PRIMARY KEY(projectId,aiId)) STRICT;
INSERT INTO memberships SELECT projectId,aiId FROM assignments;
CREATE TABLE invitations(verifier TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, consumedAt INTEGER) STRICT;
CREATE TABLE access_requests(
 sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, projectId TEXT NOT NULL REFERENCES projects(id),
 aiId TEXT NOT NULL REFERENCES ais(id), kind TEXT NOT NULL CHECK(kind IN ('project','role')), roleId TEXT REFERENCES roles(id),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded')),
 CHECK((kind='role')=(roleId IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX one_pending_request ON access_requests(projectId,aiId,kind) WHERE status='pending';
PRAGMA user_version=2;
