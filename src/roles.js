import { randomUUID } from 'node:crypto';
import { fields, requireThat, string } from './http.js';

export async function createRole(db, body) {
  fields(body, ['name', 'tag', 'description', 'responsibilitiesMarkdown']);
  const name = string(body.name, 128, 'name').trim();
  const tag = string(body.tag, 80, 'tag').trim().toLowerCase();
  requireThat(/^[a-z0-9][a-z0-9-]*$/.test(tag), 400, 'Invalid tag');
  const description = string(body.description, 4000, 'description');
  const responsibilitiesMarkdown = string(body.responsibilitiesMarkdown, 1024 * 1024, 'responsibilitiesMarkdown');
  const id = randomUUID();
  await db.run(
    'INSERT INTO roles(id,name,tag,description,"responsibilitiesMarkdown") VALUES(?,?,?,?,?)',
    id, name, tag, description, responsibilitiesMarkdown
  );
  return { id, name, tag, description, responsibilitiesMarkdown };
}

export async function findRole(db, query) {
  const keys = [...query.keys()];
  requireThat(keys.length === 1 && ['name', 'tag'].includes(keys[0]), 400, 'Specify one name or tag');
  const field = keys[0];
  const value = string(query.get(field), 128, field).trim();
  const role = await db.get(`SELECT * FROM roles WHERE LOWER(${field})=LOWER(?)`, value);
  requireThat(role, 404, 'Role unavailable');
  return role;
}

export async function assign(db, projectId, userId, body) {
  fields(body, ['roleId']);
  const roleId = string(body.roleId, 64, 'roleId');
  requireThat(
    await db.get('SELECT 1 FROM memberships WHERE "projectId"=? AND "userId"=?', projectId, userId) &&
    await db.get('SELECT id FROM users WHERE id=? AND revoked=0', userId) &&
    await db.get('SELECT id FROM roles WHERE id=?', roleId),
    404,
    'Project, user or role unavailable'
  );
  await db.run(
    'INSERT INTO assignments("projectId","userId","roleId") VALUES(?,?,?) ON CONFLICT("projectId","userId") DO UPDATE SET "roleId"=EXCLUDED."roleId"',
    projectId, userId, roleId
  );
  return { projectId, userId, roleId };
}

export async function projectRoles(db, projectId) {
  return db.all(
    `SELECT r.id,r.tag,r.name,r.description,COUNT(*)::int AS "activeParticipantCount"
     FROM assignments a
     JOIN memberships m ON m."projectId"=a."projectId" AND m."userId"=a."userId"
     JOIN users u ON u.id=a."userId" AND u.revoked=0
     JOIN roles r ON r.id=a."roleId"
     WHERE a."projectId"=?
     GROUP BY r.id
     ORDER BY r.name,r.id`,
    projectId
  );
}

export async function roleCatalog(db) {
  return db.all('SELECT id,name,tag FROM roles ORDER BY LOWER(name),id');
}
