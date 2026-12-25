import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function openStore(directory) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'coordinator.sqlite'));
  try {
    db.exec('PRAGMA foreign_keys=OFF; PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version === 0) db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    if (version <= 1) db.exec(readFileSync(new URL('./migrations/002-access.sql', import.meta.url), 'utf8'));
    if (version <= 2) db.exec(readFileSync(new URL('./migrations/003-registration.sql', import.meta.url), 'utf8'));
    if (version <= 3) db.exec(readFileSync(new URL('./migrations/004-direct-replies.sql', import.meta.url), 'utf8'));
    if (version <= 4) db.exec(readFileSync(new URL('./migrations/005-credentials.sql', import.meta.url), 'utf8'));
    if (version <= 5) db.exec(readFileSync(new URL('./migrations/006-message-time.sql', import.meta.url), 'utf8'));
    if (version <= 6) db.exec(readFileSync(new URL('./migrations/007-work-items.sql', import.meta.url), 'utf8'));
    if (version <= 7) db.exec(readFileSync(new URL('./migrations/008-project-records.sql', import.meta.url), 'utf8'));
    if (version <= 8) db.exec(readFileSync(new URL('./migrations/009-testing.sql', import.meta.url), 'utf8'));
    if (version <= 9) db.exec(readFileSync(new URL('./migrations/010-completion.sql', import.meta.url), 'utf8'));
    if (version <= 10) {
      db.exec(readFileSync(new URL('./migrations/011-users.sql', import.meta.url), 'utf8'));
      if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Migration failed foreign key validation');
    }
    if (version <= 11) db.exec(readFileSync(new URL('./migrations/012-bin.sql', import.meta.url), 'utf8'));
    else if (version !== 12) throw new Error('Unsupported database schema');
    // Per-connection projections also cover existing schema 12 installations.
    db.exec(`CREATE TEMP VIEW active_work AS SELECT w.* FROM work_items w
      WHERE NOT EXISTS (SELECT 1 FROM object_deletions d WHERE d.projectId=w.projectId
        AND d.objectType=w.type AND d.objectId=w.id AND d.restoredAt IS NULL);
      CREATE TEMP VIEW active_cases AS SELECT c.rowid AS cursorId,c.* FROM test_cases c
      WHERE NOT EXISTS (SELECT 1 FROM object_deletions d WHERE d.projectId=c.projectId
        AND d.objectType='testCase' AND d.objectId=c.id AND d.restoredAt IS NULL);
      CREATE TEMP VIEW active_runs AS SELECT r.rowid AS cursorId,r.* FROM test_runs r
      WHERE NOT EXISTS (SELECT 1 FROM object_deletions d WHERE d.projectId=r.projectId
        AND d.objectType='testRun' AND d.objectId=r.id AND d.restoredAt IS NULL);
      CREATE TEMP VIEW active_executions AS SELECT e.rowid AS cursorId,e.* FROM case_executions e
      JOIN active_runs r ON r.projectId=e.projectId AND r.id=e.runId;`);
    db.exec('COMMIT; PRAGMA foreign_keys=ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function atomic(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
