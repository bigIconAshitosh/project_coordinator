UPDATE invitations SET consumedAt=0 WHERE consumedAt IS NULL;
CREATE TABLE registration_requests(
 sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, verifier TEXT NOT NULL UNIQUE REFERENCES invitations(verifier),
 name TEXT NOT NULL, provider TEXT, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','claimed')),
 deadline INTEGER NOT NULL, aiId TEXT REFERENCES ais(id)
) STRICT;
PRAGMA user_version=3;
