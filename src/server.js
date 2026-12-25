import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { atomic, openStore, resolveDatabaseConfig } from './db.js';
import { binDetail, deletionCheck, listBin, moveToBin, restore } from './bin.js';
import { humanStatus, cleanupInvitations, decideRegistration, invite, redeem, registrationRequests } from './registration.js';
import { decide, grant, removeAccess, requestAccess, requests, resolvePending, revokeUser } from './access.js';
import { HttpError, json, requireThat } from './http.js';
import { authenticate, ownerOnly } from './auth.js';
import { registerUser, listUsers, userDetails, updateUser, myProfile } from './users.js';
import { claimCredential, credentialLink, listCredentials, revokeCredential } from './credentials.js';
import { createProject, projectAccess, projectMembers, projectSummary } from './projects.js';
import { createRole, findRole, assign, projectRoles, roleCatalog } from './roles.js';
import { send, list, markRead } from './messages.js';
import { createWork, getWork, linkWork, listWork, removeWorkLink, updateWork } from './work-items.js';
import { completion, traceTests, transitionWork } from './completion.js';
import { createTrace, decideRecord, getRecord, recordHistory, records, saveRecord, traces } from './requirements.js';
import { testCase, testCases, saveCase, newRun, runDetails, runs, retryCase, saveResult, finalizeExecution, finalizeRun } from './testing.js';

function testRead(action) {
  return async (c, project, ...ids) => {
    await projectAccess(c.db, c.actor, project);
    return [200, await action(c.db, project, ...ids, c.query)];
  };
}

function testWrite(status, action) {
  return async (c, project, ...ids) => {
    const body = await c.body(256 * 1024);
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [status, await action(c.db, actor, project, ...ids, body)];
  };
}

const routes = [
  ['GET', /^\/projects\/([\w-]+)\/(work-items|test-cases|test-runs)\/([\w-]+)\/deletion-check$/, async (c, project, resource, id) =>
    [200, await deletionCheck(c.db, project, id, resource)], true],
  ['GET', /^\/projects\/([\w-]+)\/records\/([\w-]+)\/deletion-check$/, async (c, project, id) =>
    [200, await deletionCheck(c.db, project, id)], true],
  ['POST', /^\/projects\/([\w-]+)\/bin$/, async (c, project) =>
    moveToBin(c.db, c.actor, project, await c.body(), c.request.headers['idempotency-key']), true],
  ['GET', /^\/bin$/, async c => [200, await listBin(c.db, c.query)], true],
  ['GET', /^\/bin\/([\w-]+)$/, async (c, id) => [200, await binDetail(c.db, id, c.query)], true],
  ['POST', /^\/bin\/([\w-]+)\/restore$/, async (c, id) => restore(c.db, c.actor, id), true],
  ['POST', /^\/projects\/([\w-]+)\/work-items\/([\w-]+)\/transition$/, async (c, project, id) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    requireThat(Object.keys(body).every(key => ['action', 'revision'].includes(key)), 400, 'Unexpected field');
    return atomic(c.db, async () => {
      const item = await getWork(c.db, project, id);
      if (body.revision !== item.revision) {
        const gate = await completion(c.db, item);
        return [409, {
          ...gate, blocked: true, canComplete: false, itemId: id, revision: item.revision,
          blockers: [{ code: 'revision_conflict', itemId: id, message: 'Work item changed. Fetch its latest revision' }, ...gate.blockers]
        }];
      }
      const result = await transitionWork(c.db, actor, item, body.action);
      return [result.blocked ? 409 : 200, result];
    });
  }],
  ['DELETE', /^\/projects\/([\w-]+)\/work-items\/([\w-]+)\/links$/, async (c, project, id) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [200, await removeWorkLink(c.db, actor, project, id, body)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/test-cases$/, testRead(testCases)],
  ['GET', /^\/projects\/([\w-]+)\/test-cases\/([\w-]+)$/, testRead((db, p, id, query) => {
    const value = query.get('revision');
    const revision = value === null ? null : Number(value);
    requireThat(revision === null || Number.isSafeInteger(revision) && revision > 0, 400, 'Invalid revision');
    return testCase(db, p, id, revision);
  })],
  ['POST', /^\/projects\/([\w-]+)\/test-cases$/, testWrite(201, (db, actor, p, body) => saveCase(db, actor, p, null, body))],
  ['POST', /^\/projects\/([\w-]+)\/test-cases\/([\w-]+)\/revisions$/, testWrite(201, saveCase)],
  ['GET', /^\/projects\/([\w-]+)\/test-runs$/, testRead(runs)],
  ['GET', /^\/projects\/([\w-]+)\/test-runs\/([\w-]+)$/, testRead(runDetails)],
  ['POST', /^\/projects\/([\w-]+)\/test-runs$/, testWrite(201, newRun)],
  ['POST', /^\/projects\/([\w-]+)\/test-runs\/([\w-]+)\/executions$/, testWrite(201, retryCase)],
  ['PUT', /^\/projects\/([\w-]+)\/test-runs\/([\w-]+)\/executions\/([\w-]+)\/steps\/(\d+)$/, testWrite(200, (db, actor, p, run, id, step, body) => saveResult(db, actor, p, run, id, Number(step), body))],
  ['POST', /^\/projects\/([\w-]+)\/test-runs\/([\w-]+)\/executions\/([\w-]+)\/finalize$/, testWrite(200, finalizeExecution)],
  ['POST', /^\/projects\/([\w-]+)\/test-runs\/([\w-]+)\/finalize$/, testWrite(200, finalizeRun)],
  ['GET', /^\/projects\/([\w-]+)\/records$/, async (c, project) => {
    await projectAccess(c.db, c.actor, project);
    return [200, await records(c.db, project, c.query)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/records\/([\w-]+)$/, async (c, project, id) => {
    await projectAccess(c.db, c.actor, project);
    return [200, await getRecord(c.db, project, id)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/records\/([\w-]+)\/history$/, async (c, project, id) => {
    await projectAccess(c.db, c.actor, project);
    return [200, await recordHistory(c.db, project, id, c.query)];
  }],
  ['POST', /^\/projects\/([\w-]+)\/records$/, async (c, project) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [201, await saveRecord(c.db, actor, project, null, body)];
  }],
  ['PATCH', /^\/projects\/([\w-]+)\/records\/([\w-]+)$/, async (c, project, id) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [200, await saveRecord(c.db, actor, project, id, body)];
  }],
  ['PUT', /^\/projects\/([\w-]+)\/records\/([\w-]+)\/decision$/, async (c, project, id) => {
    const body = await c.body();
    return [200, await decideRecord(c.db, c.actor, project, id, body)];
  }, true],
  ['GET', /^\/projects\/([\w-]+)\/trace\/([\w-]+)$/, async (c, project, id) => {
    await projectAccess(c.db, c.actor, project);
    const page = await traces(c.db, project, id, c.query);
    return [200, { ...page, tests: await traceTests(c.db, project, id) }];
  }],
  ['PUT', /^\/projects\/([\w-]+)\/trace\/([\w-]+)$/, async (c, project, id) => {
    const body = await c.body();
    await projectAccess(c.db, await c.authenticate(), project);
    return [200, await createTrace(c.db, project, id, body)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/work-assignees$/, async (c, project) => {
    await projectAccess(c.db, c.actor, project);
    return [200, [
      { id: 'owner', name: 'Owner' },
      ...(await c.db.all('SELECT a.id,a."displayName" AS name FROM memberships m JOIN users a ON a.id=m."userId" WHERE m."projectId"=? AND a.revoked=0 ORDER BY a."displayName",a.id', project))
    ]];
  }],
  ['PUT', /^\/projects\/([\w-]+)\/work-items\/([\w-]+)\/links$/, async (c, project, id) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [200, await linkWork(c.db, actor, project, id, body)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/work-items$/, async (c, project) => {
    await projectAccess(c.db, c.actor, project);
    return [200, await listWork(c.db, project, c.query)];
  }],
  ['POST', /^\/projects\/([\w-]+)\/work-items$/, async (c, project) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [201, await createWork(c.db, actor, project, body)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/work-items\/([\w-]+)$/, async (c, project, id) => {
    await projectAccess(c.db, c.actor, project);
    const item = await getWork(c.db, project, id);
    const links = await c.db.all('SELECT "sourceId","targetId",kind FROM work_links WHERE "projectId"=? AND ("sourceId"=? OR "targetId"=?) ORDER BY kind,"sourceId","targetId"', project, id, id);
    return [200, { ...item, links, completion: await completion(c.db, item) }];
  }],
  ['PATCH', /^\/projects\/([\w-]+)\/work-items\/([\w-]+)$/, async (c, project, id) => {
    const body = await c.body();
    const actor = await c.authenticate();
    await projectAccess(c.db, actor, project);
    return [200, await updateWork(c.db, actor, project, id, body)];
  }],
  ['POST', /^\/projects$/, async c => [201, await createProject(c.db, await c.body())], true],
  ['GET', /^\/projects$/, async c => [200, c.actor.owner
    ? await c.db.all('SELECT * FROM projects ORDER BY id')
    : await c.db.all('SELECT p.* FROM projects p JOIN memberships a ON p.id=a."projectId" WHERE a."userId"=? ORDER BY p.id', c.actor.id)]],
  ['GET', /^\/identity$/, c => [200, { ...c.actor, category: c.actor.owner ? 'owner' : 'user' }]],
  ['GET', /^\/me\/profile$/, async c => [200, await myProfile(c.db, c.actor)]],
  ['POST', /^\/invitations$/, async c => [201, await invite(c.db, c.origin, await c.body())], true],
  ['GET', /^\/registration-requests$/, async c => [200, await registrationRequests(c.db, c.query)], true],
  ['PUT', /^\/registration-requests\/([\w-]+)\/decision$/, async (c, id) => [200, await decideRegistration(c.db, id, await c.body())], true],
  ['GET', /^\/access-requests$/, async c => [200, await requests(c.db, c.actor, c.query)]],
  ['POST', /^\/access-requests$/, async c => {
    const body = await c.body();
    const result = await requestAccess(c.db, await c.authenticate(), body);
    return [result.created ? 201 : 200, result.request];
  }],
  ['PUT', /^\/access-requests\/([\w-]+)\/decision$/, async (c, id) => [200, await decide(c.db, id, await c.body())], true],
  ['GET', /^\/projects\/([\w-]+)\/summary$/, async (c, id) => [200, await projectSummary(c.db, c.actor, id)], true],
  ['GET', /^\/projects\/([\w-]+)\/members$/, async (c, id) => [200, await projectMembers(c.db, c.actor, id)], true],
  ['PUT', /^\/projects\/([\w-]+)\/members\/([\w-]+)$/, async (c, project, user) => [200, await atomic(c.db, async () => {
    const result = await grant(c.db, project, user);
    await resolvePending(c.db, project, user, 'project');
    return result;
  })], true],
  ['DELETE', /^\/projects\/([\w-]+)\/members\/([\w-]+)$/, async (c, project, user) => [200, await removeAccess(c.db, project, user)], true],
  ['POST', /^\/users$/, async c => {
    const body = await c.body();
    return [201, await atomic(c.db, () => registerUser(c.db, body))];
  }, true],
  ['POST', /^\/users\/([\w-]+)\/credential-links$/, async (c, id) => [201, await credentialLink(c.db, id, c.origin, await c.body())], true],
  ['GET', /^\/users\/([\w-]+)\/credentials$/, async (c, id) => [200, await listCredentials(c.db, id)], true],
  ['DELETE', /^\/users\/([\w-]+)\/credentials\/([\w-]+)$/, async (c, id, credential) => [200, await revokeCredential(c.db, id, credential)], true],
  ['GET', /^\/users$/, async c => [200, await listUsers(c.db, c.query)], true],
  ['GET', /^\/users\/([\w-]+)$/, async (c, id) => [200, await userDetails(c.db, id)], true],
  ['PATCH', /^\/users\/([\w-]+)$/, async (c, id) => {
    const body = await c.body();
    return [200, await atomic(c.db, () => updateUser(c.db, id, body))];
  }, true],
  ['POST', /^\/users\/([\w-]+)\/revoke$/, async (c, id) => [200, await revokeUser(c.db, id)], true],
  ['POST', /^\/roles$/, async c => [201, await createRole(c.db, await c.body(1024 * 1024))], true],
  ['GET', /^\/roles\/catalog$/, async c => [200, await roleCatalog(c.db)], true],
  ['GET', /^\/roles$/, async c => {
    const { responsibilitiesMarkdown, ...metadata } = await findRole(c.db, c.query);
    return [200, c.actor.owner ? { ...metadata, responsibilitiesMarkdown } : metadata];
  }],
  ['PUT', /^\/projects\/([\w-]+)\/assignments\/([\w-]+)$/, async (c, project, user) => {
    const body = await c.body();
    return [200, await atomic(c.db, async () => {
      const result = await assign(c.db, project, user, body);
      await resolvePending(c.db, project, user, 'role', result.roleId);
      return result;
    })];
  }, true],
  ['GET', /^\/projects\/([\w-]+)\/roles$/, async (c, project) => {
    await projectAccess(c.db, c.actor, project);
    return [200, await projectRoles(c.db, project)];
  }],
  ['GET', /^\/projects\/([\w-]+)\/assignment$/, async (c, project) => {
    requireThat(!c.actor.owner, 403, 'User identity required');
    const role = await projectAccess(c.db, c.actor, project);
    return [200, { projectId: project, userId: c.actor.id, role: role === null ? null : await c.db.get('SELECT * FROM roles WHERE id=?', role) }];
  }],
  ['POST', /^\/projects\/([\w-]+)\/messages$/, async (c, project) => {
    const body = await c.body();
    c.actor = await c.authenticate();
    const role = await projectAccess(c.db, c.actor, project);
    const result = await send(c.db, c.actor, project, role, c.request.headers['idempotency-key'], body);
    return [result.created ? 201 : 200, result.message];
  }],
  ['GET', /^\/projects\/([\w-]+)\/messages$/, async (c, project) => [200, await list(c.db, c.actor, project, await projectAccess(c.db, c.actor, project), c.query)]],
  ['PUT', /^\/projects\/([\w-]+)\/messages\/([0-9]+)\/read$/, async (c, project, id) => [200, await markRead(c.db, c.actor, project, await projectAccess(c.db, c.actor, project), Number(id))]]
];

function respond(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(data));
}

const env = process.env;
const ownerToken = env.PROJECT_COORDINATOR_OWNER_TOKEN || env.AI_COORDINATOR_OWNER_TOKEN;
const port = Number(env.PORT ?? env.PROJECT_COORDINATOR_PORT ?? env.AI_COORDINATOR_PORT ?? 43127);
const host = env.HOST ?? env.PROJECT_COORDINATOR_HOST ?? '127.0.0.1';

function resolvePublicOrigin(boundPort) {
  const configured = env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL;
  if (!configured) {
    const expected = '127.0.0.1:' + boundPort;
    return { host: expected, origin: 'http://' + expected };
  }
  const parsed = new URL(configured);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
    parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('Invalid public origin');
  }
  return { host: parsed.host, origin: parsed.origin };
}

function loadAssets() {
  return new Map([
    ['/', 'index.html', 'text/html'],
    ['/app.css', 'app.css', 'text/css'],
    ['/admin-view.js', 'admin-view.js', 'text/javascript'],
    ['/bin-view.js', 'bin-view.js', 'text/javascript'],
    ['/test-view.js', 'test-view.js', 'text/javascript'],
    ['/work-view.js', 'work-view.js', 'text/javascript'],
    ['/workspace.js', 'workspace.js', 'text/javascript'],
    ['/app.js', 'app.js', 'text/javascript'],
    ['/registration.js', 'registration.js', 'text/javascript']
  ].map(([route, file, type]) => [route, {
    type,
    content: readFileSync(new URL('../public/' + file, import.meta.url))
  }]));
}

function loadUserHelp() {
  const guide = readFileSync(new URL('../COORDINATOR_GUIDE.md', import.meta.url), 'utf8');
  const start = guide.indexOf('## 1. User section');
  const end = guide.indexOf('## 2. Admin section', start);
  if (start < 0 || end < 0) throw new Error('Coordinator guide sections are missing');
  return guide.slice(start, end).trimEnd() + '\n';
}

async function start() {
  if (!ownerToken || !/^[A-Za-z0-9_-]{43,128}$/.test(ownerToken) ||
    !host || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Configuration invalid');
  }
  resolvePublicOrigin(port);
  const dbConfig = resolveDatabaseConfig(env);
  const assets = loadAssets();
  const registrationPage = readFileSync(new URL('../public/registration.html', import.meta.url), 'utf8');
  const userHelp = loadUserHelp();
  const db = await openStore(dbConfig);
  await cleanupInvitations(db);
  const cleanupTimer = setInterval(() => {
    cleanupInvitations(db).catch(() => console.error('Invitation cleanup failed'));
  }, 60000).unref();
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000, keepAliveTimeout: 2000 }, async (request, response) => {
    const requestId = randomUUID();
    try {
      if (request.method === 'GET' && request.url === '/healthz') {
        respond(response, 200, { status: 'ok', mode: db.mode });
        return;
      }
      const { host: expected, origin: sameOrigin } = resolvePublicOrigin(server.address().port);
      requireThat(request.headers.host === expected &&
        (request.headers.origin === undefined || request.headers.origin === sameOrigin), 403, 'Invalid request origin');
      let asset = request.method === 'GET' && assets.get(request.url);
      const human = request.method === 'GET' && /^\/api\/v1\/registrations\/([\w-]{43})$/.exec(request.url);
      if (human) {
        const state = await humanStatus(db, human[1]);
        asset = { type: 'text/html', content: registrationPage.replace('INVITATION_STATE', state) };
      }
      if (asset) {
        response.writeHead(200, {
          'Content-Type': asset.type + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
        });
        response.end(asset.content);
        return;
      }
      requireThat(request.url.startsWith('/api/v1/'), 404, 'Route unavailable');
      const url = new URL(request.url, sameOrigin);
      const path = url.pathname.slice('/api/v1'.length);
      if (request.method === 'GET' && path === '/help') {
        response.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        response.end(userHelp);
        return;
      }
      const registration = /^\/registrations\/([\w-]{43})$/.exec(path);
      const claim = /^\/credential-claims\/([\w-]{43})$/.exec(path);
      if (claim) {
        requireThat(request.method === 'POST', 405, 'Use POST to claim a credential');
        respond(response, 201, { data: await claimCredential(db, claim[1], await json(request)), requestId });
        return;
      }
      if (registration) {
        requireThat(request.method === 'POST', 405, 'Use POST to submit or check registration');
        const [status, data] = await redeem(db, registration[1], await json(request));
        respond(response, status, { data, requestId });
        return;
      }
      const getActor = () => authenticate(db, request.headers.authorization, ownerToken);
      const actor = await getActor();
      for (const [method, pattern, handler, restricted] of routes) {
        const match = pattern.exec(path);
        if (method !== request.method || !match) continue;
        if (restricted) ownerOnly(actor);
        const [status, data] = await handler({ db, actor, request, origin: sameOrigin, authenticate: getActor, query: url.searchParams, body: limit => json(request, limit) }, ...match.slice(1));
        if (status === 409 && data?.blocked) {
          respond(response, status, { error: { code: 409, message: data.blockers[0].message, blockers: data.blockers }, data, requestId });
        } else respond(response, status, { data, requestId });
        return;
      }
      throw new HttpError(404, 'Route unavailable');
    } catch (error) {
      const sqlStatus = error.code === '23505'
        ? 409
        : ['40001', '55P03', '57P03', '53300', '08001', '08006'].includes(error.code)
          ? 503
          : 500;
      const status = error instanceof HttpError ? error.status : sqlStatus;
      const message = error instanceof HttpError ? error.message : ({ 409: 'Resource already exists', 503: 'Storage temporarily unavailable' }[status] ?? 'Internal error');
      if (!request.complete) response.setHeader('Connection', 'close');
      if (status === 500) console.error('Request failed', requestId);
      respond(response, status, { error: { code: status, message }, requestId });
    }
  });
  server.once('close', () => clearInterval(cleanupTimer));
  server.once('error', error => {
    clearInterval(cleanupTimer);
    db.close().catch(() => {});
    console.error('Service failed to listen:', error.code ?? 'unknown');
    process.exitCode = 1;
  });
  const stop = () => {
    server.close(() => { db.close().catch(() => {}); });
    setTimeout(() => server.closeAllConnections(), 16000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.listen(port, host, () => console.log(`Listening on http://${host}:${server.address().port} (${db.mode} mode)`));
}

start().catch(() => {
  console.error('Service startup failed. Check configuration and database availability.');
  process.exitCode = 1;
});
