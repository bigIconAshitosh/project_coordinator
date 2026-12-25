CREATE TABLE object_deletions(
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 projectId TEXT NOT NULL REFERENCES projects(id),
 objectType TEXT NOT NULL, objectId TEXT NOT NULL,
 title TEXT NOT NULL, revision INTEGER NOT NULL, previousStatus TEXT NOT NULL,
 deletedBy TEXT NOT NULL, deletedAt INTEGER NOT NULL,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 requestKey TEXT NOT NULL UNIQUE,
 restoredBy TEXT, restoredAt INTEGER,
 CHECK((restoredBy IS NULL) = (restoredAt IS NULL))
) STRICT;
CREATE UNIQUE INDEX bin_active ON object_deletions(projectId,objectType,objectId) WHERE restoredAt IS NULL;
CREATE INDEX bin_recent ON object_deletions(sequence DESC) WHERE restoredAt IS NULL;
CREATE VIEW active_records AS
 SELECT r.rowid AS recordCursor,r.* FROM project_records r
 WHERE NOT EXISTS (SELECT 1 FROM object_deletions d
   WHERE d.projectId=r.projectId AND d.objectType=r.kind AND d.objectId=r.id AND d.restoredAt IS NULL);
PRAGMA user_version=12;
