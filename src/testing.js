import { randomUUID } from 'node:crypto';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { getWork } from './work-items.js';
import { getRecord } from './requirements.js';
import { reconcileCompletion } from './completion.js';

const outcomes = ['not_run','pass','partial_pass','fail','partial_fail'];
const caseSql = 'SELECT c.projectId,c.id,c.workId,v.revision,v.title,v.description,v.required,v.criteria,v.actorId,v.createdAt FROM active_cases c JOIN test_case_versions v ON v.projectId=c.projectId AND v.caseId=c.id';
const decode = row => ({ ...row, required: Boolean(row.required), criteria: JSON.parse(row.criteria) });

function page(query, filters) {
  const keys = [...query.keys()];
  requireThat(new Set(keys).size === keys.length && keys.every(key => ['q','after','limit',...filters].includes(key)),400,'Invalid test filters');
  const q = query.has('q') ? string(query.get('q'),160,'search').trim() : '';
  const after = Number(query.get('after') ?? 0);
  const limit = Number(query.get('limit') ?? 30);
  requireThat(Number.isSafeInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100,400,'Invalid paging');
  return { after,limit,q };
}

export function testCase(db, project, id, revision = null) {
  const row = db.prepare(caseSql + ' WHERE c.projectId=? AND c.id=? AND v.revision=COALESCE(?,c.revision)').get(project,id,revision);
  requireThat(row,404,'Test case unavailable');
  const steps = db.prepare('SELECT stepId,action,description,expected,evidenceRequired FROM test_steps WHERE projectId=? AND caseId=? AND caseRevision=? ORDER BY stepId')
    .all(project,id,row.revision).map(step => ({ ...step,evidenceRequired:Boolean(step.evidenceRequired) }));
  return { ...decode(row), steps };
}

export function testCases(db, project, query) {
  const { after,limit,q } = page(query,['workId','recordId','required']);
  const required = query.get('required');
  requireThat([null,'true','false'].includes(required),400,'Invalid required filter');
  const mandatory = required === null ? null : Number(required==='true');
  const workId = query.get('workId');
  const recordId = query.get('recordId');
  if (workId) getWork(db,project,workId);
  if (recordId) getRecord(db,project,recordId);
  const rows = db.prepare(caseSql.replace('SELECT ','SELECT c.cursorId AS cursor,') +
    ' WHERE c.projectId=? AND v.revision=c.revision AND c.cursorId>? AND (? IS NULL OR c.workId=?) AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(v.criteria) j WHERE json_extract(j.value,\'$.recordId\')=?))' +
    ' AND (? IS NULL OR v.required=?) AND (instr(lower(v.title),lower(?)) OR instr(lower(c.id),lower(?)) OR instr(lower(c.workId),lower(?))) ORDER BY c.cursorId LIMIT ?')
    .all(project,after,workId,workId,recordId,recordId,mandatory,mandatory,q,q,q,limit+1);
  const shown = rows.slice(0,limit);
  return { items: shown.map(({cursor,...row}) => decode(row)), nextAfter: rows.length > limit ? shown.at(-1).cursor : null };
}

export function saveCase(db, actor, project, id, body) {
  fields(body, ['title','description','required','criteria','steps',id ? 'revision' : 'workId']);
  const title = string(body.title,160,'title').trim();
  const description = string(body.description,16000,'description');
  requireThat(typeof body.required === 'boolean' && Array.isArray(body.steps) && body.steps.length >= 1 && body.steps.length <= 30,400,'Specify required and 1–30 steps');
  const steps = body.steps.map(step => {
    requireThat(step && typeof step === 'object' && !Array.isArray(step),400,'Invalid step');
    fields(step,['action','description','expected','evidenceRequired']);
    requireThat(step.evidenceRequired === undefined || typeof step.evidenceRequired === 'boolean',400,'Invalid evidence requirement');
    return [string(step.action,1000,'action'),string(step.description,2000,'step description'),string(step.expected,2000,'expected result'),+Boolean(step.evidenceRequired)];
  });
  return atomic(db, () => {
    const old = id ? testCase(db,project,id) : null;
    if (old) requireThat(body.revision === old.revision,409,'Test case changed');
    const work = getWork(db,project,old?.workId ?? string(body.workId,80,'workId'));
    requireThat(['task','feature'].includes(work.type),400,'Test cases belong to a Task or Feature');
    const criteria = body.criteria ?? [];
    requireThat(Array.isArray(criteria) && criteria.length <= 30,400,'Invalid criterion links');
    const links = criteria.map(link => {
      requireThat(link && typeof link === 'object' && !Array.isArray(link),400,'Invalid criterion link');
      fields(link,['recordId','criterionId']);
      const record = getRecord(db,project,string(link.recordId,80,'recordId'));
      const criterion = record.criteria.find(item => item.id === link.criterionId);
      requireThat(record.kind === 'requirement' && criterion,400,'Criterion unavailable');
      return { recordId: record.id, recordRevision: record.revision, criterionId: criterion.id, text: criterion.text };
    });
    const caseId = id ?? 'TEST-' + randomUUID();
    const revision = old ? old.revision + 1 : 1;
    if (old) db.prepare('UPDATE test_cases SET revision=? WHERE projectId=? AND id=?').run(revision,project,caseId);
    else db.prepare('INSERT INTO test_cases VALUES(?,?,?,?)').run(project,caseId,work.id,revision);
    db.prepare('INSERT INTO test_case_versions VALUES(?,?,?,?,?,?,?,?,?)')
      .run(project,caseId,revision,title,description,+body.required,JSON.stringify(links),actor.id,Date.now());
    const insert = db.prepare('INSERT INTO test_steps VALUES(?,?,?,?,?,?,?,?)');
    steps.forEach((step,i) => insert.run(project,caseId,revision,i+1,...step));
    reconcileCompletion(db,actor,project);
    return testCase(db,project,caseId,revision);
  });
}

function runRow(db,project,id) {
  const row = db.prepare('SELECT r.* FROM test_runs r JOIN active_runs a USING(projectId,id) WHERE r.projectId=? AND r.id=?').get(project,id);
  requireThat(row,404,'Test run unavailable');
  return row;
}

function execution(db,project,runId,id) {
  runRow(db,project,runId);
  const row = db.prepare('SELECT * FROM case_executions WHERE projectId=? AND runId=? AND id=?').get(project,runId,id);
  requireThat(row,404,'Execution unavailable');
  return row;
}

function addAttempt(db,actor,run,caseId) {
  const definition = testCase(db,run.projectId,caseId);
  const item = getWork(db,run.projectId,definition.workId);
  const { attempt } = db.prepare('SELECT COALESCE(MAX(attempt),0)+1 AS attempt FROM case_executions WHERE projectId=? AND runId=? AND caseId=?')
    .get(run.projectId,run.id,caseId);
  return db.prepare('INSERT INTO case_executions(projectId,runId,id,caseId,caseRevision,workRevision,attempt,actorId) VALUES(?,?,?,?,?,?,?,?) RETURNING *')
    .get(run.projectId,run.id,randomUUID(),caseId,definition.revision,item.workRevision,attempt,actor.id);
}

export function newRun(db,actor,project,body) {
  fields(body,['title','environment','buildRef','caseIds']);
  const title = string(body.title,160,'title');
  const environment = string(body.environment,1000,'environment');
  const buildRef = string(body.buildRef,1000,'build reference');
  requireThat(Array.isArray(body.caseIds) && body.caseIds.length >= 1 && body.caseIds.length <= 30 &&
    new Set(body.caseIds).size === body.caseIds.length,400,'Select 1–30 unique test cases');
  return atomic(db, () => {
    const run = db.prepare('INSERT INTO test_runs(projectId,id,title,environment,buildRef,actorId,createdAt) VALUES(?,?,?,?,?,?,?) RETURNING *')
      .get(project,'RUN-' + randomUUID(),title,environment,buildRef,actor.id,Date.now());
    for (const id of body.caseIds) addAttempt(db,actor,run,string(id,80,'case ID'));
    return runDetails(db,project,run.id);
  });
}

function runVerdict(attempts) {
  const latest = new Map();
  for (const attempt of attempts) if (attempt.attempt > (latest.get(attempt.caseId)?.attempt ?? 0)) latest.set(attempt.caseId,attempt);
  const items = [...latest.values()];
  if (items.some(item => !item.finalizedAt)) return 'in_progress';
  return items.every(item => item.verdict === 'pass') ? 'pass' : 'fail';
}

export function runDetails(db,project,id) {
  const run = runRow(db,project,id);
  const attempts = db.prepare('SELECT * FROM case_executions WHERE projectId=? AND runId=? ORDER BY caseId,attempt').all(project,id);
  const results = db.prepare('SELECT * FROM step_results WHERE projectId=? AND runId=? ORDER BY stepId').all(project,id);
  const buckets = new Map();
  for (const row of results) {
    if (!buckets.has(row.executionId)) buckets.set(row.executionId,[]);
    buckets.get(row.executionId).push({ ...row,evidence: JSON.parse(row.evidence) });
  }
  return { ...run, verdict: runVerdict(attempts), executions: attempts.map(item => ({
    ...item, definition: testCase(db,project,item.caseId,item.caseRevision), results: buckets.get(item.id) ?? []
  })) };
}

export function runs(db,project,query) {
  const {after,limit,q} = page(query,['status']);
  const status = query.get('status');
  requireThat([null,'open','finalized'].includes(status),400,'Invalid run status');
  const rows = db.prepare(`SELECT cursorId AS cursor,projectId,id,title,environment,buildRef,actorId,revision,finalizedAt,createdAt FROM active_runs WHERE projectId=? AND cursorId>?
    AND (? IS NULL OR (finalizedAt IS NULL)=?)
    AND (instr(lower(title),lower(?)) OR instr(lower(id),lower(?)) OR instr(lower(environment),lower(?)) OR instr(lower(buildRef),lower(?)))
    ORDER BY cursorId LIMIT ?`).all(project,after,status,Number(status==='open'),q,q,q,q,limit+1);
  const shown = rows.slice(0,limit);
  return { items: shown.map(({cursor,...row}) => row), nextAfter: rows.length > limit ? shown.at(-1).cursor : null };
}

function canEdit(actor, row) {
  requireThat(actor.owner || actor.id === row.actorId,403,'Only the assigned tester or owner can edit this record');
  requireThat(!row.finalizedAt,409,'Already finalized');
}

export function retryCase(db,actor,project,runId,body) {
  fields(body,['caseId','revision']);
  return atomic(db, () => {
    const run = runRow(db,project,runId);
    canEdit(actor,run);
    requireThat(run.revision === body.revision,409,'Test run changed');
    const caseId = string(body.caseId,80,'caseId');
    const attempts = db.prepare('SELECT finalizedAt FROM case_executions WHERE projectId=? AND runId=? AND caseId=? ORDER BY attempt DESC LIMIT 1').get(project,runId,caseId);
    requireThat(!attempts || attempts.finalizedAt,409,'Finalize the current attempt first');
    const item = addAttempt(db,actor,run,caseId);
    db.prepare('UPDATE test_runs SET revision=revision+1 WHERE projectId=? AND id=?').run(project,runId);
    return item;
  });
}

export function saveResult(db,actor,project,runId,id,stepId,body) {
  fields(body,['revision','actual','verdict','evidence']);
  const {verdict} = body;
  requireThat(outcomes.includes(verdict),400,'Invalid verdict');
  const actual = verdict === 'not_run' && body.actual === '' ? '' : string(body.actual,8000,'actual result');
  const evidence = body.evidence ?? [];
  requireThat(Array.isArray(evidence) && evidence.length <= 20,400,'Invalid evidence');
  evidence.forEach(ref => string(ref,1000,'evidence reference'));
  return atomic(db, () => {
    const item = execution(db,project,runId,id);
    canEdit(actor,item);
    requireThat(item.revision === body.revision,409,'Execution changed');
    const step = db.prepare('SELECT 1 FROM test_steps WHERE projectId=? AND caseId=? AND caseRevision=? AND stepId=?')
      .get(project,item.caseId,item.caseRevision,stepId);
    requireThat(step,404,'Step unavailable');
    db.prepare('INSERT INTO step_results VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET actual=excluded.actual,verdict=excluded.verdict,evidence=excluded.evidence,actorId=excluded.actorId')
      .run(project,runId,id,stepId,actual,verdict,JSON.stringify(evidence),actor.id);
    db.prepare('UPDATE case_executions SET revision=revision+1 WHERE projectId=? AND runId=? AND id=?').run(project,runId,id);
    return { stepId,actual,verdict,evidence,revision:item.revision+1 };
  });
}

export function finalizeExecution(db,actor,project,runId,id,body) {
  fields(body,['revision']);
  return atomic(db, () => {
    const item = execution(db,project,runId,id);
    canEdit(actor,item);
    requireThat(item.revision === body.revision,409,'Execution changed');
    const definition = testCase(db,project,item.caseId,item.caseRevision);
    const saved = db.prepare('SELECT stepId,verdict,actual,evidence FROM step_results WHERE projectId=? AND runId=? AND executionId=?').all(project,runId,id);
    requireThat(saved.length === definition.steps.length && saved.every(row => row.actual.trim()),409,'Record every step and explain any unrun or incomplete step');
    const verdict = saved.every(row => row.verdict === 'pass' && (!definition.steps[row.stepId-1].evidenceRequired || JSON.parse(row.evidence).length)) ? 'pass' : 'fail';
    const completed = db.prepare('UPDATE case_executions SET finalizedAt=MAX(?,COALESCE((SELECT MAX(finalizedAt)+1 FROM case_executions WHERE projectId=? AND caseId=?),0)),verdict=?,revision=revision+1 WHERE projectId=? AND runId=? AND id=? RETURNING *')
      .get(Date.now(),project,item.caseId,verdict,project,runId,id);
    reconcileCompletion(db,actor,project);
    return completed;
  });
}

export function finalizeRun(db,actor,project,id,body) {
  fields(body,['revision']);
  return atomic(db, () => {
    const run = runRow(db,project,id);
    canEdit(actor,run);
    requireThat(run.revision === body.revision,409,'Test run changed');
    requireThat(!db.prepare('SELECT 1 FROM case_executions WHERE projectId=? AND runId=? AND finalizedAt IS NULL').get(project,id),409,'Finalize all case executions first');
    db.prepare('UPDATE test_runs SET finalizedAt=?,revision=revision+1 WHERE projectId=? AND id=?').run(Date.now(),project,id);
    return runDetails(db,project,id);
  });
}
