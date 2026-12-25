import { randomUUID } from 'node:crypto';
import { fields, requireThat, string } from './http.js';

export function createRole(db, body) {
  fields(body, ['name', 'tag', 'description', 'responsibilitiesMarkdown']);
  const name = string(body.name, 128, 'name').trim();
  const tag = string(body.tag, 80, 'tag').trim().toLowerCase();
  requireThat(/^[a-z0-9][a-z0-9-]*$/.test(tag), 400, 'Invalid tag');
  const description = string(body.description, 4000, 'description');
  const responsibilitiesMarkdown = string(body.responsibilitiesMarkdown, 1024 * 1024, 'responsibilitiesMarkdown');
  const id = randomUUID();
  db.prepare('INSERT INTO roles VALUES(?,?,?,?,?)').run(id, name, tag, description, responsibilitiesMarkdown);
  return { id, name, tag, description, responsibilitiesMarkdown };
}

export function findRole(db, query) {
  const keys = [...query.keys()];
  requireThat(keys.length === 1 && ['name', 'tag'].includes(keys[0]), 400, 'Specify one name or tag');
  const field = keys[0];
  const value = string(query.get(field), 128, field).trim();
  const role = db.prepare('SELECT * FROM roles WHERE ' + field + '=?').get(value);
  requireThat(role, 404, 'Role unavailable');
  return role;
}

export function assign(db, projectId, userId, body) {
  fields(body, ['roleId']);
  const roleId = string(body.roleId, 64, 'roleId');
  requireThat(db.prepare('SELECT 1 FROM memberships WHERE projectId=? AND userId=?').get(projectId, userId) &&
    db.prepare('SELECT id FROM users WHERE id=? AND revoked=0').get(userId) &&
    db.prepare('SELECT id FROM roles WHERE id=?').get(roleId), 404, 'Project, user or role unavailable');
  db.prepare('INSERT INTO assignments VALUES(?,?,?) ON CONFLICT(projectId,userId) DO UPDATE SET roleId=excluded.roleId').run(projectId, userId, roleId);
  return { projectId, userId, roleId };
}

export function projectRoles(db, projectId) {
  return db.prepare(`
    SELECT r.id,r.tag,r.name,r.description,COUNT(*) AS activeParticipantCount
    FROM assignments a
    JOIN memberships m USING(projectId,userId)
    JOIN users ON users.id=a.userId AND users.revoked=0
    JOIN roles r ON r.id=a.roleId
    WHERE a.projectId=?
    GROUP BY r.id
    ORDER BY r.name,r.id
  `).all(projectId);
}

export function roleCatalog(db) {
  return db.prepare('SELECT id,name,tag FROM roles ORDER BY name COLLATE NOCASE,id').all();
}
