import { randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { fields, requireThat, string } from './http.js';

function normalizeLocation(input) {
  if (/^[A-Za-z]:[\\/]/.test(input)) return win32.normalize(input);
  if (input.startsWith('/')) return posix.normalize(input);
  try {
    const parsed = new URL(input);
    if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
      return parsed.href;
    }
  } catch { /* fall through to validation error */ }
  return null;
}

export async function createProject(db, body) {
  fields(body, ['name', 'location']);
  const name = string(body.name, 128, 'name').trim();
  const input = string(body.location, 2048, 'location').trim();
  const location = normalizeLocation(input);
  requireThat(location !== null, 400, 'Expected an absolute path or HTTP(S) URL');
  const id = randomUUID();
  await db.run('INSERT INTO projects(id,name,location) VALUES(?,?,?)', id, name, location);
  return { id, name, location };
}

export async function projectAccess(db, actor, projectId) {
  const project = await db.get('SELECT id FROM projects WHERE id=?', projectId);
  requireThat(project, 404, 'Project unavailable');
  if (actor.owner) return null;
  const membership = await db.get(
    `SELECT a."roleId" FROM memberships m
     LEFT JOIN assignments a ON a."projectId"=m."projectId" AND a."userId"=m."userId"
     WHERE m."projectId"=? AND m."userId"=?`,
    projectId, actor.id
  );
  requireThat(membership, 404, 'Project unavailable');
  return membership.roleId;
}

// Owner directory reads use actual memberships, excluding revoked identities.
const memberSource = ` FROM memberships m JOIN users u ON u.id=m."userId" AND u.revoked=0
  LEFT JOIN assignments a ON a."projectId"=m."projectId" AND a."userId"=m."userId"
  LEFT JOIN roles r ON r.id=a."roleId" WHERE m."projectId"=?`;

export async function projectMembers(db, actor, projectId) {
  await projectAccess(db, actor, projectId);
  return db.all(
    `SELECT u.id,u.username,u."displayName",u.user_type,
      r.id AS "roleId",r.name AS "roleName",r.tag AS "roleTag"` + memberSource +
    ' ORDER BY LOWER(u."displayName"),u.id',
    projectId
  );
}

export async function projectSummary(db, actor, projectId) {
  await projectAccess(db, actor, projectId);
  return db.get(
    `SELECT COUNT(*)::int AS "memberCount", COUNT(DISTINCT r.id)::int AS "roleCount",
      (SELECT COUNT(*)::int FROM active_records WHERE "projectId"=? AND kind='requirement') AS "requirementCount"` +
    memberSource,
    projectId, projectId
  );
}
