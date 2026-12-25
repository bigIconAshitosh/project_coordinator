import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openStore, resolveDatabaseConfig } from '../src/db.js';

function resolveSqlitePath(args) {
  if (args[0]) return args[0];
  const explicit = process.env.PROJECT_COORDINATOR_DATA_DIR || process.env.AI_COORDINATOR_DATA_DIR;
  if (explicit) return join(explicit, 'coordinator.sqlite');
  if (process.env.LOCALAPPDATA) {
    const current = join(process.env.LOCALAPPDATA, 'Project_Coordinator', 'coordinator.sqlite');
    if (existsSync(current)) return current;
    const previous = join(process.env.LOCALAPPDATA, 'AI_Coordinator', 'coordinator.sqlite');
    if (existsSync(previous)) return previous;
  }
  return null;
}

const tables = [
  { name: 'users', cols: ['id', 'username', 'displayName', 'user_type', 'description', 'createdAt', 'revoked'] },
  { name: 'user_credentials', cols: ['id', 'userId', 'environmentLabel', 'verifier', 'issuedAt', 'revokedAt'] },
  { name: 'credential_links', cols: ['verifier', 'userId', 'environmentLabel', 'expiresAt', 'consumedAt'] },
  { name: 'projects', cols: ['id', 'name', 'location'] },
  { name: 'roles', cols: ['id', 'name', 'tag', 'description', 'responsibilitiesMarkdown'] },
  { name: 'memberships', cols: ['projectId', 'userId'] },
  { name: 'assignments', cols: ['projectId', 'userId', 'roleId'] },
  {
    name: 'messages',
    cols: ['id', 'projectId', 'author', 'targetRoleId', 'recipientId', 'parentId', 'summary', 'evidenceRefs', 'sendKey', 'payload', 'createdAt'],
    orderBy: 'id'
  },
  { name: 'receipts', cols: ['userId', 'messageId'] },
  {
    name: 'registration_requests',
    cols: ['sequence', 'id', 'username', 'displayName', 'description', 'user_type', 'status', 'deadline', 'userId'],
    orderBy: 'sequence'
  },
  { name: 'invitations', cols: ['verifier', 'expiresAt', 'user_type', 'requestId'] },
  {
    name: 'access_requests',
    cols: ['sequence', 'id', 'projectId', 'userId', 'kind', 'roleId', 'status'],
    orderBy: 'sequence'
  },
  {
    name: 'work_items',
    cols: ['projectId', 'id', 'number', 'type', 'title', 'description', 'parentId', 'assigneeId', 'state', 'blocker', 'revision', 'workRevision'],
    deferSelfFk: 'parentId'
  },
  {
    name: 'work_activity',
    cols: ['sequence', 'projectId', 'workId', 'actorId', 'revision', 'recordedAt', 'snapshot'],
    orderBy: 'sequence'
  },
  { name: 'work_links', cols: ['projectId', 'sourceId', 'targetId', 'kind'] },
  {
    name: 'project_records',
    selectSql: 'SELECT rowid AS recordCursor, projectId, id, kind, revision, approvedRevision, status FROM project_records ORDER BY rowid',
    cols: ['recordCursor', 'projectId', 'id', 'kind', 'revision', 'approvedRevision', 'status']
  },
  { name: 'project_record_versions', cols: ['projectId', 'id', 'revision', 'title', 'body', 'criteria', 'actorId', 'createdAt'] },
  { name: 'project_record_decisions', cols: ['projectId', 'id', 'revision', 'decision', 'actorId', 'createdAt'] },
  {
    name: 'project_trace',
    cols: ['projectId', 'sequence', 'sourceId', 'sourceRevision', 'targetId', 'targetRevision', 'kind'],
    orderBy: 'sequence'
  },
  {
    name: 'test_cases',
    selectSql: 'SELECT rowid AS cursorId, projectId, id, workId, revision FROM test_cases ORDER BY rowid',
    cols: ['cursorId', 'projectId', 'id', 'workId', 'revision']
  },
  { name: 'test_case_versions', cols: ['projectId', 'caseId', 'revision', 'title', 'description', 'required', 'criteria', 'actorId', 'createdAt'] },
  { name: 'test_steps', cols: ['projectId', 'caseId', 'caseRevision', 'stepId', 'action', 'description', 'expected', 'evidenceRequired'] },
  {
    name: 'test_runs',
    selectSql: 'SELECT rowid AS cursorId, projectId, id, title, environment, buildRef, actorId, revision, finalizedAt, createdAt FROM test_runs ORDER BY rowid',
    cols: ['cursorId', 'projectId', 'id', 'title', 'environment', 'buildRef', 'actorId', 'revision', 'finalizedAt', 'createdAt']
  },
  {
    name: 'case_executions',
    selectSql: 'SELECT rowid AS cursorId, projectId, runId, id, caseId, caseRevision, workRevision, attempt, actorId, revision, finalizedAt, verdict FROM case_executions ORDER BY rowid',
    cols: ['cursorId', 'projectId', 'runId', 'id', 'caseId', 'caseRevision', 'workRevision', 'attempt', 'actorId', 'revision', 'finalizedAt', 'verdict']
  },
  { name: 'step_results', cols: ['projectId', 'runId', 'executionId', 'stepId', 'actual', 'verdict', 'evidence', 'actorId'] },
  {
    name: 'object_deletions',
    cols: ['sequence', 'id', 'projectId', 'objectType', 'objectId', 'title', 'revision', 'previousStatus', 'deletedBy', 'deletedAt', 'reason', 'requestKey', 'restoredBy', 'restoredAt'],
    orderBy: 'sequence'
  }
];

const sequences = [
  ['messages', 'id'],
  ['registration_requests', 'sequence'],
  ['access_requests', 'sequence'],
  ['work_activity', 'sequence'],
  ['project_records', 'recordCursor'],
  ['project_trace', 'sequence'],
  ['test_cases', 'cursorId'],
  ['test_runs', 'cursorId'],
  ['case_executions', 'cursorId'],
  ['object_deletions', 'sequence']
];

const quote = name => (name === name.toLowerCase() ? name : `"${name}"`);

async function main() {
  const sqlitePath = resolveSqlitePath(process.argv.slice(2));
  if (!sqlitePath || !existsSync(sqlitePath)) {
    throw new Error('SQLite database not found. Pass its path as the first argument or set PROJECT_COORDINATOR_DATA_DIR.');
  }
  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  const { user_version: version } = sqlite.prepare('PRAGMA user_version').get();
  if (version !== 12) {
    sqlite.close();
    throw new Error(`Expected SQLite schema version 12, found ${version}.`);
  }

  const dbConfig = resolveDatabaseConfig(process.env);
  console.log(`Migrating SQLite -> PostgreSQL (${dbConfig.mode} mode)`);
  const db = await openStore(dbConfig);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const summary = [];
    for (const table of tables) {
      const { rows: existing } = await client.query(`SELECT COUNT(*)::int AS count FROM ${table.name}`);
      if (existing[0].count > 0) {
        throw new Error(`Target PostgreSQL table "${table.name}" is not empty (${existing[0].count} rows). Aborting.`);
      }
      const selectSql = table.selectSql ?? `SELECT ${table.cols.join(', ')} FROM ${table.name}${table.orderBy ? ' ORDER BY ' + table.orderBy : ''}`;
      const rows = sqlite.prepare(selectSql).all();
      const quotedCols = table.cols.map(quote).join(', ');
      const placeholders = table.cols.map((_, i) => `$${i + 1}`).join(', ');
      const insertSql = `INSERT INTO ${table.name}(${quotedCols}) VALUES(${placeholders})`;
      const deferred = [];
      for (const row of rows) {
        const values = table.cols.map(col => {
          if (table.deferSelfFk && col === table.deferSelfFk && row[col] !== null) {
            deferred.push({ projectId: row.projectId, id: row.id, parentId: row[col] });
            return null;
          }
          return row[col];
        });
        await client.query(insertSql, values);
      }
      for (const item of deferred) {
        await client.query(
          `UPDATE ${table.name} SET "parentId"=$1 WHERE "projectId"=$2 AND id=$3`,
          [item.parentId, item.projectId, item.id]
        );
      }
      const { rows: verify } = await client.query(`SELECT COUNT(*)::int AS count FROM ${table.name}`);
      if (verify[0].count !== rows.length) {
        throw new Error(`Row count mismatch on "${table.name}": SQLite=${rows.length}, PostgreSQL=${verify[0].count}`);
      }
      summary.push({ table: table.name, rows: rows.length });
    }
    for (const [table, col] of sequences) {
      const qCol = quote(col);
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1, $2), COALESCE((SELECT MAX(${qCol}) FROM ${table}), 1), (SELECT COUNT(*) > 0 FROM ${table}))`,
        [table, col]
      );
    }
    await client.query('COMMIT');
    console.log('Migration complete:');
    for (const entry of summary) {
      console.log(`  ${entry.table}: ${entry.rows}`);
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await db.close();
    sqlite.close();
  }
}

main().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
