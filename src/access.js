import { randomUUID } from 'node:crypto';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { projectAccess } from './projects.js';
import { assign } from './roles.js';

export async function grant(db, projectId, userId) {
  requireThat(
    await db.get('SELECT 1 FROM projects WHERE id=?', projectId) &&
    await db.get('SELECT 1 FROM users WHERE id=? AND revoked=0', userId),
    404,
    'Project or user unavailable'
  );
  await db.run('INSERT INTO memberships("projectId","userId") VALUES(?,?) ON CONFLICT DO NOTHING', projectId, userId);
  return { projectId, userId };
}

export async function removeAccess(db, projectId, userId) {
  return atomic(db, async () => {
    await db.run('DELETE FROM assignments WHERE "projectId"=? AND "userId"=?', projectId, userId);
    await db.run('DELETE FROM memberships WHERE "projectId"=? AND "userId"=?', projectId, userId);
    await db.run(`UPDATE access_requests SET status='superseded' WHERE "projectId"=? AND "userId"=? AND status='pending'`, projectId, userId);
    return { projectId, userId, removed: true };
  });
}

export async function revokeUser(db, id) {
  return atomic(db, async () => {
    requireThat((await db.run('UPDATE users SET revoked=1 WHERE id=?', id)).changes, 404, 'user unavailable');
    await db.run(`UPDATE access_requests SET status='superseded' WHERE "userId"=? AND status='pending'`, id);
    return { id, revoked: true };
  });
}

export async function resolvePending(db, projectId, userId, kind, roleId = null) {
  await db.run(
    `UPDATE access_requests SET status=CASE WHEN "roleId" IS NOT DISTINCT FROM ? THEN 'approved' ELSE 'superseded' END WHERE "projectId"=? AND "userId"=? AND kind=? AND status='pending'`,
    roleId, projectId, userId, kind
  );
}

export async function requestAccess(db, actor, body) {
  requireThat(!actor.owner, 403, 'User identity required');
  const { kind } = body;
  requireThat(kind === 'project' || kind === 'role', 400, 'Invalid request kind');
  fields(body, kind === 'role' ? ['kind', 'projectId', 'roleTag'] : ['kind', 'projectId']);
  const projectId = string(body.projectId, 64, 'projectId');
  let roleId = null;
  if (kind === 'role') {
    await projectAccess(db, actor, projectId);
    const role = await db.get('SELECT id FROM roles WHERE LOWER(tag)=LOWER(?)', string(body.roleTag, 80, 'roleTag').trim());
    requireThat(role, 404, 'Role unavailable');
    roleId = role.id;
  } else {
    requireThat(await db.get('SELECT 1 FROM projects WHERE id=?', projectId), 404, 'Project unavailable');
    requireThat(!(await db.get('SELECT 1 FROM memberships WHERE "projectId"=? AND "userId"=?', projectId, actor.id)), 409, 'Project access already granted');
  }
  const pending = await db.get(
    `SELECT * FROM access_requests WHERE "projectId"=? AND "userId"=? AND kind=? AND status='pending'`,
    projectId, actor.id, kind
  );
  if (pending) {
    requireThat(pending.roleId === roleId, 409, 'Another request is pending');
    return { created: false, request: pending };
  }
  const request = await db.get(
    'INSERT INTO access_requests(id,"projectId","userId",kind,"roleId") VALUES(?,?,?,?,?) RETURNING *',
    randomUUID(), projectId, actor.id, kind, roleId
  );
  return { created: true, request };
}

export async function requests(db, actor, query) {
  const after = Number(query.get('after') ?? 0);
  const status = query.get('status') ?? null;
  requireThat(Number.isSafeInteger(after) && after >= 0 && (status === null || ['pending', 'approved', 'rejected', 'superseded'].includes(status)), 400, 'Invalid request filter');
  const rows = await db.all(
    `SELECT q.*, a."displayName" AS "userName", r.tag AS "roleTag"
     FROM access_requests q
     JOIN users a ON a.id=q."userId"
     LEFT JOIN roles r ON r.id=q."roleId"
     WHERE (?::boolean OR q."userId"=?) AND (?::text IS NULL OR q.status=?) AND q.sequence>?
     ORDER BY q.sequence LIMIT 51`,
    Boolean(actor.owner), actor.id, status, status, after
  );
  const page = rows.slice(0, 50);
  return { requests: page, nextAfter: rows.length > 50 ? page.at(-1).sequence : null };
}

export async function decide(db, id, body) {
  fields(body, ['decision']);
  const { decision } = body;
  requireThat(decision === 'approved' || decision === 'rejected', 400, 'Invalid decision');
  return atomic(db, async () => {
    const request = await db.get('SELECT * FROM access_requests WHERE id=?', id);
    requireThat(request, 404, 'Request unavailable');
    if (request.status !== 'pending') {
      requireThat(request.status === decision, 409, 'Request already resolved');
      return request;
    }
    if (decision === 'approved') {
      if (request.kind === 'project') await grant(db, request.projectId, request.userId);
      else await assign(db, request.projectId, request.userId, { roleId: request.roleId });
    }
    return db.get('UPDATE access_requests SET status=? WHERE id=? RETURNING *', decision, id);
  });
}
