-- The caller holds the migration transaction and checks all foreign keys before commit.
ALTER TABLE ais RENAME TO users;
CREATE TABLE new_users(
 id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
 displayName TEXT NOT NULL, user_type TEXT NOT NULL CHECK(user_type IN ('human','ai','service_account')),
 description TEXT, createdAt INTEGER, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
) STRICT;
INSERT INTO new_users(id,username,displayName,user_type,revoked)
 SELECT id,'legacy_' || hex(id),name,'ai',revoked FROM users;
DROP TABLE users;
ALTER TABLE new_users RENAME TO users;

ALTER TABLE ai_credentials RENAME TO user_credentials;
ALTER TABLE user_credentials RENAME COLUMN aiId TO userId;
ALTER TABLE credential_links RENAME COLUMN aiId TO userId;
ALTER TABLE memberships RENAME COLUMN aiId TO userId;
ALTER TABLE assignments RENAME COLUMN aiId TO userId;
ALTER TABLE receipts RENAME COLUMN aiId TO userId;
ALTER TABLE access_requests RENAME COLUMN aiId TO userId;

CREATE TABLE new_requests(
 sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
 username TEXT COLLATE NOCASE, displayName TEXT NOT NULL, description TEXT,
 user_type TEXT NOT NULL CHECK(user_type IN ('human','ai','service_account')),
 status TEXT NOT NULL CHECK(status IN ('pending','approved','claimed','rejected','expired')),
 deadline INTEGER NOT NULL, userId TEXT REFERENCES users(id)
) STRICT;
INSERT INTO new_requests(sequence,id,username,displayName,user_type,status,deadline,userId)
 SELECT r.sequence,r.id,u.username,r.name,'ai',
 CASE WHEN r.status IN ('pending','approved') THEN 'expired' ELSE r.status END,r.deadline,r.aiId
 FROM registration_requests r LEFT JOIN users u ON u.id=r.aiId;
DROP TABLE registration_requests;
DROP TABLE invitations;
ALTER TABLE new_requests RENAME TO registration_requests;
CREATE TABLE invitations(
 verifier TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL,
 user_type TEXT NOT NULL CHECK(user_type IN ('human','ai','service_account')),
 requestId TEXT UNIQUE REFERENCES registration_requests(id)
) STRICT;
CREATE INDEX invite_expiry ON invitations(expiresAt);
PRAGMA user_version=11;
