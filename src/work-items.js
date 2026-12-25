import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { completion, invalidateWork, reconcileCompletion, workActivity } from './completion.js';

const prefixes = { package: 'WP', feature: 'FEAT', part: 'PART', task: 'TASK', bug: 'BUG', issue: 'ISSUE' };
const parentTypes = { package: [], feature: ['package'], part: ['feature'], task: ['part'], bug: ['feature', 'part', 'task'], issue: ['feature', 'part', 'task'] };
const states = ['backlog', 'ready', 'in_progress', 'in_review'];

export async function getWork(db, projectId, id) {
  const row = await db.get('SELECT * FROM active_work WHERE "projectId"=? AND id=?', projectId, id);
  requireThat(row, 404, 'Work item unavailable');
  return row;
}

async function validate(db, item, checkAssignee) {
  requireThat(Object.hasOwn(prefixes, item.type), 400, 'Invalid work item type');
  item.title = string(item.title, 160, 'title').trim();
  item.description = string(item.description, 16000, 'description').trim();
  if (checkAssignee) {
    requireThat(
      item.assigneeId === 'owner' || (
        typeof item.assigneeId === 'string' &&
        await db.get('SELECT 1 FROM memberships m JOIN users a ON a.id=m."userId" WHERE m."projectId"=? AND m."userId"=? AND a.revoked=0',
          item.projectId, item.assigneeId)
      ),
      400,
      'Choose an active project assignee'
    );
  }
  requireThat(states.includes(item.state) || item.state === 'done', 400, 'Invalid state');
  if (item.blocker !== null) item.blocker = string(item.blocker, 1000, 'blocker').trim();
  if (item.parentId === null) {
    requireThat(!['part', 'task'].includes(item.type), 400, 'This item requires a parent');
  } else {
    string(item.parentId, 64, 'parentId');
    const parent = await getWork(db, item.projectId, item.parentId);
    requireThat(parentTypes[item.type].includes(parent.type), 400, 'Invalid parent type');
  }
}

async function record(db, actor, item) {
  await db.run(
    'INSERT INTO work_activity("projectId","workId","actorId",revision,"recordedAt",snapshot) VALUES(?,?,?,?,?,?)',
    item.projectId, item.id, actor.id, item.revision, Date.now(), JSON.stringify(item)
  );
}

const editable = ['title', 'description', 'parentId', 'assigneeId', 'state', 'blocker'];

export async function createWork(db, actor, projectId, body) {
  fields(body, [...editable, 'type']);
  return atomic(db, async () => {
    const item = { parentId: null, blocker: null, state: 'backlog', ...body, projectId, revision: 1 };
    await validate(db, item, true);
    const { number } = await db.get('SELECT COALESCE(MAX(number),0)+1 AS number FROM work_items WHERE "projectId"=?', projectId);
    const id = prefixes[item.type] + '-' + number;
    requireThat(item.state !== 'done', 400, 'Use the completion action after creating the item');
    const row = await db.get(
      'INSERT INTO work_items("projectId",id,number,type,title,description,"parentId","assigneeId",state,blocker,revision) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING *',
      projectId, id, number, item.type, item.title, item.description, item.parentId, item.assigneeId, item.state, item.blocker, 1
    );
    await record(db, actor, row);
    if (['task', 'part'].includes(row.type)) await invalidateWork(db, actor, projectId, row.id, false);
    await reconcileCompletion(db, actor, projectId);
    return getWork(db, projectId, id);
  });
}

export async function updateWork(db, actor, projectId, id, body) {
  fields(body, [...editable, 'revision']);
  return atomic(db, async () => {
    const current = await getWork(db, projectId, id);
    requireThat(body.revision === current.revision, 409, 'Work item changed. Fetch its latest revision');
    const item = { ...current, ...body };
    await validate(db, item, item.assigneeId !== current.assigneeId);
    requireThat(item.state === current.state || (item.state !== 'done' && current.state !== 'done'), 400, 'Use the complete or reopen action');
    const row = await db.get(
      'UPDATE work_items SET title=?,description=?,"parentId"=?,"assigneeId"=?,state=?,blocker=?,revision=revision+1 WHERE "projectId"=? AND id=? RETURNING *',
      item.title, item.description, item.parentId, item.assigneeId, item.state, item.blocker, projectId, id
    );
    await record(db, actor, row);
    const moved = item.parentId !== current.parentId;
    const material = item.description !== current.description || moved;
    if (material) {
      await invalidateWork(db, actor, projectId, id);
      if (moved && ['task', 'part'].includes(item.type)) {
        await invalidateWork(db, actor, projectId, current.parentId, true);
      }
    }
    await reconcileCompletion(db, actor, projectId, material ? id : null);
    return getWork(db, projectId, id);
  });
}

export async function listWork(db, projectId, query) {
  const keys = [...query.keys()];
  requireThat(new Set(keys).size === keys.length && keys.every(key => ['type', 'parentId', 'assigneeId', 'state', 'after', 'limit', 'q'].includes(key)), 400, 'Invalid work item filters');
  const limit = Number(query.get('limit') ?? 30);
  const after = Number(query.get('after') ?? 0);
  requireThat(Number.isInteger(limit) && limit >= 1 && limit <= 100 && Number.isSafeInteger(after) && after >= 0, 400, 'Invalid paging');
  const type = query.get('type');
  const state = query.get('state');
  requireThat((type === null || Object.hasOwn(prefixes, type)) && (state === null || states.includes(state) || state === 'done'), 400, 'Invalid type or state');
  const filters = { type, state, parentId: query.get('parentId'), assigneeId: query.get('assigneeId') };
  const active = Object.entries(filters).filter(([, value]) => value !== null);
  const params = active.map(([, value]) => value);
  let sql = active.map(([key]) => ` AND "${key}"=?`).join('');
  if (query.has('q')) {
    const term = string(query.get('q'), 160, 'search').trim();
    sql += ' AND (strpos(LOWER(title),LOWER(?))>0 OR strpos(LOWER(id),LOWER(?))>0)';
    params.push(term, term);
  }
  const rows = await db.all('SELECT * FROM active_work WHERE "projectId"=? AND number>?' + sql + ' ORDER BY number LIMIT ?',
    projectId, after, ...params, limit + 1);
  const pageRows = rows.slice(0, limit);
  const items = await Promise.all(pageRows.map(async item => ({ ...item, completion: await completion(db, item) })));
  return { items, nextAfter: rows.length > limit ? items.at(-1).number : null };
}

export async function linkWork(db, actor, projectId, sourceId, body) {
  fields(body, ['targetId', 'kind']);
  const targetId = string(body.targetId, 64, 'targetId');
  const { kind } = body;
  requireThat(['depends_on', 'blocks', 'fixes', 'relates_to'].includes(kind) && sourceId !== targetId, 400, 'Invalid work relationship');
  return atomic(db, async () => {
    const source = await getWork(db, projectId, sourceId);
    await getWork(db, projectId, targetId);
    if (kind === 'depends_on' || kind === 'blocks') {
      const [dependent, prerequisite] = kind === 'blocks' ? [targetId, sourceId] : [sourceId, targetId];
      const cycle = await db.get(
        `WITH RECURSIVE edges(from_id, to_id) AS (
           SELECT "sourceId", "targetId" FROM work_links WHERE "projectId"=? AND kind='depends_on'
           UNION ALL
           SELECT "targetId", "sourceId" FROM work_links WHERE "projectId"=? AND kind='blocks'
           UNION ALL
           SELECT "parentId", id FROM active_work WHERE "projectId"=? AND "parentId" IS NOT NULL AND type IN ('task','part','feature')
         ),
         reachable(id) AS (
           SELECT ?::text
           UNION
           SELECT e.to_id FROM edges e JOIN reachable r ON e.from_id=r.id
         ) SELECT 1 FROM reachable WHERE id=?`,
        projectId, projectId, projectId, prerequisite, dependent
      );
      requireThat(!cycle, 409, 'Dependency would create a cycle');
    }
    const result = await db.run('INSERT INTO work_links("projectId","sourceId","targetId",kind) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', projectId, sourceId, targetId, kind);
    if (result.changes) await record(db, actor, { ...source, addedLink: { targetId, kind } });
    await reconcileCompletion(db, actor, projectId);
    return { sourceId, targetId, kind };
  });
}

export async function removeWorkLink(db, actor, projectId, sourceId, body) {
  fields(body, ['targetId', 'kind']);
  const targetId = string(body.targetId, 64, 'targetId');
  const kind = string(body.kind, 32, 'kind');
  return atomic(db, async () => {
    const source = await getWork(db, projectId, sourceId);
    const result = await db.run('DELETE FROM work_links WHERE "projectId"=? AND "sourceId"=? AND "targetId"=? AND kind=?', projectId, sourceId, targetId, kind);
    if (result.changes) await workActivity(db, actor, source, 'link_removed', { targetId, kind });
    await reconcileCompletion(db, actor, projectId);
    return { removed: Boolean(result.changes) };
  });
}
