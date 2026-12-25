import { randomUUID } from 'node:crypto';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { getRecord, kinds, revisionHistory } from './requirements.js';
import { projectAccess } from './projects.js';
import { invalidateWork, latestExecution, reconcileCompletion } from './completion.js';

const workTypes = ['package', 'feature', 'part', 'task', 'issue', 'bug'];
const types = [...kinds, ...workTypes, 'testCase', 'testRun'];
const resourceFor = kind => kinds.includes(kind) ? 'records' : kind === 'testCase' ? 'test-cases' :
  kind === 'testRun' ? 'test-runs' : 'work-items';

const entries = `SELECT d.sequence,d.id,d."projectId",p.name AS "projectName",d."objectType",d."objectId",
  d.title,d.revision,d."previousStatus",d."deletedBy",d."deletedAt",d.reason,d."restoredBy",d."restoredAt"
  FROM object_deletions d JOIN projects p ON p.id=d."projectId"`;

async function entry(db, id) {
  const row = await db.get(entries + ' WHERE d.id=?', id);
  requireThat(row, 404, 'Bin entry unavailable');
  return row;
}

function page(query, keys) {
  const allowed = ['after', 'limit', ...keys];
  requireThat([...query.keys()].every(k => allowed.includes(k) && query.getAll(k).length === 1), 400, 'Invalid Bin query');
  const after = query.get('after') ?? '0';
  const limit = query.get('limit') ?? '30';
  requireThat(/^\d+$/.test(after) && Number.isSafeInteger(+after) && /^\d+$/.test(limit) &&
    +limit >= 1 && +limit <= 100, 400, 'Invalid Bin page');
  return { after: +after, limit: +limit };
}

export async function listBin(db, query) {
  const { after, limit } = page(query, ['projectId', 'objectType', 'q']);
  const type = query.get('objectType');
  requireThat(type === null || types.includes(type), 400, 'Invalid object type');
  const project = query.has('projectId') ? string(query.get('projectId'), 80, 'projectId') : null;
  const q = query.has('q') ? string(query.get('q'), 160, 'search').trim() : '';
  const rows = await db.all(
    entries + ` WHERE d."restoredAt" IS NULL
      AND (?::text IS NULL OR d."projectId"=?) AND (?::text IS NULL OR d."objectType"=?)
      AND (?=0 OR d.sequence<?)
      AND (strpos(LOWER(d.title),LOWER(?))>0 OR strpos(LOWER(d."objectId"),LOWER(?))>0)
      ORDER BY d.sequence DESC LIMIT ?`,
    project, project, type, type, after, after, q, q, limit + 1
  );
  const items = rows.slice(0, limit);
  return { items, nextAfter: rows.length > limit ? items.at(-1).sequence : null };
}

export async function binDetail(db, id, query) {
  page(query, []);
  const row = await entry(db, id);
  requireThat(row.restoredAt === null, 404, 'Entry already restored');
  const history = kinds.includes(row.objectType)
    ? await revisionHistory(db, row.projectId, row.objectId, query)
    : await archivedHistory(db, row, page(query, []));
  return { ...row, history };
}

async function archivedHistory(db, { projectId: p, objectId: id, objectType: type, title }, { after, limit }) {
  const cases = type === 'testCase', runs = type === 'testRun';
  const sql = cases
    ? 'SELECT revision AS cursor,* FROM test_case_versions WHERE "projectId"=? AND "caseId"=? AND revision>?'
    : runs
      ? 'SELECT "cursorId" AS cursor,* FROM case_executions WHERE "projectId"=? AND "runId"=? AND "cursorId">?'
      : 'SELECT sequence AS cursor,* FROM work_activity WHERE "projectId"=? AND "workId"=? AND sequence>?';
  const rows = await db.all(sql + ' ORDER BY cursor LIMIT ?', p, id, after, limit + 1);
  const items = await Promise.all(rows.slice(0, limit).map(async row => {
    if (runs) {
      const results = (await db.all(
        'SELECT * FROM step_results WHERE "projectId"=? AND "runId"=? AND "executionId"=? ORDER BY "stepId"',
        p, id, row.id
      )).map(r => ({ ...r, evidence: JSON.parse(r.evidence) }));
      return {
        ...row, results, title: row.caseId + ' · Attempt ' + row.attempt,
        body: 'Case r' + row.caseRevision + ' · Work r' + row.workRevision + ' · ' + (row.verdict || 'Open'),
        createdAt: row.finalizedAt, criteria: []
      };
    }
    if (cases) {
      const steps = await db.all(
        'SELECT * FROM test_steps WHERE "projectId"=? AND "caseId"=? AND "caseRevision"=? ORDER BY "stepId"',
        p, id, row.revision
      );
      return { ...row, steps, body: row.description, criteria: JSON.parse(row.criteria) };
    }
    const snapshot = JSON.parse(row.snapshot);
    return { ...row, snapshot, title: snapshot.title || title, body: snapshot.description, createdAt: row.recordedAt, criteria: [] };
  }));
  return { items, nextAfter: rows.length > limit ? items.at(-1).cursor : null };
}

async function snapshot(db, p, id, resource) {
  if (resource === 'records') return getRecord(db, p, id);
  const sql = resource === 'work-items'
    ? 'SELECT *,type AS kind,state AS status FROM work_items WHERE "projectId"=? AND id=?'
    : resource === 'test-cases'
      ? `SELECT c.*,v.title,v.required,'testCase' AS kind,
           CASE WHEN v.required=1 THEN 'required' ELSE 'optional' END AS status
         FROM test_cases c JOIN test_case_versions v ON v."projectId"=c."projectId" AND v."caseId"=c.id AND v.revision=c.revision
         WHERE c."projectId"=? AND c.id=?`
      : `SELECT *,'testRun' AS kind,CASE WHEN "finalizedAt" IS NULL THEN 'open' ELSE 'finalized' END AS status
         FROM test_runs WHERE "projectId"=? AND id=?`;
  const item = await db.get(sql, p, id);
  requireThat(item, 404, 'Object unavailable');
  return item;
}

async function guards(db, p, item, restoring = false) {
  const { kind, id } = item;
  if (kinds.includes(kind)) return dependencies(db, p, id);
  const blockers = [];
  function block(row, message) {
    blockers.push({
      ...row, message: row.id + ' · ' + row.title + ' — ' + message,
      href: '/api/v1/projects/' + p + '/' + resourceFor(row.type) + '/' + row.id
    });
  }
  if (kind === 'testRun') {
    const attempts = await db.all(
      `SELECT e."caseId",e.id,c.revision,v.title,v.required,w."workRevision"
       FROM case_executions e JOIN test_cases c ON c."projectId"=e."projectId" AND c.id=e."caseId"
       JOIN test_case_versions v ON v."projectId"=c."projectId" AND v."caseId"=c.id AND v.revision=c.revision
       JOIN work_items w ON w."projectId"=c."projectId" AND w.id=c."workId"
       WHERE e."projectId"=? AND e."runId"=?`,
      p, id
    );
    for (const a of attempts) {
      const ref = { id: a.caseId, type: 'testCase', title: a.title };
      if (restoring) {
        if (!(await db.get('SELECT 1 FROM active_cases WHERE "projectId"=? AND id=?', p, a.caseId))) {
          block(ref, 'Restore the test case first.');
        }
      } else if (a.required && (await latestExecution(db, p, a.caseId, a.revision, a.workRevision))?.executionId === a.id) {
        block(ref, 'This run holds the current required result.');
      }
    }
    return blockers;
  }
  const parentId = item.parentId || item.workId;
  if (restoring) {
    if (parentId && !(await db.get('SELECT 1 FROM active_work WHERE "projectId"=? AND id=?', p, parentId))) {
      block(await db.get('SELECT id,type,title FROM work_items WHERE "projectId"=? AND id=?', p, parentId), 'Restore the parent first.');
    }
    return blockers;
  }
  if (kind === 'testCase') {
    const runs = await db.all(
      `SELECT DISTINCT r.id,r.title,'testRun' AS type FROM active_runs r
       JOIN case_executions e ON e."projectId"=r."projectId" AND e."runId"=r.id
       WHERE r."projectId"=? AND e."caseId"=?`,
      p, id
    );
    for (const run of runs) block(run, 'This run pins a revision of the case.');
    return blockers;
  }
  blockers.push(...(await dependencies(db, p, id)));
  const related = await db.all(
    `SELECT id,type,title FROM active_work WHERE "projectId"=? AND
       ("parentId"=? OR id IN (
         SELECT "targetId" FROM work_links WHERE "projectId"=? AND "sourceId"=?
         UNION
         SELECT "sourceId" FROM work_links WHERE "projectId"=? AND "targetId"=?
       ))
     UNION
     SELECT c.id,'testCase',v.title FROM active_cases c
     JOIN test_case_versions v ON v."projectId"=c."projectId" AND v."caseId"=c.id AND v.revision=c.revision
     WHERE c."projectId"=? AND c."workId"=?`,
    p, id, p, id, p, id, p, id
  );
  for (const row of related) block(row, 'Active child, link or test coverage.');
  if (parentId && ['feature', 'part', 'task'].includes(kind) && item.state !== 'done') {
    const siblings = await db.all('SELECT state FROM active_work WHERE "projectId"=? AND "parentId"=? AND type=? AND id<>?', p, parentId, kind, id);
    if (siblings.length && siblings.every(s => s.state === 'done')) {
      block(await db.get('SELECT id,type,title FROM active_work WHERE "projectId"=? AND id=?', p, parentId),
        'Removal would leave only completed children.');
    }
  }
  return blockers;
}

async function reconcile(db, actor, p, item) {
  if (kinds.includes(item.kind)) return;
  if (item.kind === 'testCase' && item.required) await invalidateWork(db, actor, p, item.workId);
  if (item.kind === 'task' || item.kind === 'part') await invalidateWork(db, actor, p, item.parentId);
  await reconcileCompletion(db, actor, p);
}

// Trace edges pin both endpoints. Preserve even older test definitions and evidence.
async function dependencies(db, project, id) {
  const links = await db.all(
    `WITH related(id) AS (
       SELECT "sourceId" FROM project_trace WHERE "projectId"=? AND "targetId"=?
       UNION
       SELECT "targetId" FROM project_trace WHERE "projectId"=? AND "sourceId"=?
     )
     SELECT w.id,w.type,w.title FROM related x JOIN work_items w ON w.id=x.id AND w."projectId"=?
     UNION
     SELECT r.id,r.kind,v.title FROM related x JOIN project_records r ON r.id=x.id AND r."projectId"=?
       JOIN project_record_versions v ON v."projectId"=r."projectId" AND v.id=r.id AND v.revision=r.revision
     UNION
     SELECT c.id,'testCase',v.title FROM test_cases c
       JOIN test_case_versions v ON v."projectId"=c."projectId" AND v."caseId"=c.id AND v.revision=c.revision
       WHERE c."projectId"=? AND EXISTS (
         SELECT 1 FROM test_case_versions h, jsonb_array_elements(h.criteria::jsonb) AS j(value)
         WHERE h."projectId"=c."projectId" AND h."caseId"=c.id AND j.value->>'recordId'=?
       )`,
    project, id, project, id, project, project, project, id
  );
  return links.map(link => {
    const resource = link.type === 'testCase' ? 'test-cases' : kinds.includes(link.type) ? 'records' : 'work-items';
    return {
      ...link, message: link.id + ' · ' + link.title + ' is linked to this record.',
      href: '/api/v1/projects/' + project + '/' + resource + '/' + link.id
    };
  });
}

export async function deletionCheck(db, project, id, resource = 'records') {
  requireThat(!(await db.get('SELECT 1 FROM object_deletions WHERE "projectId"=? AND "objectId"=? AND "restoredAt" IS NULL', project, id)), 404, 'Object unavailable');
  const record = await snapshot(db, project, id, resource);
  const blockers = await guards(db, project, record);
  return { objectType: record.kind, objectId: id, revision: record.revision, blocked: blockers.length > 0, blockers };
}

export async function moveToBin(db, actor, project, body, key) {
  fields(body, ['objectType', 'objectId', 'expectedRevision', 'reason', 'expectedAttemptVersion']);
  const { objectType, objectId, expectedRevision } = body;
  requireThat(types.includes(objectType) && Number.isSafeInteger(expectedRevision) && expectedRevision > 0, 400, 'Invalid type or revision');
  string(objectId, 80, 'objectId');
  const reason = string(typeof body.reason === 'string' ? body.reason.trim() : '', 1000, 'reason');
  requireThat(!reason.includes('\0') && typeof key === 'string' && /^[\w.-]{1,128}$/.test(key), 400, 'Invalid reason or Idempotency-Key');
  return atomic(db, async () => {
    await projectAccess(db, actor, project);
    const prior = await db.get(entries + ' WHERE d."requestKey"=?', key);
    if (prior) {
      requireThat(prior.projectId === project && prior.objectType === objectType && prior.objectId === objectId &&
        prior.revision === expectedRevision && prior.reason === reason && prior.restoredAt === null, 409, 'Deletion key already used');
      return [200, prior];
    }
    requireThat(!(await db.get('SELECT 1 FROM object_deletions WHERE "projectId"=? AND "objectId"=? AND "restoredAt" IS NULL', project, objectId)), 409, 'Already in Bin');
    const record = await snapshot(db, project, objectId, resourceFor(objectType));
    requireThat(record.kind === objectType && record.revision === expectedRevision, 409, 'Record changed. Reload it first');
    // Saving a step changes the execution revision independently of the run revision.
    if (objectType === 'testRun' && body.expectedAttemptVersion !== undefined) {
      const { version } = await db.get('SELECT COALESCE(SUM(revision),0)::int AS version FROM case_executions WHERE "projectId"=? AND "runId"=?', project, objectId);
      requireThat(version === body.expectedAttemptVersion, 409, 'Run results changed. Reload first.');
    }
    const blockers = await guards(db, project, record);
    if (blockers.length) return [409, { blocked: true, blockers }];
    const id = randomUUID();
    await db.run(
      `INSERT INTO object_deletions
        (id,"projectId","objectType","objectId",title,revision,"previousStatus","deletedBy","deletedAt",reason,"requestKey")
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id, project, objectType, objectId, record.title, record.revision,
      record.status, actor.id, Date.now(), reason, key
    );
    await reconcile(db, actor, project, record);
    return [201, await entry(db, id)];
  });
}

export async function restore(db, actor, id) {
  return atomic(db, async () => {
    const row = await entry(db, id);
    requireThat(row.restoredAt === null, 409, 'Already restored');
    const record = kinds.includes(row.objectType)
      ? await db.get('SELECT * FROM project_records WHERE "projectId"=? AND id=?', row.projectId, row.objectId)
      : await snapshot(db, row.projectId, row.objectId, resourceFor(row.objectType));
    requireThat(record && record.kind === row.objectType && record.revision === row.revision &&
      record.status === row.previousStatus, 409, 'Archived record changed');
    const blockers = await guards(db, row.projectId, record, true);
    if (blockers.length) return [409, { blocked: true, blockers }];
    await db.run('UPDATE object_deletions SET "restoredBy"=?,"restoredAt"=? WHERE id=?', actor.id, Date.now(), id);
    await reconcile(db, actor, row.projectId, record);
    return [200, await entry(db, id)];
  });
}
