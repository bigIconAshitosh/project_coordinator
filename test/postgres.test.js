import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { openStore, atomic, resolveDatabaseConfig } from '../src/db.js';
import { invite, redeem, decideRegistration, cleanupInvitations } from '../src/registration.js';
import { authenticate } from '../src/auth.js';
import { createProject } from '../src/projects.js';
import { createRole, assign } from '../src/roles.js';
import { grant } from '../src/access.js';
import { send, list, markRead } from '../src/messages.js';
import { createWork, linkWork } from '../src/work-items.js';
import { saveRecord, decideRecord, createTrace } from '../src/requirements.js';
import { saveCase, newRun, saveResult, finalizeExecution, finalizeRun } from '../src/testing.js';
import { moveToBin, restore, listBin } from '../src/bin.js';

function loadDotEnvValue(key) {
  if (!existsSync('.env')) return null;
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const match = /^\s*([^#=\s]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && match[1] === key) return match[2].replace(/^['"]|['"]$/g, '');
  }
  return null;
}

function resolveTestDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const devUrl = process.env.DEV_DATABASE_URL || loadDotEnvValue('DEV_DATABASE_URL');
  if (!devUrl || devUrl.includes('YOUR_PASSWORD')) return null;
  const parsed = new URL(devUrl);
  parsed.pathname = '/project_coordinator_test';
  return parsed.toString();
}

const TEST_DB_URL = resolveTestDatabaseUrl();

const ALL_TABLES = [
  'object_deletions',
  'step_results',
  'case_executions',
  'test_runs',
  'test_steps',
  'test_case_versions',
  'test_cases',
  'project_trace',
  'project_record_decisions',
  'project_record_versions',
  'project_records',
  'work_links',
  'work_activity',
  'work_items',
  'access_requests',
  'invitations',
  'registration_requests',
  'receipts',
  'messages',
  'assignments',
  'memberships',
  'roles',
  'projects',
  'credential_links',
  'user_credentials',
  'users'
];

async function withCleanDb(fn) {
  assert.ok(TEST_DB_URL, 'Set TEST_DATABASE_URL (or DEV_DATABASE_URL) pointing to PostgreSQL before running tests.');
  const config = resolveDatabaseConfig({ NODE_ENV: 'development', DEV_DATABASE_URL: TEST_DB_URL });
  const db = await openStore(config);
  try {
    await db.exec(`TRUNCATE ${ALL_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    return await fn(db, config);
  } finally {
    await db.close();
  }
}

test('resolveDatabaseConfig selects dev vs prod modes', () => {
  const dev = resolveDatabaseConfig({ NODE_ENV: 'development', DEV_DATABASE_URL: 'postgresql://postgres:x@localhost:5432/project_coordinator_test' });
  assert.equal(dev.mode, 'dev');
  assert.equal(dev.ssl, false);

  const prod = resolveDatabaseConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://user:x@ep-example.neon.tech/neondb?sslmode=require' });
  assert.equal(prod.mode, 'prod');
  assert.deepEqual(prod.ssl, { rejectUnauthorized: true });
});

test('openStore is idempotent and atomic rolls back on error', async () => {
  await withCleanDb(async (db, config) => {
    const db2 = await openStore(config);
    await db2.close();

    await assert.rejects(
      atomic(db, async () => {
        await db.run('INSERT INTO projects(id,name,location) VALUES(?,?,?)', 'p-rollback', 'Temp', '/tmp/temp');
        throw new Error('force rollback');
      }),
      /force rollback/
    );
    const row = await db.get('SELECT id FROM projects WHERE id=?', 'p-rollback');
    assert.equal(row, undefined);
  });
});

test('registration, auth, projects, roles, messages, work, testing, and Bin flow on PostgreSQL', async () => {
  await withCleanDb(async (db) => {
    const ownerToken = randomBytes(32).toString('base64url');
    const owner = { id: 'owner', owner: true };

    // Invitations + claim + auth
    const inv = await invite(db, 'http://127.0.0.1:43127', { user_type: 'ai' });
    const secret = inv.url.split('/').at(-1);
    const [regStatus, reg] = await redeem(db, secret, { username: 'tester_ai', displayName: 'Tester AI', description: 'QA agent' });
    assert.equal(regStatus, 202);
    await decideRegistration(db, reg.requestId, { decision: 'approved' });
    const [claimStatus, claimed] = await redeem(db, secret, {});
    assert.equal(claimStatus, 201);
    const actor = await authenticate(db, 'Bearer ' + claimed.token, ownerToken);
    assert.equal(actor.id, claimed.id);
    await cleanupInvitations(db);

    // Projects (Windows, POSIX, HTTPS URL)
    const pWin = await createProject(db, { name: 'Win', location: 'D:\\Repos\\App' });
    const pPosix = await createProject(db, { name: 'Posix', location: '/srv/app' });
    const pUrl = await createProject(db, { name: 'Git', location: 'https://github.com/org/repo' });
    assert.equal(pPosix.location, '/srv/app');
    assert.equal(pUrl.location, 'https://github.com/org/repo');
    await assert.rejects(createProject(db, { name: 'Bad', location: 'relative/path' }));

    // Case-insensitive role uniqueness (Postgres 23505)
    const role = await createRole(db, { name: 'Developer', tag: 'dev', description: 'Builds code', responsibilitiesMarkdown: '# Dev' });
    await assert.rejects(
      createRole(db, { name: 'developer', tag: 'dev2', description: 'Dup', responsibilitiesMarkdown: '# Dup' }),
      err => err.code === '23505'
    );

    await grant(db, pWin.id, actor.id);
    await assign(db, pWin.id, actor.id, { roleId: role.id });

    // Messages + JSONB evidenceRefs search + markRead
    const sent = await send(db, owner, pWin.id, null, 'msg-1', {
      summary: 'Initial PostgreSQL check',
      evidenceRefs: ['docs/render-check.md']
    });
    assert.equal(sent.created, true);
    const dup = await send(db, owner, pWin.id, null, 'msg-1', {
      summary: 'Initial PostgreSQL check',
      evidenceRefs: ['docs/render-check.md']
    });
    assert.equal(dup.created, false);
    const found = await list(db, actor, pWin.id, role.id, new URLSearchParams({ q: 'render-check', unread: 'true' }));
    assert.equal(found.messages.length, 1);
    await markRead(db, actor, pWin.id, role.id, sent.message.id);
    const afterRead = await list(db, actor, pWin.id, role.id, new URLSearchParams({ unread: 'true' }));
    assert.equal(afterRead.messages.length, 0);

    // Records, work items, links, trace
    const reqRec = await saveRecord(db, owner, pWin.id, null, {
      kind: 'requirement',
      title: 'Deploy on Render',
      body: 'Use Neon PostgreSQL',
      criteria: [{ text: 'Healthz returns 200' }]
    });
    await decideRecord(db, owner, pWin.id, reqRec.id, { decision: 'approved', revision: 1 });
    const wp = await createWork(db, owner, pWin.id, { type: 'package', title: 'Release', description: 'v1', assigneeId: 'owner' });
    const feat = await createWork(db, owner, pWin.id, { type: 'feature', title: 'PG Support', description: 'Async pg', parentId: wp.id, assigneeId: 'owner' });
    const feat2 = await createWork(db, owner, pWin.id, { type: 'feature', title: 'Health Check', description: '/healthz', parentId: wp.id, assigneeId: 'owner' });
    await linkWork(db, owner, pWin.id, feat.id, { targetId: feat2.id, kind: 'depends_on' });
    await createTrace(db, pWin.id, feat.id, { targetId: reqRec.id, kind: 'implements' });

    // Test case + run + step result + finalize
    const tc = await saveCase(db, owner, pWin.id, null, {
      workId: feat.id,
      title: 'Verify healthz',
      description: 'Checks /healthz',
      required: true,
      criteria: [{ recordId: reqRec.id, criterionId: reqRec.criteria[0].id }],
      steps: [{ action: 'GET /healthz', description: 'Call health endpoint', expected: '200 ok', evidenceRequired: true }]
    });
    const run = await newRun(db, actor, pWin.id, { title: 'Smoke Run', environment: 'dev', buildRef: 'local', caseIds: [tc.id] });
    const exec = run.executions[0];
    await saveResult(db, actor, pWin.id, run.id, exec.id, 1, {
      revision: exec.revision,
      actual: 'Returned 200 ok',
      verdict: 'pass',
      evidence: ['curl-output.txt']
    });
    const finExec = await finalizeExecution(db, actor, pWin.id, run.id, exec.id, { revision: exec.revision + 1 });
    assert.equal(finExec.verdict, 'pass');
    const finRun = await finalizeRun(db, actor, pWin.id, run.id, { revision: run.revision });
    assert.equal(finRun.verdict, 'pass');

    // Bin move + list + restore (standalone record)
    const spec = await saveRecord(db, owner, pWin.id, null, { kind: 'specification', title: 'Temp Spec', body: 'Draft' });
    const [binStatus, binEntry] = await moveToBin(db, owner, pWin.id, {
      objectType: 'specification',
      objectId: spec.id,
      expectedRevision: 1,
      reason: 'Cleanup check'
    }, 'bin-key-1');
    assert.equal(binStatus, 201);
    const listed = await listBin(db, new URLSearchParams({ projectId: pWin.id }));
    assert.equal(listed.items.length, 1);
    const [restoreStatus] = await restore(db, owner, binEntry.id);
    assert.equal(restoreStatus, 200);
  });
});

test('HTTP server starts on project_coordinator_test and serves /healthz and /api/v1/projects', async () => {
  await withCleanDb(async () => {
    const ownerToken = randomBytes(32).toString('base64url');
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      DEV_DATABASE_URL: TEST_DB_URL,
      PROJECT_COORDINATOR_OWNER_TOKEN: ownerToken,
      PORT: '0',
      HOST: '127.0.0.1'
    };
    const child = spawn(process.execPath, ['src/server.js'], { env, windowsHide: true });
    try {
      const origin = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Server startup timed out')), 10000);
        timer.unref();
        let output = '';
        child.once('error', err => { clearTimeout(timer); reject(err); });
        child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
        child.stdout.on('data', chunk => {
          output += chunk;
          const match = /Listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
          if (match) { clearTimeout(timer); resolve(match[1]); }
        });
      });

      const health = await fetch(origin + '/healthz');
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: 'ok', mode: 'dev' });

      const unauth = await fetch(origin + '/api/v1/projects');
      assert.equal(unauth.status, 401);

      const projectsRes = await fetch(origin + '/api/v1/projects', {
        headers: { authorization: 'Bearer ' + ownerToken }
      });
      assert.equal(projectsRes.status, 200);
      const body = await projectsRes.json();
      assert.deepEqual(body.data, []);

      const createRes = await fetch(origin + '/api/v1/projects', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Render Ready', location: 'https://github.com/org/repo' })
      });
      assert.equal(createRes.status, 201);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    }
  });
});
