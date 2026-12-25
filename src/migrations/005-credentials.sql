CREATE TABLE ai_credentials(
 id TEXT PRIMARY KEY, aiId TEXT NOT NULL REFERENCES ais(id), environmentLabel TEXT NOT NULL,
 verifier TEXT NOT NULL UNIQUE, issuedAt INTEGER, revokedAt INTEGER
) STRICT;
CREATE INDEX credentials_identity ON ai_credentials(aiId,id);
INSERT INTO ai_credentials(id,aiId,environmentLabel,verifier,issuedAt,revokedAt)
 SELECT lower(hex(randomblob(16))),id,'Original credential',verifier,NULL,NULL FROM ais;
CREATE TABLE credential_links(
 verifier TEXT PRIMARY KEY, aiId TEXT NOT NULL REFERENCES ais(id),
 environmentLabel TEXT NOT NULL, expiresAt INTEGER NOT NULL, consumedAt INTEGER
) STRICT;
PRAGMA user_version=5;
