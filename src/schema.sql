CREATE TABLE ais(id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT, verifier TEXT UNIQUE NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL);
CREATE TABLE roles(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, tag TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL, responsibilitiesMarkdown TEXT NOT NULL);
CREATE TABLE assignments(projectId TEXT REFERENCES projects(id), aiId TEXT REFERENCES ais(id), roleId TEXT NOT NULL REFERENCES roles(id), PRIMARY KEY(projectId,aiId)) STRICT;
CREATE TABLE messages(id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL REFERENCES projects(id), author TEXT NOT NULL, targetRoleId TEXT REFERENCES roles(id), parentId INTEGER REFERENCES messages(id), summary TEXT NOT NULL, evidenceRefs TEXT NOT NULL, sendKey TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(projectId,author,sendKey));
CREATE INDEX messages_project_order ON messages(projectId,id);
CREATE TABLE receipts(aiId TEXT REFERENCES ais(id), messageId INTEGER REFERENCES messages(id), PRIMARY KEY(aiId,messageId)) STRICT;
PRAGMA user_version = 1;
