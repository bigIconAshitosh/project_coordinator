import { requireThat } from './http.js';

const childTypes = { part:'task', feature:'part', package:'feature' };
const gated = new Set(['task','feature']);

export function latestExecution(db,projectId,caseId,caseRevision,workRevision) {
  return db.prepare(`SELECT id AS executionId,runId,verdict,finalizedAt FROM active_executions
    WHERE projectId=? AND caseId=? AND caseRevision=? AND workRevision=? AND finalizedAt IS NOT NULL
    ORDER BY finalizedAt DESC,cursorId DESC LIMIT 1`).get(projectId,caseId,caseRevision,workRevision);
}

export function traceTests(db,projectId,id) {
  const rows = db.prepare(`SELECT c.id AS caseId,c.revision AS caseRevision,c.workId,w.workRevision,v.title,v.criteria
    FROM active_cases c JOIN active_work w ON w.projectId=c.projectId AND w.id=c.workId
    JOIN test_case_versions v ON v.projectId=c.projectId AND v.caseId=c.id AND v.revision=c.revision
    WHERE c.projectId=? AND (c.workId=? OR EXISTS
      (SELECT 1 FROM json_each(v.criteria) j WHERE json_extract(j.value,'$.recordId')=?))`).all(projectId,id,id);
  return rows.map(row => ({...row,criteria:JSON.parse(row.criteria).filter(link => row.workId===id || link.recordId===id),
    latest:latestExecution(db,projectId,row.caseId,row.caseRevision,row.workRevision) ?? null}));
}

export function completion(db,item) {
  const { projectId,id,type } = item;
  const blockers = [];
  const childType = childTypes[type];
  const children = childType ? db.prepare('SELECT id,title,state FROM active_work WHERE projectId=? AND parentId=? AND type=? ORDER BY number')
    .all(projectId,id,childType) : [];
  if (item.blocker) blockers.push({ code:'manual_blocker',itemId:id,message:item.blocker });
  const dependencies = db.prepare(`
    SELECT DISTINCT w.id,w.title FROM work_links l JOIN active_work w ON w.projectId=l.projectId
    AND w.id=CASE WHEN l.kind='depends_on' THEN l.targetId ELSE l.sourceId END
    WHERE l.projectId=? AND w.state<>'done'
    AND ((l.kind='depends_on' AND l.sourceId=?) OR (l.kind='blocks' AND l.targetId=?))
  `).all(projectId,id,id);
  for (const other of dependencies) blockers.push({code:'blocked_by_work',itemId:other.id,message:other.id + ' is not done: ' + other.title});
  if (childType) {
    if (!children.length) blockers.push({code:'no_children',itemId:id,message:'Add at least one ' + childType + '.'});
    for (const child of children.filter(row => row.state !== 'done')) {
      blockers.push({code:'child_incomplete',itemId:child.id,message:child.id + ' is not done: ' + child.title});
    }
  }
  if (gated.has(type)) {
    const cases = db.prepare(`
      SELECT c.id,c.revision,v.title FROM active_cases c JOIN test_case_versions v
      ON v.projectId=c.projectId AND v.caseId=c.id AND v.revision=c.revision
      WHERE c.projectId=? AND c.workId=? AND v.required=1 ORDER BY c.id
    `).all(projectId,id);
    if (!cases.length) blockers.push({code:'no_required_tests',itemId:id,message:'Add at least one required test case.'});
    for (const test of cases) {
      const result = latestExecution(db,projectId,test.id,test.revision,item.workRevision);
      const base = {itemId:id,caseId:test.id,caseRevision:test.revision,workRevision:item.workRevision};
      if (!result) {
        const previous = db.prepare(`SELECT runId,id AS executionId,caseRevision,workRevision,verdict
          FROM active_executions WHERE projectId=? AND caseId=? AND finalizedAt IS NOT NULL
          ORDER BY finalizedAt DESC,cursorId DESC LIMIT 1`).get(projectId,test.id);
        if (!previous) {
          blockers.push({...base,code:'test_not_run',message:test.title + ' needs a finalized run.'});
          continue;
        }
        const changes = [];
        if (previous.caseRevision !== test.revision) changes.push('case r' + previous.caseRevision + ' → r' + test.revision);
        if (previous.workRevision !== item.workRevision) changes.push('work r' + previous.workRevision + ' → r' + item.workRevision);
        blockers.push({...base,code:'stale_test',previous,
          message:test.title + ' needs a run for the current revisions (' + changes.join(', ') + ').'});
      } else {
        const missing = db.prepare(`
          SELECT s.stepId FROM test_steps s LEFT JOIN step_results r ON r.projectId=s.projectId AND r.runId=?
            AND r.executionId=? AND r.stepId=s.stepId
          WHERE s.projectId=? AND s.caseId=? AND s.caseRevision=? AND s.evidenceRequired=1
            AND (r.evidence IS NULL OR json_array_length(r.evidence)=0) ORDER BY s.stepId
        `).all(result.runId,result.executionId,projectId,test.id,test.revision);
        if (result.verdict !== 'pass') {
          const failed = db.prepare("SELECT stepId,verdict FROM step_results WHERE projectId=? AND runId=? AND executionId=? AND verdict<>'pass'")
            .all(projectId,result.runId,result.executionId);
          for (const step of failed) blockers.push({...base,...step,code:'test_failed',runId:result.runId,executionId:result.executionId,
            message:test.title + ' · Step ' + step.stepId + ' · ' + step.verdict.replaceAll('_',' ')});
          if (!failed.length && !missing.length) blockers.push({...base,code:'test_failed',...result,message:test.title + ' failed.'});
        }
        for (const step of missing) blockers.push({...base,code:'missing_evidence',runId:result.runId,executionId:result.executionId,stepId:step.stepId,message:test.title + ' needs evidence for step ' + step.stepId + '.'});
      }
    }
  }
  const supported = gated.has(type) || type === 'part' || type === 'package';
  return {
    completionMode: gated.has(type) ? 'explicit' : supported ? 'derived' : 'disposition',
    canComplete: (supported || ['bug','issue'].includes(type)) && blockers.length === 0,
    childrenTotal: children.length, childrenDone: children.filter(child => child.state === 'done').length,
    blockers
  };
}

export function workActivity(db,actor,item,event,details = {}) {
  db.prepare('INSERT INTO work_activity(projectId,workId,actorId,revision,recordedAt,snapshot) VALUES(?,?,?,?,?,?)')
    .run(item.projectId,item.id,actor.id,item.revision,Date.now(),JSON.stringify({...item,event,...details}));
}

function setState(db,actor,item,state,event,details) {
  const row = db.prepare('UPDATE work_items SET state=?,revision=revision+1 WHERE projectId=? AND id=? RETURNING *').get(state,item.projectId,item.id);
  workActivity(db,actor,row,event,details);
  return row;
}

// Implementation changes invalidate this item's evidence and every enclosing Feature.
export function invalidateWork(db,actor,project,id,includeItem = true) {
  if (!id) return;
  const rows = db.prepare(`WITH RECURSIVE lineage AS (
    SELECT *,0 AS depth FROM active_work WHERE projectId=? AND id=?
    UNION ALL SELECT p.*,l.depth+1 FROM active_work p JOIN lineage l ON p.projectId=l.projectId AND p.id=l.parentId
  ) SELECT id,type,depth FROM lineage`).all(project,id);
  if (rows.some(row => !row.depth && ['issue','bug'].includes(row.type))) return;
  for (const row of rows) {
    if (row.depth === 0 ? !includeItem : row.type !== 'feature') continue;
    if (!gated.has(row.type)) continue;
    const updated = db.prepare('UPDATE work_items SET workRevision=workRevision+1,revision=revision+1 WHERE projectId=? AND id=? RETURNING *').get(project,row.id);
    workActivity(db,actor,updated,'evidence_invalidated',{triggerId:id});
  }
}

// Run inside the caller's write transaction. Explicitly completed items only reopen here.
export function reconcileCompletion(db,actor,project,alreadyInvalidated = null) {
  let changed;
  do {
    changed = false;
    const derived = db.prepare("SELECT * FROM active_work WHERE projectId=? AND type IN ('part','package') ORDER BY CASE type WHEN 'part' THEN 0 ELSE 1 END,number").all(project);
    for (const item of derived) {
      const gate = completion(db,item);
      if (gate.canComplete === (item.state === 'done')) continue;
      if (!gate.canComplete && item.type === 'part' && item.id !== alreadyInvalidated &&
          gate.blockers.some(b => ['manual_blocker','blocked_by_work'].includes(b.code))) {
        invalidateWork(db,actor,project,item.id,false);
      }
      setState(db,actor,item,gate.canComplete ? 'done' : 'in_progress',gate.canComplete ? 'rollup_completed' : 'rollup_reopened',{blockers:gate.blockers});
      changed = true;
    }
    const done = db.prepare("SELECT * FROM active_work WHERE projectId=? AND state='done' AND type NOT IN ('part','package') ORDER BY number").all(project);
    for (const item of done) {
      const gate = completion(db,item);
      if (gate.canComplete) continue;
      setState(db,actor,item,'in_progress','automatically_reopened',{blockers:gate.blockers});
      if (item.type === 'task' && item.id !== alreadyInvalidated) invalidateWork(db,actor,project,item.id,false);
      changed = true;
    }
  } while (changed);
}

export function transitionWork(db,actor,item,action) {
  if (action === 'complete') {
    const gate = completion(db,item);
    if (gate.completionMode === 'derived') gate.blockers.push({code:'derived_state',itemId:item.id,message:'Completion follows child items automatically.'});
    if (gate.blockers.length) return { blocked:true,itemId:item.id,...gate,canComplete:false };
    if (item.state !== 'done') setState(db,actor,item,'done','completed');
  } else {
    requireThat(['reopen','implementation_changed'].includes(action),400,'Invalid transition');
    requireThat(!['part','package'].includes(item.type),400,'Change its child items to change rollup state');
    requireThat(action !== 'implementation_changed' || gated.has(item.type),400,'Select a Task or Feature');
    requireThat(action !== 'reopen' || item.state === 'done',409,'Item is already open');
    if (gated.has(item.type)) invalidateWork(db,actor,item.projectId,item.id);
    if (item.state === 'done') {
      const current = db.prepare('SELECT * FROM active_work WHERE projectId=? AND id=?').get(item.projectId,item.id);
      setState(db,actor,current,'in_progress','reopened');
    }
  }
  reconcileCompletion(db,actor,item.projectId);
  const current = db.prepare('SELECT * FROM active_work WHERE projectId=? AND id=?').get(item.projectId,item.id);
  return { ...current, completion:completion(db,current) };
}
