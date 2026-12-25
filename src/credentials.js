import { randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from './auth.js';
import { atomic } from './db.js';
import { fields, requireThat, string } from './http.js';

export function credentialLink(db, userId, origin, body) {
  fields(body, ['environmentLabel']);
  const environmentLabel = string(body.environmentLabel, 100, 'environment label').trim();
  requireThat(db.prepare('SELECT 1 FROM users WHERE id=? AND revoked=0').get(userId), 404, 'user unavailable');
  const secret = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + 15 * 60 * 1000;
  db.prepare('INSERT INTO credential_links(verifier,userId,environmentLabel,expiresAt) VALUES(?,?,?,?)')
    .run(hashToken(secret), userId, environmentLabel, expiresAt);
  return { url: origin + '/api/v1/credential-claims/' + secret, expiresAt };
}

export function claimCredential(db, secret, body) {
  fields(body, []);
  return atomic(db, () => {
    const now = Date.now();
    const link = db.prepare(`
      SELECT l.userId,l.environmentLabel,a.username,a.displayName,a.user_type FROM credential_links l
      JOIN users a ON a.id=l.userId
      WHERE l.verifier=? AND l.consumedAt IS NULL AND l.expiresAt>? AND a.revoked=0
    `).get(hashToken(secret), now);
    requireThat(link, 404, 'Credential link unavailable');
    const credentialId = randomUUID();
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO user_credentials(id,userId,environmentLabel,verifier,issuedAt) VALUES(?,?,?,?,?)')
      .run(credentialId, link.userId, link.environmentLabel, hashToken(token), now);
    db.prepare('UPDATE credential_links SET consumedAt=? WHERE verifier=?').run(now, hashToken(secret));
    return { id: link.userId, credentialId, username: link.username, displayName: link.displayName, user_type: link.user_type, environmentLabel: link.environmentLabel, token };
  });
}

export function listCredentials(db, userId) {
  requireThat(db.prepare('SELECT 1 FROM users WHERE id=?').get(userId), 404, 'user unavailable');
  return db.prepare('SELECT id,environmentLabel,issuedAt,revokedAt FROM user_credentials WHERE userId=? ORDER BY issuedAt DESC,id').all(userId);
}

export function revokeCredential(db, userId, id) {
  const result = db.prepare('UPDATE user_credentials SET revokedAt=COALESCE(revokedAt,?) WHERE id=? AND userId=?')
    .run(Date.now(), id, userId);
  requireThat(result.changes, 404, 'Credential unavailable');
  return { id, revoked: true };
}
