import { randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from './auth.js';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';

export async function credentialLink(db, userId, origin, body) {
  fields(body, ['environmentLabel']);
  const environmentLabel = string(body.environmentLabel, 100, 'environment label').trim();
  requireThat(await db.get('SELECT 1 FROM users WHERE id=? AND revoked=0', userId), 404, 'user unavailable');
  const secret = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + 15 * 60 * 1000;
  await db.run(
    'INSERT INTO credential_links(verifier,"userId","environmentLabel","expiresAt") VALUES(?,?,?,?)',
    hashToken(secret), userId, environmentLabel, expiresAt
  );
  return { url: origin + '/api/v1/credential-claims/' + secret, expiresAt };
}

export async function claimCredential(db, secret, body) {
  fields(body, []);
  return atomic(db, async () => {
    const now = Date.now();
    const link = await db.get(
      `SELECT l."userId",l."environmentLabel",a.username,a."displayName",a.user_type
       FROM credential_links l
       JOIN users a ON a.id=l."userId"
       WHERE l.verifier=? AND l."consumedAt" IS NULL AND l."expiresAt">? AND a.revoked=0`,
      hashToken(secret), now
    );
    requireThat(link, 404, 'Credential link unavailable');
    const credentialId = randomUUID();
    const token = randomBytes(32).toString('base64url');
    await db.run(
      'INSERT INTO user_credentials(id,"userId","environmentLabel",verifier,"issuedAt") VALUES(?,?,?,?,?)',
      credentialId, link.userId, link.environmentLabel, hashToken(token), now
    );
    await db.run('UPDATE credential_links SET "consumedAt"=? WHERE verifier=?', now, hashToken(secret));
    return {
      id: link.userId,
      credentialId,
      username: link.username,
      displayName: link.displayName,
      user_type: link.user_type,
      environmentLabel: link.environmentLabel,
      token
    };
  });
}

export async function listCredentials(db, userId) {
  requireThat(await db.get('SELECT 1 FROM users WHERE id=?', userId), 404, 'user unavailable');
  return db.all(
    'SELECT id,"environmentLabel","issuedAt","revokedAt" FROM user_credentials WHERE "userId"=? ORDER BY "issuedAt" DESC,id',
    userId
  );
}

export async function revokeCredential(db, userId, id) {
  const result = await db.run(
    'UPDATE user_credentials SET "revokedAt"=COALESCE("revokedAt",?) WHERE id=? AND "userId"=?',
    Date.now(), id, userId
  );
  requireThat(result.changes, 404, 'Credential unavailable');
  return { id, revoked: true };
}
