CREATE TABLE work_items(
 projectId TEXT NOT NULL REFERENCES projects(id),
 id TEXT NOT NULL, number INTEGER NOT NULL, type TEXT NOT NULL,
 title TEXT NOT NULL, description TEXT NOT NULL, parentId TEXT,
 assigneeId TEXT NOT NULL, state TEXT NOT NULL, blocker TEXT, revision INTEGER NOT NULL,
 PRIMARY KEY(projectId,id), UNIQUE(projectId,number),
 FOREIGN KEY(projectId,parentId) REFERENCES work_items(projectId,id)
) STRICT;
CREATE TABLE work_activity(
 sequence INTEGER PRIMARY KEY, projectId TEXT NOT NULL, workId TEXT NOT NULL,
 actorId TEXT NOT NULL, revision INTEGER NOT NULL, recordedAt INTEGER NOT NULL, snapshot TEXT NOT NULL,
 FOREIGN KEY(projectId,workId) REFERENCES work_items(projectId,id)
) STRICT;
CREATE INDEX work_activity_item ON work_activity(projectId,workId,sequence);
CREATE TABLE work_links(
 projectId TEXT NOT NULL, sourceId TEXT NOT NULL, targetId TEXT NOT NULL, kind TEXT NOT NULL,
 PRIMARY KEY(projectId,sourceId,targetId,kind), CHECK(sourceId<>targetId),
 FOREIGN KEY(projectId,sourceId) REFERENCES work_items(projectId,id),
 FOREIGN KEY(projectId,targetId) REFERENCES work_items(projectId,id)
) STRICT;
CREATE INDEX work_link_incoming ON work_links(projectId,targetId,sourceId);
PRAGMA user_version=7;
