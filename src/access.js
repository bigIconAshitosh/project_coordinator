import { randomUUID } from 'node:crypto';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';
import { projectAccess } from './projects.js';
import { assign } from './roles.js';

export function grant(db, projectId, userId) {
  requireThat(db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId) &&
    db.prepare('SELECT 1 FROM users WHERE id=? AND revoked=0').get(userId), 404, 'Project or user unavailable');
  db.prepare('INSERT INTO memberships VALUES(?,?) ON CONFLICT DO NOTHING').run(projectId, userId);
  return { projectId, userId };
}

export function removeAccess(db, projectId, userId) {
  return atomic(db, () => {
    db.prepare('DELETE FROM assignments WHERE projectId=? AND userId=?').run(projectId, userId);
    db.prepare('DELETE FROM memberships WHERE projectId=? AND userId=?').run(projectId, userId);
    db.prepare("UPDATE access_requests SET status='superseded' WHERE projectId=? AND userId=? AND status='pending'").run(projectId, userId);
    return { projectId, userId, removed: true };
  });
}

export function revokeUser(db, id) {
  return atomic(db, () => {
    requireThat(db.prepare('UPDATE users SET revoked=1 WHERE id=?').run(id).changes, 404, 'user unavailable');
    db.prepare("UPDATE access_requests SET status='superseded' WHERE userId=? AND status='pending'").run(id);
    return { id, revoked: true };
  });
}

export function resolvePending(db, projectId, userId, kind, roleId = null) {
  db.prepare("UPDATE access_requests SET status=CASE WHEN roleId IS ? THEN 'approved' ELSE 'superseded' END WHERE projectId=? AND userId=? AND kind=? AND status='pending'")
    .run(roleId, projectId, userId, kind);
}

export function requestAccess(db, actor, body) {
  requireThat(!actor.owner, 403, 'User identity required');
  const { kind } = body;
  requireThat(kind === 'project' || kind === 'role', 400, 'Invalid request kind');
  fields(body, kind === 'role' ? ['kind','projectId','roleTag'] : ['kind','projectId']);
  const projectId = string(body.projectId, 64, 'projectId');
  let roleId = null;
  if (kind === 'role') {
    projectAccess(db, actor, projectId);
    const role = db.prepare('SELECT id FROM roles WHERE tag=?').get(string(body.roleTag, 80, 'roleTag').trim());
    requireThat(role, 404, 'Role unavailable');
    roleId = role.id;
  } else {
    requireThat(db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId), 404, 'Project unavailable');
    requireThat(!db.prepare('SELECT 1 FROM memberships WHERE projectId=? AND userId=?').get(projectId, actor.id), 409, 'Project access already granted');
  }
  const pending = db.prepare("SELECT * FROM access_requests WHERE projectId=? AND userId=? AND kind=? AND status='pending'").get(projectId, actor.id, kind);
  if (pending) {
    requireThat(pending.roleId === roleId, 409, 'Another request is pending');
    return { created: false, request: pending };
  }
  const request = db.prepare('INSERT INTO access_requests(id,projectId,userId,kind,roleId) VALUES(?,?,?,?,?) RETURNING *')
    .get(randomUUID(), projectId, actor.id, kind, roleId);
  return { created: true, request };
}

export function requests(db, actor, query) {
  const after = Number(query.get('after') ?? 0);
  const status = query.get('status') ?? null;
  requireThat(Number.isSafeInteger(after) && after >= 0 && (status === null || ['pending','approved','rejected','superseded'].includes(status)), 400, 'Invalid request filter');
  const rows = db.prepare('SELECT q.*, a.displayName AS userName, r.tag AS roleTag FROM access_requests q JOIN users a ON a.id=q.userId LEFT JOIN roles r ON r.id=q.roleId WHERE (? OR q.userId=?) AND (? IS NULL OR q.status=?) AND q.sequence>? ORDER BY q.sequence LIMIT 51')
    .all(+Boolean(actor.owner), actor.id, status, status, after);
  const page = rows.slice(0, 50);
  return { requests: page, nextAfter: rows.length > 50 ? page.at(-1).sequence : null };
}

export function decide(db, id, body) {
  fields(body, ['decision']);
  const { decision } = body;
  requireThat(decision === 'approved' || decision === 'rejected', 400, 'Invalid decision');
  return atomic(db, () => {
    const request = db.prepare('SELECT * FROM access_requests WHERE id=?').get(id);
    requireThat(request, 404, 'Request unavailable');
    if (request.status !== 'pending') {
      requireThat(request.status === decision, 409, 'Request already resolved');
      return request;
    }
    if (decision === 'approved') {
      if (request.kind === 'project') grant(db, request.projectId, request.userId);
      else assign(db, request.projectId, request.userId, { roleId: request.roleId });
    }
    return db.prepare('UPDATE access_requests SET status=? WHERE id=? RETURNING *').get(decision, id);
  });
}
