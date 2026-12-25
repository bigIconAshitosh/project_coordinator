import { randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from './auth.js';
import { profile, registerUser, userType } from './users.js';
import { atomic } from './db.js';
import { fields, requireThat } from './http.js';

const day = 24 * 60 * 60 * 1000;

export async function invite(db, origin, body) {
  fields(body, ['user_type']);
  const type = userType(body.user_type);
  const secret = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + 15 * 60 * 1000;
  await db.run('INSERT INTO invitations(verifier,"expiresAt",user_type) VALUES(?,?,?)', hashToken(secret), expiresAt, type);
  return { url: origin + '/api/v1/registrations/' + secret, expiresAt, user_type: type, method: type === 'human' ? 'GET' : 'POST' };
}

export async function cleanupInvitations(db) {
  return atomic(db, async () => {
    const now = Date.now();
    await db.run(`UPDATE registration_requests SET status='expired' WHERE status IN ('pending','approved') AND deadline<=?`, now);
    await db.run('DELETE FROM invitations WHERE "expiresAt"<=?', now);
  });
}

async function lookup(db, secret) {
  const link = await db.get(
    `SELECT i.user_type,i."expiresAt",i."requestId",r.status,r.username,r."displayName",r.description
     FROM invitations i LEFT JOIN registration_requests r ON i."requestId"=r.id WHERE i.verifier=?`,
    hashToken(secret)
  );
  requireThat(link, 404, 'Invitation unavailable');
  requireThat(link.expiresAt > Date.now(), 410, 'Invitation expired');
  return link;
}

export async function humanStatus(db, secret) {
  const link = await lookup(db, secret);
  requireThat(link.user_type === 'human', 405, 'Use POST for this invitation');
  return link.status ?? 'new';
}

export async function redeem(db, secret, body) {
  fields(body, ['username', 'displayName', 'description', 'action']);
  return atomic(db, async () => {
    const link = await lookup(db, secret);
    const { user_type, requestId } = link;
    if (requestId) {
      if (link.status === 'pending') return [202, { status: 'registered_for_approval', requestId }];
      requireThat(link.status === 'approved', 409, 'Registration unavailable');
      if (user_type === 'human') {
        fields(body, ['action']);
        requireThat(body.action === 'claim', 400, 'Explicit claim required');
      } else fields(body, []);
      const { username, displayName, description } = link;
      const user = await registerUser(db, { username, displayName, description, user_type }, requestId);
      await db.run(`UPDATE registration_requests SET status='claimed',"userId"=? WHERE id=?`, user.id, requestId);
      await db.run('DELETE FROM invitations WHERE "requestId"=?', requestId);
      return [201, { status: 'claimed', requestId, ...user }];
    }
    fields(body, ['username', 'displayName', 'description']);
    const data = await profile(db, { ...body, user_type });
    const id = randomUUID();
    const deadline = Date.now() + day;
    await db.run(
      `INSERT INTO registration_requests(id,username,"displayName",description,user_type,status,deadline)
       VALUES(?,?,?,?,?,'pending',?)`,
      id, data.username, data.displayName, data.description, user_type, deadline
    );
    await db.run('UPDATE invitations SET "requestId"=?,"expiresAt"=? WHERE verifier=?', id, deadline, hashToken(secret));
    return [202, { status: 'registered_for_approval', requestId: id }];
  });
}

export async function registrationRequests(db, query) {
  const after = Number(query.get('after') ?? 0);
  requireThat(Number.isSafeInteger(after) && after >= 0, 400, 'Invalid cursor');
  const scope = query.get('scope') ?? 'pending';
  requireThat(['pending', 'all'].includes(scope), 400, 'Invalid registration scope');
  const rows = await db.all(
    `SELECT * FROM registration_requests WHERE (?::boolean OR (status='pending' AND deadline>?)) AND sequence>? ORDER BY sequence LIMIT 51`,
    scope === 'all', Date.now(), after
  );
  return { requests: rows.slice(0, 50), nextAfter: rows.length > 50 ? rows[49].sequence : null };
}

export async function decideRegistration(db, id, body) {
  fields(body, ['decision']);
  const { decision } = body;
  requireThat(['approved', 'rejected'].includes(decision), 400, 'Invalid decision');
  return atomic(db, async () => {
    const existing = await db.get('SELECT status,deadline FROM registration_requests WHERE id=?', id);
    requireThat(existing, 404, 'Registration unavailable');
    if (existing.status === decision || (existing.status === 'claimed' && decision === 'approved')) return { id, status: existing.status };
    requireThat(existing.status === 'pending', 409, 'Registration already resolved');
    requireThat(existing.deadline > Date.now(), 410, 'Registration request expired');
    const deadline = Date.now() + day;
    await db.run('UPDATE registration_requests SET status=?,deadline=? WHERE id=?', decision, deadline, id);
    if (decision === 'approved') await db.run('UPDATE invitations SET "expiresAt"=? WHERE "requestId"=?', deadline, id);
    else await db.run('DELETE FROM invitations WHERE "requestId"=?', id);
    return { id, status: decision };
  });
}
