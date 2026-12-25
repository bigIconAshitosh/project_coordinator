import { randomUUID } from 'node:crypto';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { getWork } from './work-items.js';

export const kinds = ['requirement','specification','plan','change'];
const readSql = `SELECT r.projectId,r.id,r.kind,r.revision,r.approvedRevision,r.status,v.title,v.body,v.criteria FROM active_records r
  JOIN project_record_versions v USING(projectId,id,revision)`;
const decode = row => ({ ...row, criteria: JSON.parse(row.criteria) });

export function getRecord(db, projectId, id) {
  const row = db.prepare(readSql + ' WHERE r.projectId=? AND r.id=?').get(projectId,id);
  requireThat(row,404,'Record unavailable');
  return decode(row);
}

export function saveRecord(db, actor, projectId, id, body) {
  fields(body, id ? ['title','body','criteria','revision'] : ['kind','title','body','criteria']);
  const title = string(body.title,160,'title').trim();
  const content = string(body.body,32000,'body');
  return atomic(db, () => {
    const old = id ? getRecord(db,projectId,id) : null;
    if (old) requireThat(old.revision === body.revision,409,'Record changed. Reload it first');
    const kind = old?.kind ?? body.kind;
    requireThat(kinds.includes(kind),400,'Invalid record type');
    const criteria = body.criteria ?? [];
    requireThat(Array.isArray(criteria) && criteria.length <= 50 && (kind === 'requirement' || !criteria.length),400,'Invalid criteria');
    const allowed = new Set(old?.criteria.map(criterion => criterion.id) ?? []);
    const seen = new Set();
    const normalized = criteria.map(criterion => {
      requireThat(criterion && typeof criterion === 'object' && !Array.isArray(criterion),400,'Invalid criterion');
      fields(criterion,['id','text']);
      const criterionId = criterion.id ?? randomUUID();
      requireThat((criterion.id === undefined || allowed.has(criterionId)) && !seen.has(criterionId),400,'Invalid criterion ID');
      seen.add(criterionId);
      return { id: criterionId, text: string(criterion.text,2000,'criterion') };
    });
    const recordId = id ?? 'REC-' + randomUUID();
    const revision = old ? old.revision + 1 : 1;
    if (old) db.prepare("UPDATE project_records SET revision=?,status='draft' WHERE projectId=? AND id=?").run(revision,projectId,id);
    else db.prepare("INSERT INTO project_records VALUES(?,?,?,?,NULL,'draft')").run(projectId,recordId,kind,revision);
    db.prepare('INSERT INTO project_record_versions VALUES(?,?,?,?,?,?,?,?)').run(projectId,recordId,revision,title,content,JSON.stringify(normalized),actor.id,Date.now());
    return getRecord(db,projectId,recordId);
  });
}

export function decideRecord(db, actor, projectId, id, body) {
  fields(body,['decision','revision']);
  requireThat(['approved','rejected'].includes(body.decision),400,'Invalid decision');
  return atomic(db, () => {
    const record = getRecord(db,projectId,id);
    requireThat(record.revision === body.revision && record.status === 'draft',409,'Revision already decided or changed');
    db.prepare('INSERT INTO project_record_decisions VALUES(?,?,?,?,?,?)').run(projectId,id,record.revision,body.decision,actor.id,Date.now());
    db.prepare('UPDATE project_records SET status=?,approvedRevision=? WHERE projectId=? AND id=?')
      .run(body.decision,body.decision === 'approved' ? record.revision : record.approvedRevision,projectId,id);
    return getRecord(db,projectId,id);
  });
}

function page(query) {
  const after = Number(query.get('after') ?? 0);
  const limit = Number(query.get('limit') ?? 30);
  requireThat(Number.isSafeInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 100,400,'Invalid paging');
  return { after, limit };
}

export function records(db, projectId, query) {
  const { after, limit } = page(query);
  const filters = ['q','kind','status','after','limit'];
  requireThat([...query.keys()].every(key => filters.includes(key) && query.getAll(key).length === 1),400,'Invalid record query');
  const where = ['r.projectId=?'];
  const params = [projectId];
  for (const [key, allowed] of [['kind',kinds], ['status',['draft','approved','rejected']]]) {
    if (!query.has(key)) continue;
    requireThat(allowed.includes(query.get(key)),400,'Invalid record ' + key);
    where.push('r.' + key + '=?');
    params.push(query.get(key));
  }
  if (query.has('q')) {
    const q = string(query.get('q'),160,'search').trim();
    where.push('(instr(lower(v.title),lower(?))>0 OR instr(lower(r.id),lower(?))>0)');
    params.push(q,q);
  }
  const sql = readSql + ' WHERE ' + where.join(' AND ');
  const total = db.prepare('SELECT count(*) FROM (' + sql + ')').get(...params)['count(*)'];
  const matches = db.prepare(sql.replace('SELECT ','SELECT r.recordCursor AS cursor,') +
    ' AND r.recordCursor>? ORDER BY r.recordCursor LIMIT ?').all(...params,after,limit+1);
  const pageRows = matches.slice(0,limit);
  const projectTotal = where.length === 1 ? total :
    db.prepare('SELECT count(*) AS n FROM active_records WHERE projectId=?').get(projectId).n;
  return { total, projectTotal, items: pageRows.map(({ cursor, ...row }) => decode(row)), nextAfter: matches.length > limit ? pageRows.at(-1).cursor : null };
}

export function recordHistory(db, projectId, id, query) {
  getRecord(db,projectId,id);
  return revisionHistory(db,projectId,id,query);
}

export function revisionHistory(db,projectId,id,query) {
  const { after, limit } = page(query);
  const rows = db.prepare(`SELECT v.*,d.decision,d.actorId AS decidedBy FROM project_record_versions v
    LEFT JOIN project_record_decisions d USING(projectId,id,revision)
    WHERE v.projectId=? AND v.id=? AND v.revision>? ORDER BY v.revision LIMIT ?`).all(projectId,id,after,limit+1);
  const items = rows.slice(0,limit).map(decode);
  return { items, nextAfter: rows.length > limit ? items.at(-1).revision : null };
}

function node(db, projectId, id) {
  return id.startsWith('REC-') ? getRecord(db,projectId,id) : getWork(db,projectId,id);
}

export function createTrace(db, projectId, sourceId, body) {
  fields(body,['targetId','kind']);
  const targetId = string(body.targetId,80,'targetId');
  return atomic(db, () => {
    const source = node(db,projectId,sourceId);
    const target = node(db,projectId,targetId);
    const from = source.kind ?? source.type;
    const to = target.kind ?? target.type;
    const kind = body.kind;
    const allowed = (kind === 'implements' && from === 'feature' && to === 'requirement') ||
      (kind === 'details' && from === 'specification' && to === 'requirement') ||
      (kind === 'plans' && from === 'plan' && to === 'feature') ||
      (kind === 'affects' && from === 'change');
    requireThat(sourceId !== targetId && allowed,400,'Invalid trace relationship');
    db.prepare('INSERT INTO project_trace(projectId,sourceId,sourceRevision,targetId,targetRevision,kind) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING')
      .run(projectId,sourceId,source.revision,targetId,target.revision,kind);
    return { sourceId,sourceRevision:source.revision,targetId,targetRevision:target.revision,kind };
  });
}

export function traces(db, projectId, id, query) {
  node(db,projectId,id);
  const { after, limit } = page(query);
  const rows = db.prepare('SELECT sequence,sourceId,sourceRevision,targetId,targetRevision,kind FROM project_trace WHERE projectId=? AND (sourceId=? OR targetId=?) AND sequence>? ORDER BY sequence LIMIT ?')
    .all(projectId,id,id,after,limit+1);
  const items = rows.slice(0,limit);
  return { items, nextAfter: rows.length > limit ? items.at(-1).sequence : null };
}
