import { randomUUID } from 'node:crypto';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { getWork } from './work-items.js';
import { getRecord } from './requirements.js';
import { reconcileCompletion } from './completion.js';

const outcomes = ['not_run', 'pass', 'partial_pass', 'fail', 'partial_fail'];
const caseSql = `SELECT c."projectId",c.id,c."workId",v.revision,v.title,v.description,v.required,v.criteria,v."actorId",v."createdAt"
  FROM active_cases c JOIN test_case_versions v ON v."projectId"=c."projectId" AND v."caseId"=c.id`;
const decode = row => ({ ...row, required: Boolean(row.required), criteria: JSON.parse(row.criteria) });

function page(query, filters) {
  const keys = [...query.keys()];
  requireThat(new Set(keys).size === keys.length && keys.every(key => ['q', 'after', 'limit', ...filters].includes(key)), 400, 'Invalid test filters');
  const q = query.has('q') ? string(query.get('q'), 160, 'search').trim() : '';
  const after = Number(query.get('after') ?? 0);
  const limit = Number(query.get('limit') ?? 30);
  requireThat(Number.isSafeInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'Invalid paging');
  return { after, limit, q };
}

export async function testCase(db, project, id, revision = null) {
  const row = await db.get(caseSql + ' WHERE c."projectId"=? AND c.id=? AND v.revision=COALESCE(?::integer,c.revision)', project, id, revision);
  requireThat(row, 404, 'Test case unavailable');
  const steps = (await db.all(
    'SELECT "stepId",action,description,expected,"evidenceRequired" FROM test_steps WHERE "projectId"=? AND "caseId"=? AND "caseRevision"=? ORDER BY "stepId"',
    project, id, row.revision
  )).map(step => ({ ...step, evidenceRequired: Boolean(step.evidenceRequired) }));
  return { ...decode(row), steps };
}

export async function testCases(db, project, query) {
  const { after, limit, q } = page(query, ['workId', 'recordId', 'required']);
  const required = query.get('required');
  requireThat([null, 'true', 'false'].includes(required), 400, 'Invalid required filter');
  const mandatory = required === null ? null : Number(required === 'true');
  const workId = query.get('workId');
  const recordId = query.get('recordId');
  if (workId) await getWork(db, project, workId);
  if (recordId) await getRecord(db, project, recordId);
  const rows = await db.all(
    caseSql.replace('SELECT ', 'SELECT c."cursorId" AS cursor,') +
    ` WHERE c."projectId"=? AND v.revision=c.revision AND c."cursorId">?
      AND (?::text IS NULL OR c."workId"=?)
      AND (?::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v.criteria::jsonb) AS j(value) WHERE j.value->>'recordId'=?))
      AND (?::integer IS NULL OR v.required=?)
      AND (strpos(LOWER(v.title),LOWER(?))>0 OR strpos(LOWER(c.id),LOWER(?))>0 OR strpos(LOWER(c."workId"),LOWER(?))>0)
    ORDER BY c."cursorId" LIMIT ?`,
    project, after, workId, workId, recordId, recordId, mandatory, mandatory, q, q, q, limit + 1
  );
  const shown = rows.slice(0, limit);
  return { items: shown.map(({ cursor, ...row }) => decode(row)), nextAfter: rows.length > limit ? shown.at(-1).cursor : null };
}

export async function saveCase(db, actor, project, id, body) {
  fields(body, ['title', 'description', 'required', 'criteria', 'steps', id ? 'revision' : 'workId']);
  const title = string(body.title, 160, 'title').trim();
  const description = string(body.description, 16000, 'description');
  requireThat(typeof body.required === 'boolean' && Array.isArray(body.steps) && body.steps.length >= 1 && body.steps.length <= 30, 400, 'Specify required and 1–30 steps');
  const steps = body.steps.map(step => {
    requireThat(step && typeof step === 'object' && !Array.isArray(step), 400, 'Invalid step');
    fields(step, ['action', 'description', 'expected', 'evidenceRequired']);
    requireThat(step.evidenceRequired === undefined || typeof step.evidenceRequired === 'boolean', 400, 'Invalid evidence requirement');
    return [string(step.action, 1000, 'action'), string(step.description, 2000, 'step description'), string(step.expected, 2000, 'expected result'), +Boolean(step.evidenceRequired)];
  });
  return atomic(db, async () => {
    const old = id ? await testCase(db, project, id) : null;
    if (old) requireThat(body.revision === old.revision, 409, 'Test case changed');
    const work = await getWork(db, project, old?.workId ?? string(body.workId, 80, 'workId'));
    requireThat(['task', 'feature'].includes(work.type), 400, 'Test cases belong to a Task or Feature');
    const criteria = body.criteria ?? [];
    requireThat(Array.isArray(criteria) && criteria.length <= 30, 400, 'Invalid criterion links');
    const links = [];
    for (const link of criteria) {
      requireThat(link && typeof link === 'object' && !Array.isArray(link), 400, 'Invalid criterion link');
      fields(link, ['recordId', 'criterionId']);
      const record = await getRecord(db, project, string(link.recordId, 80, 'recordId'));
      const criterion = record.criteria.find(item => item.id === link.criterionId);
      requireThat(record.kind === 'requirement' && criterion, 400, 'Criterion unavailable');
      links.push({ recordId: record.id, recordRevision: record.revision, criterionId: criterion.id, text: criterion.text });
    }
    const caseId = id ?? 'TEST-' + randomUUID();
    const revision = old ? old.revision + 1 : 1;
    if (old) await db.run('UPDATE test_cases SET revision=? WHERE "projectId"=? AND id=?', revision, project, caseId);
    else await db.run('INSERT INTO test_cases("projectId",id,"workId",revision) VALUES(?,?,?,?)', project, caseId, work.id, revision);
    await db.run(
      'INSERT INTO test_case_versions("projectId","caseId",revision,title,description,required,criteria,"actorId","createdAt") VALUES(?,?,?,?,?,?,?,?,?)',
      project, caseId, revision, title, description, +body.required, JSON.stringify(links), actor.id, Date.now()
    );
    for (let i = 0; i < steps.length; i++) {
      await db.run(
        'INSERT INTO test_steps("projectId","caseId","caseRevision","stepId",action,description,expected,"evidenceRequired") VALUES(?,?,?,?,?,?,?,?)',
        project, caseId, revision, i + 1, ...steps[i]
      );
    }
    await reconcileCompletion(db, actor, project);
    return testCase(db, project, caseId, revision);
  });
}

async function runRow(db, project, id) {
  const row = await db.get(
    'SELECT r.* FROM test_runs r JOIN active_runs a ON a."projectId"=r."projectId" AND a.id=r.id WHERE r."projectId"=? AND r.id=?',
    project, id
  );
  requireThat(row, 404, 'Test run unavailable');
  return row;
}

async function execution(db, project, runId, id) {
  await runRow(db, project, runId);
  const row = await db.get('SELECT * FROM case_executions WHERE "projectId"=? AND "runId"=? AND id=?', project, runId, id);
  requireThat(row, 404, 'Execution unavailable');
  return row;
}

async function addAttempt(db, actor, run, caseId) {
  const definition = await testCase(db, run.projectId, caseId);
  const item = await getWork(db, run.projectId, definition.workId);
  const { attempt } = await db.get(
    'SELECT COALESCE(MAX(attempt),0)+1 AS attempt FROM case_executions WHERE "projectId"=? AND "runId"=? AND "caseId"=?',
    run.projectId, run.id, caseId
  );
  return db.get(
    'INSERT INTO case_executions("projectId","runId",id,"caseId","caseRevision","workRevision",attempt,"actorId") VALUES(?,?,?,?,?,?,?,?) RETURNING *',
    run.projectId, run.id, randomUUID(), caseId, definition.revision, item.workRevision, attempt, actor.id
  );
}

export async function newRun(db, actor, project, body) {
  fields(body, ['title', 'environment', 'buildRef', 'caseIds']);
  const title = string(body.title, 160, 'title');
  const environment = string(body.environment, 1000, 'environment');
  const buildRef = string(body.buildRef, 1000, 'build reference');
  requireThat(Array.isArray(body.caseIds) && body.caseIds.length >= 1 && body.caseIds.length <= 30 &&
    new Set(body.caseIds).size === body.caseIds.length, 400, 'Select 1–30 unique test cases');
  return atomic(db, async () => {
    const run = await db.get(
      'INSERT INTO test_runs("projectId",id,title,environment,"buildRef","actorId","createdAt") VALUES(?,?,?,?,?,?,?) RETURNING *',
      project, 'RUN-' + randomUUID(), title, environment, buildRef, actor.id, Date.now()
    );
    for (const id of body.caseIds) await addAttempt(db, actor, run, string(id, 80, 'case ID'));
    return runDetails(db, project, run.id);
  });
}

function runVerdict(attempts) {
  const latest = new Map();
  for (const attempt of attempts) if (attempt.attempt > (latest.get(attempt.caseId)?.attempt ?? 0)) latest.set(attempt.caseId, attempt);
  const items = [...latest.values()];
  if (items.some(item => !item.finalizedAt)) return 'in_progress';
  return items.every(item => item.verdict === 'pass') ? 'pass' : 'fail';
}

export async function runDetails(db, project, id) {
  const run = await runRow(db, project, id);
  const attempts = await db.all('SELECT * FROM case_executions WHERE "projectId"=? AND "runId"=? ORDER BY "caseId",attempt', project, id);
  const results = await db.all('SELECT * FROM step_results WHERE "projectId"=? AND "runId"=? ORDER BY "stepId"', project, id);
  const buckets = new Map();
  for (const row of results) {
    if (!buckets.has(row.executionId)) buckets.set(row.executionId, []);
    buckets.get(row.executionId).push({ ...row, evidence: JSON.parse(row.evidence) });
  }
  const executions = await Promise.all(attempts.map(async item => ({
    ...item,
    definition: await testCase(db, project, item.caseId, item.caseRevision),
    results: buckets.get(item.id) ?? []
  })));
  return { ...run, verdict: runVerdict(attempts), executions };
}

export async function runs(db, project, query) {
  const { after, limit, q } = page(query, ['status']);
  const status = query.get('status');
  requireThat([null, 'open', 'finalized'].includes(status), 400, 'Invalid run status');
  const rows = await db.all(
    `SELECT "cursorId" AS cursor,"projectId",id,title,environment,"buildRef","actorId",revision,"finalizedAt","createdAt"
     FROM active_runs WHERE "projectId"=? AND "cursorId">?
       AND (?::text IS NULL OR ("finalizedAt" IS NULL)=?::boolean)
       AND (strpos(LOWER(title),LOWER(?))>0 OR strpos(LOWER(id),LOWER(?))>0 OR strpos(LOWER(environment),LOWER(?))>0 OR strpos(LOWER("buildRef"),LOWER(?))>0)
     ORDER BY "cursorId" LIMIT ?`,
    project, after, status, status === 'open', q, q, q, q, limit + 1
  );
  const shown = rows.slice(0, limit);
  return { items: shown.map(({ cursor, ...row }) => row), nextAfter: rows.length > limit ? shown.at(-1).cursor : null };
}

function canEdit(actor, row) {
  requireThat(actor.owner || actor.id === row.actorId, 403, 'Only the assigned tester or owner can edit this record');
  requireThat(!row.finalizedAt, 409, 'Already finalized');
}

export async function retryCase(db, actor, project, runId, body) {
  fields(body, ['caseId', 'revision']);
  return atomic(db, async () => {
    const run = await runRow(db, project, runId);
    canEdit(actor, run);
    requireThat(run.revision === body.revision, 409, 'Test run changed');
    const caseId = string(body.caseId, 80, 'caseId');
    const attempts = await db.get(
      'SELECT "finalizedAt" FROM case_executions WHERE "projectId"=? AND "runId"=? AND "caseId"=? ORDER BY attempt DESC LIMIT 1',
      project, runId, caseId
    );
    requireThat(!attempts || attempts.finalizedAt, 409, 'Finalize the current attempt first');
    const item = await addAttempt(db, actor, run, caseId);
    await db.run('UPDATE test_runs SET revision=revision+1 WHERE "projectId"=? AND id=?', project, runId);
    return item;
  });
}

export async function saveResult(db, actor, project, runId, id, stepId, body) {
  fields(body, ['revision', 'actual', 'verdict', 'evidence']);
  const { verdict } = body;
  requireThat(outcomes.includes(verdict), 400, 'Invalid verdict');
  const actual = verdict === 'not_run' && body.actual === '' ? '' : string(body.actual, 8000, 'actual result');
  const evidence = body.evidence ?? [];
  requireThat(Array.isArray(evidence) && evidence.length <= 20, 400, 'Invalid evidence');
  evidence.forEach(ref => string(ref, 1000, 'evidence reference'));
  return atomic(db, async () => {
    const item = await execution(db, project, runId, id);
    canEdit(actor, item);
    requireThat(item.revision === body.revision, 409, 'Execution changed');
    const step = await db.get(
      'SELECT 1 FROM test_steps WHERE "projectId"=? AND "caseId"=? AND "caseRevision"=? AND "stepId"=?',
      project, item.caseId, item.caseRevision, stepId
    );
    requireThat(step, 404, 'Step unavailable');
    await db.run(
      `INSERT INTO step_results("projectId","runId","executionId","stepId",actual,verdict,evidence,"actorId")
       VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT("projectId","runId","executionId","stepId")
       DO UPDATE SET actual=EXCLUDED.actual,verdict=EXCLUDED.verdict,evidence=EXCLUDED.evidence,"actorId"=EXCLUDED."actorId"`,
      project, runId, id, stepId, actual, verdict, JSON.stringify(evidence), actor.id
    );
    await db.run('UPDATE case_executions SET revision=revision+1 WHERE "projectId"=? AND "runId"=? AND id=?', project, runId, id);
    return { stepId, actual, verdict, evidence, revision: item.revision + 1 };
  });
}

export async function finalizeExecution(db, actor, project, runId, id, body) {
  fields(body, ['revision']);
  return atomic(db, async () => {
    const item = await execution(db, project, runId, id);
    canEdit(actor, item);
    requireThat(item.revision === body.revision, 409, 'Execution changed');
    const definition = await testCase(db, project, item.caseId, item.caseRevision);
    const saved = await db.all(
      'SELECT "stepId",verdict,actual,evidence FROM step_results WHERE "projectId"=? AND "runId"=? AND "executionId"=?',
      project, runId, id
    );
    requireThat(saved.length === definition.steps.length && saved.every(row => row.actual.trim()), 409, 'Record every step and explain any unrun or incomplete step');
    const verdict = saved.every(row => row.verdict === 'pass' && (!definition.steps[row.stepId - 1].evidenceRequired || JSON.parse(row.evidence).length)) ? 'pass' : 'fail';
    const completed = await db.get(
      `UPDATE case_executions
       SET "finalizedAt"=GREATEST(?,COALESCE((SELECT MAX("finalizedAt")+1 FROM case_executions WHERE "projectId"=? AND "caseId"=?),0)),
           verdict=?,revision=revision+1
       WHERE "projectId"=? AND "runId"=? AND id=? RETURNING *`,
      Date.now(), project, item.caseId, verdict, project, runId, id
    );
    await reconcileCompletion(db, actor, project);
    return completed;
  });
}

export async function finalizeRun(db, actor, project, id, body) {
  fields(body, ['revision']);
  return atomic(db, async () => {
    const run = await runRow(db, project, id);
    canEdit(actor, run);
    requireThat(run.revision === body.revision, 409, 'Test run changed');
    requireThat(!(await db.get('SELECT 1 FROM case_executions WHERE "projectId"=? AND "runId"=? AND "finalizedAt" IS NULL', project, id)), 409, 'Finalize all case executions first');
    await db.run('UPDATE test_runs SET "finalizedAt"=?,revision=revision+1 WHERE "projectId"=? AND id=?', Date.now(), project, id);
    return runDetails(db, project, id);
  });
}
