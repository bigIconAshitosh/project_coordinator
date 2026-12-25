import { randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from './auth.js';
import { fields, requireThat, string } from './http.js';
import { listCredentials } from './credentials.js';

export function userType(type) {
  requireThat(['human','ai','service_account'].includes(type),400,'Select a user type');
  return type;
}

function description(value) {
  return value == null || value === '' ? null : string(value,2000,'description').trim();
}

export function profile(db,body,requestId=null) {
  fields(body,['username','displayName','description','user_type']);
  const username = string(body.username,128,'username').trim();
  const displayName = string(body.displayName,128,'displayName').trim();
  const user_type = userType(body.user_type);
  requireThat(/^[a-zA-Z0-9][a-zA-Z0-9_. -]*$/.test(username) && username.toLowerCase() !== 'owner',
    400,'Choose a username starting with a letter or digit using letters, digits, spaces, dots, underscores or hyphens');
  const taken = db.prepare(`SELECT 1 FROM users WHERE username=?
    UNION ALL SELECT 1 FROM registration_requests WHERE username=? AND id IS NOT ?
    AND status IN ('pending','approved') AND deadline>? LIMIT 1`).get(username,username,requestId,Date.now());
  requireThat(!taken,409,'Username already in use');
  return {username,displayName,user_type,description:description(body.description)};
}

// Called within the direct creation or invitation claim transaction.
export function registerUser(db,body,requestId=null) {
  const data = profile(db,body,requestId);
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const credentialId = randomUUID();
  const createdAt = Date.now();
  db.prepare('INSERT INTO users(id,username,displayName,user_type,description,createdAt) VALUES(?,?,?,?,?,?)')
    .run(id,data.username,data.displayName,data.user_type,data.description,createdAt);
  db.prepare('INSERT INTO user_credentials(id,userId,environmentLabel,verifier,issuedAt) VALUES(?,?,?,?,?)')
    .run(credentialId,id,'Original credential',hashToken(token),createdAt);
  return {id,...data,createdAt,credentialId,token};
}

export function listUsers(db,query) {
  const search = (query.get('search') ?? '').trim().toLowerCase();
  const type = query.get('user_type');
  if (type !== null) userType(type);
  const status = query.get('status');
  requireThat([null,'active','revoked'].includes(status),400,'Invalid status');
  return db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM memberships m WHERE m.userId=u.id) AS projectCount
    FROM users u WHERE (? IS NULL OR u.user_type=?) AND (? IS NULL OR u.revoked=?)
    AND (instr(lower(u.username),?) OR instr(lower(u.displayName),?))
    ORDER BY u.displayName COLLATE NOCASE,u.id`)
    .all(type,type,status,+(status==='revoked'),search,search);
}

function membershipsFor(db,id) {
  return db.prepare(`SELECT m.projectId,p.name AS projectName,a.roleId,r.name AS roleName
    FROM memberships m JOIN projects p ON p.id=m.projectId
    LEFT JOIN assignments a USING(projectId,userId) LEFT JOIN roles r ON r.id=a.roleId
    WHERE m.userId=? ORDER BY p.name`).all(id);
}

export function myProfile(db,actor) {
  if (actor.owner) return {id:actor.id,category:'owner',displayName:'Application Owner',memberships:[]};
  const user = db.prepare('SELECT id,username,displayName,user_type,description FROM users WHERE id=? AND revoked=0').get(actor.id);
  requireThat(user,404,'User unavailable');
  return {...user,category:'user',memberships:membershipsFor(db,actor.id)};
}

export function userDetails(db,id) {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  requireThat(user,404,'User unavailable');
  return {...user,memberships:membershipsFor(db,id),credentials:listCredentials(db,id)};
}

export function updateUser(db,id,body) {
  fields(body,['displayName','description']);
  const user = userDetails(db,id);
  const name = body.displayName === undefined ? user.displayName : string(body.displayName,128,'displayName').trim();
  const details = body.description === undefined ? user.description : description(body.description);
  db.prepare('UPDATE users SET displayName=?,description=? WHERE id=?').run(name,details,id);
  return userDetails(db,id);
}
