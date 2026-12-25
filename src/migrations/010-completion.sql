ALTER TABLE work_items ADD COLUMN workRevision INTEGER NOT NULL DEFAULT 1;
UPDATE work_items SET workRevision=revision;
ALTER TABLE test_steps ADD COLUMN evidenceRequired INTEGER NOT NULL DEFAULT 0;
CREATE INDEX execution_completion ON case_executions(projectId,caseId,caseRevision,workRevision,finalizedAt);
PRAGMA user_version=10;
