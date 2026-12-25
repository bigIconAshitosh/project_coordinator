export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireThat(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function fields(value, allowed) {
  requireThat(Object.keys(value).every(key => allowed.includes(key)), 400, 'Unexpected field');
}

export function string(value, max, label) {
  requireThat(typeof value === 'string' && value.trim().length && value.length <= max, 400, 'Invalid ' + label);
  return value;
}

export async function json(request, limit = 65536) {
  requireThat(/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''), 415, 'Expected application/json');
  requireThat(!(Number(request.headers['content-length']) > limit), 413, 'Request too large');
  const chunks = [];
  let length = 0;
  // Keep the stream open on early exit so the HTTP layer can send its error.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    requireThat(length <= limit, 413, 'Request too large');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new HttpError(400, 'Invalid JSON'); }
  requireThat(body && typeof body === 'object' && !Array.isArray(body), 400, 'Expected a JSON object');
  return body;
}
