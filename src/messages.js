import { fields, requireThat, string } from './http.js';

const columns = 'id,"projectId",author,"targetRoleId","recipientId","parentId",summary,"evidenceRefs","createdAt"';
const output = row => ({
  ...row,
  delivery: row.recipientId !== null ? 'author' : row.targetRoleId !== null ? 'role' : 'general',
  evidenceRefs: JSON.parse(row.evidenceRefs)
});

async function withDisplayLabels(db, projectId, rows) {
  const people = [...new Set(rows.flatMap(row => [row.author, row.recipientId]).filter(id => id && id !== 'owner'))];
  const roleIds = [...new Set(rows.map(row => row.targetRoleId).filter(Boolean))];
  const placeholders = ids => ids.map(() => '?').join(',');
  const personRows = people.length ? await db.all(
    `SELECT u.id,u."displayName",r.tag FROM users u
     LEFT JOIN memberships m ON m."userId"=u.id AND m."projectId"=? AND u.revoked=0
     LEFT JOIN assignments a ON a."projectId"=m."projectId" AND a."userId"=m."userId"
     LEFT JOIN roles r ON r.id=a."roleId"
     WHERE u.id IN (${placeholders(people)})`,
    projectId, ...people
  ) : [];
  const roleRows = roleIds.length ? await db.all(
    `SELECT r.id,r.tag,COUNT(u.id)::int AS count,MIN(u."displayName") AS "holderName"
     FROM roles r
     LEFT JOIN assignments a ON a."roleId"=r.id AND a."projectId"=?
     LEFT JOIN memberships m ON m."projectId"=a."projectId" AND m."userId"=a."userId"
     LEFT JOIN users u ON u.id=m."userId" AND u.revoked=0
     WHERE r.id IN (${placeholders(roleIds)}) GROUP BY r.id`,
    projectId, ...roleIds
  ) : [];
  const byPerson = new Map(personRows.map(person => [person.id, person]));
  const byRole = new Map(roleRows.map(role => [role.id, role]));
  function personLabel(id) {
    if (id === 'owner') return 'Owner';
    const person = byPerson.get(id);
    if (!person) return 'Unknown participant';
    return person.tag ? `${person.displayName} (${person.tag})` : person.displayName;
  }
  function recipientLabel(row) {
    if (row.recipientId !== null) return personLabel(row.recipientId);
    if (row.targetRoleId === null) return 'Everyone';
    const role = byRole.get(row.targetRoleId);
    if (!role) return 'Unknown role';
    if (role.count === 1) return `${role.holderName} (${role.tag})`;
    return `${role.tag} (${role.count ? `${role.count} members` : 'no active recipients'})`;
  }
  return rows.map(row => ({ ...output(row), senderLabel: personLabel(row.author), recipientLabel: recipientLabel(row) }));
}

function visible(row, actor, role) {
  return row && (actor.owner || row.author === actor.id ||
    (row.recipientId !== null ? row.recipientId === actor.id : row.targetRoleId === null || row.targetRoleId === role));
}

export async function send(db, actor, projectId, role, key, body) {
  fields(body, ['summary', 'targetRoleId', 'parentId', 'evidenceRefs', 'replyMode']);
  string(key, 128, 'Idempotency-Key');
  const summary = string(body.summary, 4000, 'summary');
  const parentId = body.parentId ?? null;
  requireThat(parentId === null || Number.isSafeInteger(parentId) && parentId > 0, 400, 'Invalid parentId');
  const requestedTarget = body.targetRoleId ?? null;
  const replyMode = body.replyMode ?? 'audience';
  requireThat((replyMode === 'audience' || replyMode === 'author') && (!Object.hasOwn(body, 'replyMode') || parentId !== null), 400, 'Invalid reply mode');
  if (replyMode === 'author') requireThat(!Object.hasOwn(body, 'targetRoleId'), 400, 'Author reply cannot specify a role');
  if (requestedTarget !== null) string(requestedTarget, 64, 'targetRoleId');
  const refs = body.evidenceRefs ?? [];
  requireThat(Array.isArray(refs) && refs.length <= 20, 400, 'Invalid evidenceRefs');
  refs.forEach(ref => string(ref, 1024, 'evidence reference'));
  let target = requestedTarget;
  let recipient = null;
  if (parentId !== null) {
    const parent = await db.get('SELECT "targetRoleId","recipientId",author FROM messages WHERE "projectId"=? AND id=?', projectId, parentId);
    requireThat(visible(parent, actor, role), 404, 'Parent unavailable');
    if (replyMode === 'author') {
      recipient = parent.author;
      target = null;
    } else {
      requireThat(parent.recipientId === null, 400, 'Reply to the author of a direct message');
      requireThat(!Object.hasOwn(body, 'targetRoleId') || target === parent.targetRoleId, 400, 'Reply must preserve audience');
      target = parent.targetRoleId;
    }
  }
  const payload = JSON.stringify(replyMode === 'author' ? [summary, requestedTarget, parentId, refs, replyMode] : [summary, requestedTarget, parentId, refs]);
  const prior = await db.get('SELECT ' + columns + ',payload FROM messages WHERE "projectId"=? AND author=? AND "sendKey"=?', projectId, actor.id, key);
  if (prior) {
    const { payload: original, ...message } = prior;
    requireThat(original === payload, 409, 'Idempotency key already used');
    return { created: false, message: output(message) };
  }
  if (recipient !== null && recipient !== 'owner') {
    requireThat(
      await db.get('SELECT 1 FROM memberships m JOIN users u ON u.id=m."userId" WHERE m."projectId"=? AND m."userId"=? AND u.revoked=0', projectId, recipient),
      404,
      'Recipient unavailable'
    );
  }
  if (target !== null && parentId === null) {
    requireThat(
      await db.get('SELECT 1 FROM assignments a JOIN users u ON u.id=a."userId" WHERE a."projectId"=? AND a."roleId"=? AND u.revoked=0', projectId, target),
      404,
      'Target role unavailable in project'
    );
  }
  const row = await db.get(
    'INSERT INTO messages("projectId",author,"targetRoleId","recipientId","parentId",summary,"evidenceRefs","sendKey",payload,"createdAt") VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING ' + columns,
    projectId, actor.id, target, recipient, parentId, summary, JSON.stringify(refs), key, payload, Date.now()
  );
  return { created: true, message: output(row) };
}

export async function list(db, actor, projectId, role, query) {
  const latest = query.get('order') === 'latest';
  const cursorKey = latest ? 'before' : 'after';
  const cursor = Number(query.get(cursorKey) ?? (latest ? Number.MAX_SAFE_INTEGER : 0));
  const limit = Number(query.get('limit') ?? 50);
  const unread = query.get('unread') === 'true';
  const keys = [...query.keys()];
  requireThat(new Set(keys).size === keys.length && keys.every(key => [cursorKey, 'q', 'delivery', 'limit', 'unread', 'order'].includes(key)) &&
    (!query.has('order') || latest) && (!query.has(cursorKey) || /^\d+$/.test(query.get(cursorKey))) &&
    (!query.has('unread') || ['true', 'false'].includes(query.get('unread'))) &&
    Number.isSafeInteger(cursor) && cursor >= (latest ? 1 : 0) && Number.isInteger(limit) && limit >= 1 && limit <= 100 && !(unread && actor.owner), 400, 'Invalid message query');
  const term = query.has('q') ? string(query.get('q'), 160, 'search').trim() : '';
  const delivery = query.get('delivery');
  requireThat([null, 'general', 'role', 'author'].includes(delivery), 400, 'Invalid delivery');
  const rows = await db.all(
    `SELECT ${columns} FROM messages m
     WHERE "projectId"=? AND id${latest ? '<' : '>'}?
       AND (?::boolean OR author=? OR "recipientId"=? OR ("recipientId" IS NULL AND ("targetRoleId" IS NULL OR "targetRoleId"=?::text)))
       AND (NOT ?::boolean OR (author<>? AND NOT EXISTS(SELECT 1 FROM receipts WHERE "userId"=? AND "messageId"=m.id)))
       AND (?::text IS NULL OR CASE WHEN "recipientId" IS NOT NULL THEN 'author' WHEN "targetRoleId" IS NOT NULL THEN 'role' ELSE 'general' END=?)
       AND (strpos(LOWER(summary), LOWER(?)) > 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(m."evidenceRefs"::jsonb) AS ref(value) WHERE strpos(LOWER(ref.value), LOWER(?)) > 0))
     ORDER BY id ${latest ? 'DESC' : 'ASC'} LIMIT ?`,
    projectId, cursor, Boolean(actor.owner), actor.id, actor.id, role, unread, actor.id, actor.id, delivery, delivery, term, term, limit + 1
  );
  const more = rows.length > limit;
  const messages = await withDisplayLabels(db, projectId, rows.slice(0, limit));
  return { messages, [latest ? 'nextBefore' : 'nextAfter']: more ? messages.at(-1).id : null };
}

export async function markRead(db, actor, projectId, role, id) {
  requireThat(!actor.owner, 403, 'User identity required');
  requireThat(Number.isSafeInteger(id) && id > 0, 400, 'Invalid message ID');
  const row = await db.get('SELECT author,"targetRoleId","recipientId" FROM messages WHERE "projectId"=? AND id=?', projectId, id);
  requireThat(visible(row, actor, role), 404, 'Message unavailable');
  await db.run('INSERT INTO receipts("userId","messageId") VALUES(?,?) ON CONFLICT DO NOTHING', actor.id, id);
  return { id, read: true };
}
