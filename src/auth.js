import { createHash, timingSafeEqual } from 'node:crypto';
import { requireThat } from './http.js';

const digest = value => createHash('sha256').update(value).digest();
export const hashToken = value => digest(value).toString('hex');

export async function authenticate(db, header, ownerToken) {
  const token = /^Bearer ([A-Za-z0-9_-]{43,128})$/i.exec(header ?? '')?.[1];
  requireThat(token, 401, 'Invalid credentials');
  const verifier = digest(token);
  if (timingSafeEqual(verifier, digest(ownerToken))) return { id: 'owner', owner: true };
  const user = await db.get(
    'SELECT a.id,a.username,a."displayName",a.user_type FROM user_credentials c JOIN users a ON a.id=c."userId" WHERE c.verifier=? AND c."revokedAt" IS NULL AND a.revoked=0',
    verifier.toString('hex')
  );
  requireThat(user, 401, 'Invalid credentials');
  return user;
}

export function ownerOnly(actor) {
  requireThat(actor.owner, 403, 'Owner access required');
}
