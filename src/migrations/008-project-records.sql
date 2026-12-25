CREATE TABLE project_records(
 projectId TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, kind TEXT NOT NULL,
 revision INTEGER NOT NULL, approvedRevision INTEGER, status TEXT NOT NULL,
 PRIMARY KEY(projectId,id)
) STRICT;
CREATE TABLE project_record_versions(
 projectId TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL, criteria TEXT NOT NULL, actorId TEXT NOT NULL, createdAt INTEGER NOT NULL,
 PRIMARY KEY(projectId,id,revision), FOREIGN KEY(projectId,id) REFERENCES project_records(projectId,id)
) STRICT;
CREATE TABLE project_record_decisions(
 projectId TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,decision TEXT NOT NULL,actorId TEXT NOT NULL,createdAt INTEGER NOT NULL,
 PRIMARY KEY(projectId,id,revision), FOREIGN KEY(projectId,id,revision) REFERENCES project_record_versions(projectId,id,revision)
) STRICT;
CREATE TABLE project_trace(
 projectId TEXT NOT NULL REFERENCES projects(id), sequence INTEGER PRIMARY KEY,
 sourceId TEXT NOT NULL, sourceRevision INTEGER NOT NULL, targetId TEXT NOT NULL, targetRevision INTEGER NOT NULL, kind TEXT NOT NULL,
 UNIQUE(projectId,sourceId,sourceRevision,targetId,targetRevision,kind)
) STRICT;
CREATE INDEX trace_source ON project_trace(projectId,sourceId,sequence);
CREATE INDEX trace_target ON project_trace(projectId,targetId,sequence);
PRAGMA user_version=8;
