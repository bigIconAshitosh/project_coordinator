CREATE TABLE test_cases(
 projectId TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, workId TEXT NOT NULL, revision INTEGER NOT NULL,
 PRIMARY KEY(projectId,id), FOREIGN KEY(projectId,workId) REFERENCES work_items(projectId,id)
) STRICT;
CREATE TABLE test_case_versions(
 projectId TEXT NOT NULL, caseId TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL,
 description TEXT NOT NULL, required INTEGER NOT NULL, criteria TEXT NOT NULL, actorId TEXT NOT NULL, createdAt INTEGER NOT NULL,
 PRIMARY KEY(projectId,caseId,revision), FOREIGN KEY(projectId,caseId) REFERENCES test_cases(projectId,id)
) STRICT;
CREATE TABLE test_steps(
 projectId TEXT NOT NULL, caseId TEXT NOT NULL, caseRevision INTEGER NOT NULL, stepId INTEGER NOT NULL,
 action TEXT NOT NULL, description TEXT NOT NULL, expected TEXT NOT NULL,
 PRIMARY KEY(projectId,caseId,caseRevision,stepId),
 FOREIGN KEY(projectId,caseId,caseRevision) REFERENCES test_case_versions(projectId,caseId,revision)
) STRICT;
CREATE TABLE test_runs(
 projectId TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, title TEXT NOT NULL, environment TEXT NOT NULL,
 buildRef TEXT NOT NULL, actorId TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, finalizedAt INTEGER, createdAt INTEGER NOT NULL,
 PRIMARY KEY(projectId,id)
) STRICT;
CREATE TABLE case_executions(
 projectId TEXT NOT NULL, runId TEXT NOT NULL, id TEXT NOT NULL, caseId TEXT NOT NULL, caseRevision INTEGER NOT NULL,
 workRevision INTEGER NOT NULL, attempt INTEGER NOT NULL, actorId TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 finalizedAt INTEGER, verdict TEXT,
 PRIMARY KEY(projectId,runId,id), UNIQUE(projectId,runId,caseId,attempt),
 FOREIGN KEY(projectId,runId) REFERENCES test_runs(projectId,id),
 FOREIGN KEY(projectId,caseId,caseRevision) REFERENCES test_case_versions(projectId,caseId,revision)
) STRICT;
CREATE TABLE step_results(
 projectId TEXT NOT NULL, runId TEXT NOT NULL, executionId TEXT NOT NULL, stepId INTEGER NOT NULL,
 actual TEXT NOT NULL, verdict TEXT NOT NULL, evidence TEXT NOT NULL, actorId TEXT NOT NULL,
 PRIMARY KEY(projectId,runId,executionId,stepId),
 FOREIGN KEY(projectId,runId,executionId) REFERENCES case_executions(projectId,runId,id)
) STRICT;
PRAGMA user_version=9;
