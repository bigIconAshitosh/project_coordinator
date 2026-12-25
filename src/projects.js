import { randomUUID } from 'node:crypto';
import { win32 } from 'node:path';
import { fields, requireThat, string } from './http.js';

export function createProject(db, body) {
  fields(body, ['name', 'location']);
  const name = string(body.name, 128, 'name').trim();
  const input = string(body.location, 2048, 'location').trim();
  requireThat(/^[A-Za-z]:[\\/]/.test(input), 400, 'Expected an absolute local Windows path');
  const location = win32.normalize(input);
  const id = randomUUID();
  db.prepare('INSERT INTO projects VALUES(?,?,?)').run(id, name, location);
  return { id, name, location };
}

export function projectAccess(db, actor, projectId) {
  const project = db.prepare('SELECT id FROM projects WHERE id=?').get(projectId);
  requireThat(project, 404, 'Project unavailable');
  if (actor.owner) return null;
  const membership = db.prepare('SELECT a.roleId FROM memberships m LEFT JOIN assignments a USING(projectId,userId) WHERE m.projectId=? AND m.userId=?').get(projectId, actor.id);
  requireThat(membership, 404, 'Project unavailable');
  return membership.roleId;
}

// Owner directory reads use actual memberships, excluding revoked identities.
const memberSource = ` FROM memberships m JOIN users u ON u.id=m.userId AND u.revoked=0
  LEFT JOIN assignments a ON a.projectId=m.projectId AND a.userId=m.userId
  LEFT JOIN roles r ON r.id=a.roleId WHERE m.projectId=?`;

export function projectMembers(db, actor, projectId) {
  projectAccess(db,actor,projectId);
  return db.prepare(`SELECT u.id,u.username,u.displayName,u.user_type,
    r.id AS roleId,r.name AS roleName,r.tag AS roleTag` + memberSource +
    ' ORDER BY u.displayName COLLATE NOCASE,u.id').all(projectId);
}

export function projectSummary(db, actor, projectId) {
  projectAccess(db,actor,projectId);
  return db.prepare(`SELECT COUNT(*) AS memberCount,COUNT(DISTINCT r.id) AS roleCount,
    (SELECT COUNT(*) FROM active_records WHERE projectId=? AND kind='requirement') AS requirementCount`
    + memberSource).get(projectId,projectId);
}
