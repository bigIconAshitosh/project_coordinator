import { randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from './auth.js';
import { fields, requireThat, string } from './http.js';
import { listCredentials } from './credentials.js';

export function userType(type) {
  requireThat(['human', 'ai', 'service_account'].includes(type), 400, 'Select a user type');
  return type;
}

function description(value) {
  return value == null || value === '' ? null : string(value, 2000, 'description').trim();
}

export async function profile(db, body, requestId = null) {
  fields(body, ['username', 'displayName', 'description', 'user_type']);
  const username = string(body.username, 128, 'username').trim();
  const displayName = string(body.displayName, 128, 'displayName').trim();
  const user_type = userType(body.user_type);
  requireThat(/^[a-zA-Z0-9][a-zA-Z0-9_. -]*$/.test(username) && username.toLowerCase() !== 'owner',
    400, 'Choose a username starting with a letter or digit using letters, digits, spaces, dots, underscores or hyphens');
  const taken = await db.get(
    `SELECT 1 FROM users WHERE LOWER(username)=LOWER(?)
     UNION ALL
     SELECT 1 FROM registration_requests WHERE LOWER(username)=LOWER(?) AND id IS DISTINCT FROM ?::text
       AND status IN ('pending','approved') AND deadline>?
     LIMIT 1`,
    username, username, requestId, Date.now()
  );
  requireThat(!taken, 409, 'Username already in use');
  return { username, displayName, user_type, description: description(body.description) };
}

// Called within the direct creation or invitation claim transaction.
export async function registerUser(db, body, requestId = null) {
  const data = await profile(db, body, requestId);
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const credentialId = randomUUID();
  const createdAt = Date.now();
  await db.run(
    'INSERT INTO users(id,username,"displayName",user_type,description,"createdAt") VALUES(?,?,?,?,?,?)',
    id, data.username, data.displayName, data.user_type, data.description, createdAt
  );
  await db.run(
    'INSERT INTO user_credentials(id,"userId","environmentLabel",verifier,"issuedAt") VALUES(?,?,?,?,?)',
    credentialId, id, 'Original credential', hashToken(token), createdAt
  );
  return { id, ...data, createdAt, credentialId, token };
}

export async function listUsers(db, query) {
  const search = (query.get('search') ?? '').trim().toLowerCase();
  const type = query.get('user_type');
  if (type !== null) userType(type);
  const status = query.get('status');
  requireThat([null, 'active', 'revoked'].includes(status), 400, 'Invalid status');
  return db.all(
    `SELECT u.*, (SELECT COUNT(*)::int FROM memberships m WHERE m."userId"=u.id) AS "projectCount"
     FROM users u
     WHERE (?::text IS NULL OR u.user_type=?) AND (?::text IS NULL OR u.revoked=?)
       AND (strpos(LOWER(u.username), ?) > 0 OR strpos(LOWER(u."displayName"), ?) > 0)
     ORDER BY LOWER(u."displayName"), u.id`,
    type, type, status, +(status === 'revoked'), search, search
  );
}

async function membershipsFor(db, id) {
  return db.all(
    `SELECT m."projectId", p.name AS "projectName", a."roleId", r.name AS "roleName"
     FROM memberships m
     JOIN projects p ON p.id=m."projectId"
     LEFT JOIN assignments a ON a."projectId"=m."projectId" AND a."userId"=m."userId"
     LEFT JOIN roles r ON r.id=a."roleId"
     WHERE m."userId"=? ORDER BY p.name`,
    id
  );
}

export async function myProfile(db, actor) {
  if (actor.owner) return { id: actor.id, category: 'owner', displayName: 'Application Owner', memberships: [] };
  const user = await db.get('SELECT id,username,"displayName",user_type,description FROM users WHERE id=? AND revoked=0', actor.id);
  requireThat(user, 404, 'User unavailable');
  return { ...user, category: 'user', memberships: await membershipsFor(db, actor.id) };
}

export async function userDetails(db, id) {
  const user = await db.get('SELECT * FROM users WHERE id=?', id);
  requireThat(user, 404, 'User unavailable');
  return { ...user, memberships: await membershipsFor(db, id), credentials: await listCredentials(db, id) };
}

export async function updateUser(db, id, body) {
  fields(body, ['displayName', 'description']);
  const user = await userDetails(db, id);
  const name = body.displayName === undefined ? user.displayName : string(body.displayName, 128, 'displayName').trim();
  const details = body.description === undefined ? user.description : description(body.description);
  await db.run('UPDATE users SET "displayName"=?,description=? WHERE id=?', name, details, id);
  return userDetails(db, id);
}
