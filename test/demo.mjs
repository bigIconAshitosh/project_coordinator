import { verifyDelivery } from './delivery.mjs';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

export async function runDemo(assert) {
  const directory = await mkdtemp(join(tmpdir(), 'coordinator-'));
  const owner = randomBytes(32).toString('base64url');
  let child;
  let base;

  async function start(legacy=false) {
    const env = {...process.env};
    for (const key of Object.keys(env)) if (/^(PROJECT|AI)_COORDINATOR_/i.test(key)) delete env[key];
    const prefix = legacy ? 'AI_COORDINATOR_' : 'PROJECT_COORDINATOR_';
    env[prefix+'DATA_DIR'] = directory;
    env[prefix+'PORT'] = '0';
    env[prefix+'OWNER_TOKEN'] = owner;
    child = spawn(process.execPath, ['src/server.js'], {
      env,
      windowsHide: true
    });
    base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Startup timed out')), 10000);
      timer.unref();
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Startup exited: ' + code)); });
      let output = '';
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = /Listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/.exec(output);
        if (match) { clearTimeout(timer); resolve(match[1] + '/api/v1'); }
      });
    });
  }

  async function stop() {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit');
    child.kill();
    await done;
  }

  async function request(path, status, { token = owner, method = 'GET', body, key, origin } = {}) {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    if (origin) headers.origin = origin;
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    const result = await response.json();
    assert.ok([status].flat().includes(response.status), path + ' returned ' + response.status + ', expected ' + status + ' ' + (result.error?.message ?? ''));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return result.data;
  }

  try {
    await start();
    const helpResponse = await fetch(base + '/help');
    assert.equal(helpResponse.status, 200);
    assert.match(helpResponse.headers.get('content-type'), /^text\/markdown/);
    const help = await helpResponse.text();
    assert.match(help, /^## 1\. User section/);
    assert.match(help, /records\?q=REQ-02&kind=requirement&status=draft/);
    assert.match(help,/work-items\?q=seats&type=task&state=in_progress/);
    assert.ok(help.includes('test-cases?q=seats&required=true') && help.includes('test-runs?q=Edge&status=open'));
    assert.match(help, /registered_for_approval/);
    assert.match(help, /service_account/);
    assert.match(help, /PROJECT_COORDINATOR_DEMO_REVIEWER_TOKEN/);
    assert.doesNotMatch(help,/AI_COORDINATOR_AI_TOKEN|\/ais\b/);
    assert.match(help, /POST \/credential-claims\/:secret/);
    assert.doesNotMatch(help, /## 2\. Admin section/);
    const post = (path, body) => request(path, 201, { method: 'POST', body });
    const project = await post('/projects', { name: 'Demo', location: 'D:/Demo' });
    const other = await post('/projects', { name: 'Other', location: 'D:/Other' });
    const work = '/projects/' + project.id + '/work-items';
    const feature = await post(work, { type: 'feature', title: 'Chat', description: 'Two participant chat', assigneeId: 'owner' });
    const part = await post(work, { type: 'part', title: 'Room', description: 'Room capacity', parentId: feature.id, assigneeId: 'owner' });
    const task = await post(work, { type: 'task', title: 'Limit seats', description: 'Allow two seats', parentId: part.id, assigneeId: 'owner' });
    await request('/projects/' + other.id + '/work-items', 404, { method: 'POST', body: {
      type: 'task', title: 'Invalid parent', description: 'Other project parent', parentId: part.id, assigneeId: 'owner'
    } });
    await request(work + '/' + task.id, 400, { method: 'PATCH', body: { revision: 1, state: 'done' } });
    const edited = await request(work + '/' + task.id, 200, { method: 'PATCH', body: { revision: 1, state: 'in_progress' } });
    assert.equal(edited.revision, 2);
    await request(work + '/' + task.id, 409, { method: 'PATCH', body: { revision: 1, title: 'Stale' } });
    const getItem = item => request(work + '/' + item.id,200);
    const transition = (item,action='complete',status=200) => request(work + '/' + item.id + '/transition',status,{method:'POST',body:{action,revision:item.revision}});
    const listedTask = (await request(work + '?parentId=' + part.id,200)).items[0];
    assert.equal(listedTask.id,edited.id);
    const search = await request(work + '?q=SEATS&type=task&state=in_progress&assigneeId=owner&limit=1',200);
    assert.deepEqual(search.items.map(row => row.id),[edited.id]);
    assert.equal((await request(work + '?q=' + task.id.toLowerCase(),200)).items[0].id,task.id);
    assert.equal((await request(work + '?q=%25',200)).items.length,0);
    assert.equal((await request(work + '?q=seats&after=' + edited.number,200)).items.length,0);
    await request(work + '?q=a&q=b',400);
    await request(work + '?q=' + 'x'.repeat(161),400);
    await request(work,400,{method:'POST',body:{type:'task',title:'Wrong level',description:'Invalid',parentId:feature.id,assigneeId:'owner'}});
    assert.equal(listedTask.completion.blockers[0].code,'no_required_tests');
    assert.equal((await transition(edited,'complete',409)).blockers[0].itemId,task.id);
    await transition(part,'complete',409);
    const bug = await post(work,{type:'bug',title:'Capacity',description:'Verify fix',assigneeId:'owner'});
    const dependency = {targetId:bug.id,kind:'depends_on'};
    await request(work + '/' + task.id + '/links',200,{method:'PUT',body:dependency});
    await request(work + '/' + bug.id + '/links',409,{method:'PUT',body:{targetId:task.id,kind:'depends_on'}});
    assert.equal((await getItem(task)).completion.blockers[0].code,'blocked_by_work');
    await request(work + '/' + task.id + '/links',200,{method:'DELETE',body:dependency});
    const recordPath = '/projects/' + project.id + '/records';
    const requirement = await post(recordPath, { kind: 'requirement', title: 'Two seats', body: 'Limit rooms to two users.', criteria: [{ text: 'Third user cannot join' }] });
    const tracePath = '/projects/' + project.id + '/trace/';
    const link = await request(tracePath + feature.id, 200, { method: 'PUT', body: { kind: 'implements', targetId: requirement.id } });
    assert.equal(link.targetRevision, 1);
    assert.equal((await request(tracePath + requirement.id, 200)).items[0].sourceId, feature.id);
    await request(recordPath + '/' + requirement.id + '/decision', 200, { method: 'PUT', body: { decision: 'approved', revision: 1 } });
    const revised = await request(recordPath + '/' + requirement.id, 200, { method: 'PATCH', body: {
      revision: 1, title: requirement.title, body: 'Two seats and a wait message.', criteria: requirement.criteria
    } });
    assert.equal(revised.approvedRevision, 1);
    assert.equal(revised.criteria[0].id, requirement.criteria[0].id);
    assert.equal((await request(recordPath + '/' + requirement.id + '/history', 200)).items[0].decision, 'approved');
    assert.equal((await request(recordPath, 200)).items[0].revision, 2);
    const change = await post(recordPath, { kind: 'change', title: 'Change capacity wording', body: 'Clarify the full-room message.' });
    await request(tracePath + change.id, 200, { method: 'PUT', body: { kind: 'affects', targetId: requirement.id } });
    await request(recordPath + '/' + change.id + '/decision', 200, { method: 'PUT', body: { decision: 'approved', revision: 1 } });
    assert.equal((await request(tracePath + change.id, 200)).items[0].targetRevision, 2);
    assert.equal((await request(recordPath + '/' + requirement.id, 200)).approvedRevision, 1);
    const page = await request(recordPath + '?limit=1',200);
    assert.equal(page.total,2);
    const filtered = await request(recordPath + '?q=CAPACITY&status=approved&kind=change&limit=1',200);
    assert.equal(filtered.total,1);
    assert.equal(filtered.items[0].id,change.id);
    assert.equal((await request(recordPath + '?q=' + requirement.id + '&status=draft',200)).total,1);
    assert.equal((await request(recordPath + '?after=' + page.nextAfter,200)).total,2);
    assert.equal((await request(recordPath + '?q=%25',200)).total,0);
    for (const invalid of ['kind=task','status=unknown','q=a&q=b','q=' + 'a'.repeat(161)]) {
      await request(recordPath + '?' + invalid,400);
    }
    const casesPath = '/projects/' + project.id + '/test-cases';
    const runsPath = '/projects/' + project.id + '/test-runs';
    const procedure = { title: 'Room capacity', description: 'Verify the room limit.', required: true,
      criteria: [{ recordId: requirement.id, criterionId: requirement.criteria[0].id }],
      steps: [{ action: 'Join as third user', description: 'Two seats occupied', expected: 'Join rejected' }] };
    const taskCase = await post(casesPath, { ...procedure, workId: task.id });
    const featureCase = await post(casesPath, { ...procedure, workId: feature.id, title: 'Integrated room capacity' });
    assert.equal((await request(casesPath + '?recordId=' + requirement.id, 200)).items.length, 2);
    const run = await post(runsPath, { title: 'Room checks', environment: 'Demo', buildRef: 'working tree', caseIds: [taskCase.id,featureCase.id] });
    assert.equal(run.executions.length, 2);
    const findCases = query => request(casesPath + '?' + query,200);
    assert.deepEqual((await findCases('limit=1&required=true&q=INTEGRATED&recordId=' + requirement.id)).items.map(c=>c.id),[featureCase.id]);
    assert.equal((await findCases('q=capacity&required=false')).items.length,0);
    assert.equal((await findCases('q=' + task.id + '&workId=' + task.id)).items[0].id,taskCase.id);
    assert.equal((await request(runsPath + '?status=open&q=DEMO',200)).items[0].id,run.id);
    assert.equal((await request(runsPath + '?status=finalized',200)).items.length,0);
    await request(casesPath+'?required=bad',400);
    await request(runsPath+'?q=one&q=two',400);
    await request(runsPath+'?status=bad',400);
    const executionPath = item => runsPath + '/' + run.id + '/executions/' + item.id;
    const writeResult = (item, code, verdict, step=1) => request(executionPath(item) + '/steps/' + step, code, {
      method: 'PUT', body: { revision:item.revision, verdict, actual:'Observed outcome', evidence:['REVIEW.md'] }
    });
    const finish = (item, revision) => request(executionPath(item) + '/finalize', 200, { method:'POST', body:{revision} });
    await writeResult(run.executions[0],404,'pass',2);
    const failing = await writeResult(run.executions[0],200,'partial_fail');
    assert.equal((await finish(run.executions[0],failing.revision)).verdict,'fail');
    await writeResult(run.executions[0],409,'pass');
    const passing = await writeResult(run.executions[1],200,'pass');
    assert.equal((await finish(run.executions[1],passing.revision)).verdict,'pass');
    const revisedCase = await post(casesPath + '/' + run.executions[0].caseId + '/revisions', { ...procedure,revision:1 });
    assert.equal(revisedCase.revision,2);
    const retryAttempt = await post(runsPath + '/' + run.id + '/executions', { caseId:run.executions[0].caseId,revision:run.revision });
    assert.equal(retryAttempt.attempt,2);
    assert.equal(retryAttempt.caseRevision,2);
    const retryResult = await writeResult(retryAttempt,200,'pass');
    await finish(retryAttempt,retryResult.revision);
    const closed = await request(runsPath + '/' + run.id + '/finalize',200,{method:'POST',body:{revision:2}});
    assert.equal(closed.verdict,'pass');
    assert.equal((await request(runsPath+'?status=finalized&q=working',200)).items[0].id,run.id);
    assert.equal(closed.executions.find(item => item.id === run.executions[0].id).caseRevision,1);
    assert.deepEqual(closed.executions.find(item => item.id === retryAttempt.id).results[0].evidence,['REVIEW.md']);
    await request('/projects/' + other.id + '/test-runs/' + run.id,404);
    assert.equal((await request(tracePath + requirement.id,200)).tests[0].latest.verdict,'pass');
    const renamed = await request(work + '/' + task.id,200,{method:'PATCH',body:{revision:edited.revision,title:'Two seats'}});
    assert.equal(renamed.workRevision,task.workRevision);
    await transition(edited,'complete',409);
    const completed = await transition(renamed);
    assert.equal((await getItem(part)).state,'done');
    const doneFeature = await transition(await getItem(feature));
    assert.equal(doneFeature.state,'done');
    for (const url of [work+'/'+part.id,work+'/'+task.id,casesPath+'/'+taskCase.id,runsPath+'/'+run.id]) {
      assert.ok((await request(url+'/deletion-check',200)).blocked);
    }
    await request('/projects/'+project.id+'/bin',409,{method:'POST',key:'protected-result',body:{
      objectId:run.id,objectType:'testRun',expectedRevision:closed.revision,reason:'Must retain current results'}});
    assert.equal((await getItem(feature)).state,'done');
    const draft = await post(runsPath,{title:'Regression',environment:'Demo',buildRef:'tree',caseIds:[taskCase.id,featureCase.id]});
    const attempt = draft.executions.find(e => e.caseId === taskCase.id);
    const recordAttempt = async (runId,e,verdict,evidence=[]) => {
      const path = runsPath + '/' + runId + '/executions/' + e.id;
      const result = await request(path + '/steps/1',200,{method:'PUT',body:{revision:1,actual:'Checked',verdict,evidence}});
      return request(path + '/finalize',200,{method:'POST',body:{revision:result.revision}});
    };
    assert.equal((await getItem(task)).state,'done');
    await recordAttempt(draft.id,attempt,'partial_pass');
    for (const item of [task,part,feature]) assert.equal((await getItem(item)).state,'in_progress');
    assert.equal((await getItem(task)).completion.blockers[0].verdict,'partial_pass');
    assert.ok((await getItem(feature)).completion.blockers.some(b => b.code==='stale_test'));
    await transition(completed,'complete',409);
    const rev = await request(casesPath + '/' + taskCase.id,200);
    await post(casesPath + '/' + taskCase.id + '/revisions',{...procedure,revision:rev.revision,steps:[{...procedure.steps[0],evidenceRequired:true}]});
    const staleCase = (await getItem(task)).completion.blockers[0];
    assert.equal(staleCase.code,'stale_test');
    assert.equal(staleCase.previous.executionId,attempt.id);
    assert.equal(staleCase.previous.caseRevision+1,staleCase.caseRevision);
    assert.equal(staleCase.previous.workRevision,staleCase.workRevision);
    const checks = () => post(runsPath,{title:'Proof',environment:'Demo',buildRef:'tree',caseIds:[taskCase.id]});
    const missing = await checks();
    await recordAttempt(missing.id,missing.executions[0],'pass');
    assert.equal((await transition(await getItem(task),'complete',409)).blockers[0].code,'missing_evidence');
    const proof = await checks();
    await recordAttempt(proof.id,proof.executions[0],'pass',['proof.md']);
    const readyTask = await getItem(task);
    const race = await checks();
    const racePath = runsPath + '/' + race.id + '/executions/' + race.executions[0].id;
    await request(racePath + '/steps/1',200,{method:'PUT',body:{revision:1,actual:'Failed',verdict:'fail',evidence:['failure.md']}});
    await Promise.all([transition(readyTask,'complete',[200,409]),request(racePath + '/finalize',200,{method:'POST',body:{revision:2}})]);
    await request('/projects/'+project.id+'/bin',409,{method:'POST',key:'failed-attempt',body:{
      objectId:race.id,objectType:'testRun',expectedRevision:race.revision,reason:'Must not expose earlier pass'}});
    assert.equal((await getItem(task)).completion.canComplete,false);
    assert.equal((await getItem(task)).state,'in_progress');
    const priorTask = await getItem(task);
    const changed = await transition(priorTask,'implementation_changed');
    assert.equal(changed.workRevision,priorTask.workRevision+1);
    assert.equal(changed.completion.blockers[0].code,'stale_test');
    assert.equal(changed.completion.blockers[0].previous.workRevision,priorTask.workRevision);
    assert.equal(changed.completion.blockers[0].workRevision,changed.workRevision);
    const staleTrace = await request(tracePath + task.id,200);
    assert.equal(staleTrace.tests[0].latest,null);
    const mixed = await post(runsPath,{title:'Mixed verdicts',environment:'Demo',buildRef:'tree',caseIds:[taskCase.id,featureCase.id]});
    for (const e of mixed.executions) await recordAttempt(mixed.id,e,e.caseId===taskCase.id ? 'pass' : 'fail',['proof.md']);
    assert.equal((await request(runsPath + '/' + mixed.id,200)).verdict,'fail');
    assert.equal((await transition(changed)).state,'done');
    const failedFeature = await getItem(feature);
    assert.equal((await transition(failedFeature,'complete',409)).blockers[0].caseId,featureCase.id);
    await transition(await getItem(task),'reopen');
    assert.equal((await getItem(part)).state,'in_progress');
    await request('/projects/' + other.id + '/trace/' + requirement.id, 404);
    assert.equal(project.location, 'D:\\Demo');
    for (const body of [{},{user_type:'none'},{user_type:'human',username:'reserved'}]) {
      await request('/invitations',400,{method:'POST',body});
    }
    await request('/users',400,{method:'POST',body:{username:'missing',displayName:'Missing'}});
    const service = await post('/invitations',{user_type:'service_account'});
    const servicePath = new URL(service.url).pathname.slice('/api/v1'.length);
    const submitService = (status,body={}) => request(servicePath,status,{method:'POST',token:null,body});
    await submitService(400,{username:'build',displayName:'Build',user_type:'human'});
    const serviceRequest = await submitService(202,{username:'build',displayName:'Build'});
    await request('/users',409,{method:'POST',body:{username:'BUILD',displayName:'Other',user_type:'human'}});
    await request('/registration-requests/'+serviceRequest.requestId+'/decision',200,{method:'PUT',body:{decision:'approved'}});
    const claims = await Promise.all([submitService([201,404]),submitService([201,404])]);
    assert.equal(claims.filter(c=>c?.token).length,1);
    const account = claims.find(c=>c?.token);
    const actor = await request('/identity',200,{token:account.token});
    assert.equal(actor.category,'user');
    assert.equal(actor.user_type,'service_account');
    await request('/me/profile',401,{token:null});
    assert.deepEqual(await request('/me/profile',200),{id:'owner',category:'owner',displayName:'Application Owner',memberships:[]});
    const self=await request('/me/profile',200,{token:account.token});
    assert.equal(self.id,account.id);
    assert.deepEqual(Object.keys(self).sort(),['category','description','displayName','id','memberships','user_type','username']);
    const detail = '/users/'+account.id;
    for (const endpoint of ['/users',detail]) await request(endpoint,403,{token:account.token});
    await request(detail,403,{token:account.token,method:'PATCH',body:{displayName:'Denied'}});
    const updatedUser = await request(detail,200,{method:'PATCH',body:{displayName:'Build Bot',description:'Automation'}});
    assert.equal(updatedUser.displayName,'Build Bot');
    assert.equal(updatedUser.credentials[0].verifier,undefined);
    assert.equal(updatedUser.token,undefined);
    assert.deepEqual(updatedUser.memberships,[]);
    const matches = await request('/users?search=bot&status=active&user_type=service_account',200);
    assert.deepEqual(matches.map(u=>u.id),[account.id]);
    await request('/users',409,{method:'POST',body:{username:'BUILD',displayName:'Other',user_type:'human'}});
    const invitation = await post('/invitations',{user_type:'ai'});
    const registrationPath = new URL(invitation.url).pathname.slice('/api/v1'.length);
    await request(registrationPath, 405, { token: null });
    const submitRegistration = (code, body = {}) => request(registrationPath, code, { method: 'POST', token: null, body });
    const [first, second] = await Promise.all([
      submitRegistration(202, { username:'alpha',displayName:'Demo AI A' }),
      submitRegistration(202, { username:'alpha',displayName:'Demo AI A' })
    ]);
    assert.equal(first.status, 'registered_for_approval');
    assert.equal(first.requestId, second.requestId);
    assert.equal(first.token, undefined);
    const pending = await request('/registration-requests', 200);
    assert.deepEqual(pending.requests.map(item => item.id), [first.requestId]);
    await request('/registration-requests/' + first.requestId + '/decision', 200, { method: 'PUT', body: { decision: 'approved' } });
    const alpha = await submitRegistration(201);
    await submitRegistration(404);
    const blockedInvite = await post('/invitations',{user_type:'ai'});
    const blockedPath = new URL(blockedInvite.url).pathname.slice('/api/v1'.length);
    const blocked = await request(blockedPath, 202, { method: 'POST', token: null, body: { username:'reject',displayName:'Reject demo' } });
    await request('/registration-requests/' + blocked.requestId + '/decision', 200, { method: 'PUT', body: { decision: 'rejected' } });
    await request(blockedPath,404,{method:'POST',token:null,body:{}});
    const beta = await post('/users', { username:'beta',displayName:'Demo AI B',user_type:'human' });
    await request(work, 404, { token: beta.token });
    await request(recordPath, 404, { token: beta.token });
    await request(casesPath, 404, { token: beta.token });
    await request(recordPath + '/' + requirement.id + '/decision', 403, { method: 'PUT', token: beta.token, body: { decision: 'approved', revision: 2 } });
    assert.notEqual(alpha.token, beta.token);
    await request('/projects', 401, { token: null });
    await request('/projects', 401, { token: randomBytes(32).toString('base64url') });
    await request('/projects', 403, { token: alpha.token, method: 'POST', body: {} });
    await request('/projects', 403, { origin: 'https://example.invalid' });
    const markdown = 'Review evidence.\n'.repeat(8000);
    const reviewer = await post('/roles', { name: 'Reviewer', tag: 'reviewer', description: 'Review', responsibilitiesMarkdown: markdown });
    const builder = await post('/roles', { name: 'Builder', tag: 'builder', description: 'Build', responsibilitiesMarkdown: 'Build approved changes.' });
    await request('/roles/catalog', 403, { token: alpha.token });
    assert.deepEqual(await request('/roles/catalog', 200), [
      { id: builder.id, name: 'Builder', tag: 'builder' },
      { id: reviewer.id, name: 'Reviewer', tag: 'reviewer' }
    ]);
    assert.equal((await request('/roles?name=REVIEWER', 200)).responsibilitiesMarkdown, markdown);
    assert.equal((await request('/roles?name=REVIEWER', 200, { token: alpha.token })).responsibilitiesMarkdown, undefined);
    assert.equal((await request('/roles?tag=reviewer', 200, { token: alpha.token })).id, reviewer.id);
    const assign = (p, ai, role) => request('/projects/' + p.id + '/assignments/' + ai.id, 200, { method: 'PUT', body: { roleId: role.id } });
    const ask = (status, token, body) => request('/access-requests', status, { token, method: 'POST', body });
    const decide = (item, decision, status = 200) => request('/access-requests/' + item.id + '/decision', status, { method: 'PUT', body: { decision } });
    assert.deepEqual(await request('/projects', 200, { token: alpha.token }), []);
    await ask(404, alpha.token, { kind: 'role', projectId: project.id, roleTag: reviewer.tag });
    const membership = await ask(201, alpha.token, { kind: 'project', projectId: project.id });
    assert.equal((await ask(200, alpha.token, { kind: 'project', projectId: project.id })).id, membership.id);
    assert.deepEqual((await request('/access-requests', 200, { token: beta.token })).requests, []);
    await decide(membership, 'approved');
    assert.equal((await request('/projects/' + project.id + '/assignment', 200, { token: alpha.token })).role, null);
    const roleRequest = await ask(201, alpha.token, { kind: 'role', projectId: project.id, roleTag: reviewer.tag });
    await decide(roleRequest, 'approved');
    const replacement = await ask(201, alpha.token, { kind: 'role', projectId: project.id, roleTag: builder.tag });
    await decide(replacement, 'rejected');
    assert.equal((await request('/projects/' + project.id + '/assignment', 200, { token: alpha.token })).role.id, reviewer.id);
    await request('/projects/' + project.id + '/members/' + beta.id, 200, { method: 'PUT' });
    await request('/projects/' + other.id + '/members/' + beta.id, 200, { method: 'PUT' });
    const memberPath = '/projects/'+project.id+'/members';
    const summaryPath = '/projects/'+project.id+'/summary';
    for (const endpoint of [memberPath,summaryPath]) await request(endpoint,403,{token:alpha.token});
    await request('/projects/missing/members',404);
    await request('/projects/missing/summary',404);
    assert.deepEqual(await request('/projects/'+other.id+'/summary',200),{memberCount:1,roleCount:0,requirementCount:0});
    const directoryRows = await request(memberPath,200);
    assert.equal(directoryRows.length,2);
    assert.deepEqual(Object.keys(directoryRows[0]).sort(),['displayName','id','roleId','roleName','roleTag','user_type','username']);
    assert.equal(directoryRows.find(r=>r.id===beta.id).roleId,null);
    await assign(project, beta, reviewer);
    assert.deepEqual(await request(summaryPath,200),{memberCount:2,roleCount:1,requirementCount:1});
    await assign(project, beta, builder);
    assert.equal((await request(summaryPath,200)).roleCount,2);
    assert.equal((await request(memberPath,200)).find(r=>r.id===beta.id).roleTag,builder.tag);
    await assign(other, beta, reviewer);
    const path = '/projects/' + project.id;
    const memberProfile = await request('/users/'+beta.id,200);
    assert.equal(memberProfile.memberships.find(m=>m.projectId===project.id).roleId,builder.id);
    const inbox = path + '/messages';
    assert.equal((await request(path + '/assignment', 200, { token: beta.token })).role.id, builder.id);
    await request('/projects/' + other.id + '/messages', 404, { token: alpha.token });
    const key = randomUUID();
    const send = (status, body, options = {}) => request(inbox, status, { method: 'POST', body, key: randomUUID(), ...options });
    const general = await send(201, { summary: 'General demo' }, { key });
    const retry = await send(200, { summary: 'General demo' }, { key });
    assert.equal(retry.id, general.id);
    assert.ok(Number.isSafeInteger(general.createdAt) && general.createdAt > 0);
    assert.equal(retry.createdAt, general.createdAt);
    await send(409, { summary: 'Changed' }, { key });
    const targeted = await send(201, { summary: 'Review this', targetRoleId: reviewer.id, evidenceRefs: ['README.md'] });
    const searchPath = inbox+'?q=readme.md&delivery=role&limit=1&order=latest';
    assert.deepEqual((await request(searchPath,200,{token:alpha.token})).messages.map(m=>m.id),[targeted.id]);
    assert.deepEqual(await request(searchPath,200,{token:beta.token}),{messages:[],nextBefore:null});
    await request(inbox+'?delivery=invalid',400);
    await request(inbox+'?q=one&q=two',400);
    await request('/registration-requests?scope=all',403,{token:alpha.token});
    assert.ok((await request('/registration-requests?scope=all',200)).requests.some(r=>r.status==='claimed'));
    const reply = await send(201, { summary: 'Reviewed', parentId: targeted.id }, { token: alpha.token });
    assert.equal(reply.targetRoleId, reviewer.id);
    await send(404, { summary: 'Unavailable parent', parentId: targeted.id }, { token: beta.token });
    const unread = token => request(inbox + '?unread=true', 200, { token });
    const initialHeaders = (await unread(alpha.token)).messages;
    assert.equal(initialHeaders.find(message => message.id === general.id).recipientLabel, 'Everyone');
    const targetedHeader = initialHeaders.find(message => message.id === targeted.id);
    assert.equal(targetedHeader.senderLabel, 'Owner');
    assert.equal(targetedHeader.recipientLabel, 'Demo AI A (reviewer)');
    assert.deepEqual((await unread(alpha.token)).messages.map(m => m.id), [general.id, targeted.id]);
    assert.deepEqual((await unread(beta.token)).messages.map(m => m.id), [general.id]);
    const links = '/users/' + beta.id + '/credential-links';
    const credentials = '/users/' + beta.id + '/credentials';
    await request(links, 403, { token: alpha.token, method: 'POST', body: { environmentLabel: 'Unauthorized' } });
    await request(credentials, 403, { token: beta.token });
    const transfer = await request(links, 201, { method: 'POST', body: { environmentLabel: 'Review workspace' } });
    const claimPath = new URL(transfer.url).pathname.slice('/api/v1'.length);
    await request(claimPath, 405, { token: null });
    const extra = await request(claimPath, 201, { token: null, method: 'POST', body: {} });
    await request(claimPath, 404, { token: null, method: 'POST', body: {} });
    assert.equal(extra.id, beta.id);
    assert.equal((await request('/identity', 200, { token: extra.token })).id, beta.id);
    assert.equal((await request(path + '/assignment', 200, { token: extra.token })).role.id, builder.id);
    assert.deepEqual(await unread(extra.token), await unread(beta.token));
    const listed = await request(credentials, 200);
    assert.ok(listed.some(item => item.id === extra.credentialId && item.environmentLabel === 'Review workspace'));
    assert.ok(listed.every(item => !('token' in item) && !('verifier' in item)));
    await request(credentials + '/' + extra.credentialId, 200, { method: 'DELETE' });
    await request('/identity', 401, { token: extra.token });
    await request('/identity', 200, { token: beta.token });
    await request(inbox + '/' + targeted.id + '/read', 404, { token: beta.token, method: 'PUT' });
    for (let count = 0; count < 2; count++) {
      await request(inbox + '/' + general.id + '/read', 200, { token: alpha.token, method: 'PUT' });
    }
    const binPath = path+'/bin';
    const protectedRecord = await request(recordPath+'/'+requirement.id+'/deletion-check',200);
    assert.ok(protectedRecord.blockers.some(b=>b.id===taskCase.id));
    assert.ok(protectedRecord.blockers.some(b=>b.id===change.id));
    const deletion = {objectType:'requirement',objectId:requirement.id,expectedRevision:protectedRecord.revision,reason:'Duplicate'};
    const move = (body,status,key='move-1')=>request(binPath,status,{method:'POST',body,key});
    assert.ok((await move(deletion,409)).blocked);
    const temp = await post(recordPath,{kind:'requirement',title:'Temporary draft',body:'First'});
    const tempPath = recordPath+'/'+temp.id;
    await request(tempPath,200,{method:'PATCH',body:{title:'Temporary draft',body:'Second',revision:1}});
    deletion.objectId=temp.id;
    deletion.expectedRevision=2;
    await move({...deletion,reason:'  '},400);
    await move({...deletion,expectedRevision:1},409);
    await request('/projects/'+other.id+'/bin',404,{method:'POST',body:deletion,key:'wrong-project'});
    const activeCount = (await request(recordPath,200)).total;
    const archived = await move(deletion,201);
    assert.equal((await move(deletion,200)).id,archived.id);
    await move(deletion,409,'duplicate');
    const binEntry='/bin/'+archived.id;
    for (const [url,method] of [['/bin','GET'],[binEntry,'GET'],[tempPath+'/deletion-check','GET'],[binPath,'POST'],[binEntry+'/restore','POST']]) {
      await request(url,403,{token:beta.token,method});
    }
    for(const url of [tempPath,tempPath+'/history',path+'/trace/'+temp.id]) await request(url,404);
    await request(tempPath,404,{method:'PATCH',body:{title:'Hidden',body:'No',revision:2}});
    const hidden = await request(recordPath+'?q='+temp.id,200);
    assert.equal(hidden.total,0);
    assert.equal(hidden.projectTotal,activeCount-1);
    assert.equal((await request('/bin?projectId='+other.id,200)).items.length,0);
    await stop();
    await start(true);
    const archivedDetail=await request(binEntry,200);
    assert.equal(archivedDetail.deletedBy,'owner');
    assert.deepEqual(archivedDetail.history.items.map(v=>v.body),['First','Second']);
    assert.equal((await request('/bin?q=temporary&objectType=requirement',200)).items[0].id,archived.id);
    const restored=await request(binEntry+'/restore',200,{method:'POST'});
    assert.equal(restored.restoredBy,'owner');
    await request(binEntry+'/restore',409,{method:'POST'});
    await move(deletion,409);
    assert.equal((await request(tempPath,200)).revision,2);
    assert.equal((await request('/bin',200)).items.length,0);
    const secondDeletion=await move(deletion,201,'move-2');
    assert.notEqual(secondDeletion.id,archived.id);
    const spec=await post(recordPath,{kind:'specification',title:'Extra record',body:'Example'});
    const recent=await move({...deletion,objectId:spec.id,objectType:'specification',expectedRevision:1},201,'spec');
    const newest=await request('/bin?limit=1',200);
    assert.equal(newest.items[0].id,recent.id);
    assert.equal((await request('/bin?after='+newest.nextAfter,200)).items[0].id,secondDeletion.id);
    await request(binEntry+'/restore',409,{method:'POST'});
    await request(tempPath,404);
    await request('/bin/'+secondDeletion.id+'/restore',200,{method:'POST'});
    await request('/bin/'+recent.id+'/restore',200,{method:'POST'});
    console.log('Bin access, dependencies, history, restart, retries and restore passed.');
    {
      const base='/projects/'+other.id;
      const make=(type,parentId=null)=>post(base+'/work-items',{type,parentId,title:type,description:'Archived example',assigneeId:'owner'});
      const pack=await make('package');
      const feat=await make('feature',pack.id);
      const piece=await make('part',feat.id);
      const unit=await make('task',piece.id);
      const tc=await post(base+'/test-cases',{...procedure,workId:unit.id,criteria:[]});
      const tr=await post(base+'/test-runs',{title:'Temporary',environment:'local',buildRef:'v1',caseIds:[tc.id]});
      const step=base+'/test-runs/'+tr.id+'/executions/'+tr.executions[0].id+'/steps/1';
      const result={method:'PUT',body:{revision:1,actual:'Observed',verdict:'fail',evidence:['saved.txt']}};
      await request(step,200,result);
      await request(base+'/bin',409,{method:'POST',key:'stale-attempt',body:{objectType:'testRun',
        objectId:tr.id,expectedRevision:tr.revision,expectedAttemptVersion:1,reason:'Old attempt'}});
      const archive=async (item,kind=item.type,status=201)=>{
        const collection=kind==='testCase'?'test-cases':kind==='testRun'?'test-runs':'work-items';
        const url=base+'/'+collection+'/'+item.id;
        const check=await request(url+'/deletion-check',200);
        assert.equal(check.blocked,status===409);
        const entry=await request(base+'/bin',status,{method:'POST',key:'archive-'+item.id,body:{
          objectType:kind,objectId:item.id,expectedRevision:check.revision,reason:'Temporary example'}});
        if (status===201) {
          await request(url,404);
          assert.ok(!(await request(base+'/'+collection,200)).items.some(row=>row.id===item.id));
          await request(url+'/deletion-check',404);
          return (await request('/bin/'+entry.id,200));
        }
      };
      const recover=(entry,status=200)=>request('/bin/'+entry.id+'/restore',status,{method:'POST'});
      await archive(tc,'testCase',409);
      await archive(unit,'task',409);
      const runEntry=await archive(tr,'testRun');
      assert.deepEqual(runEntry.history.items[0].results[0].evidence,['saved.txt']);
      await request(step,404,result);
      const caseEntry=await archive(tc,'testCase');
      assert.equal(caseEntry.history.items[0].steps[0].action,procedure.steps[0].action);
      await recover(runEntry,409);
      const workEntries=[];
      for(const item of [unit,piece,feat,pack,await make('bug'),await make('issue')]) workEntries.push(await archive(item));
      await recover(caseEntry,409);
      await recover(workEntries[0],409);
      for(const item of workEntries.reverse()) await recover(item);
      await recover(caseEntry);
      await recover(runEntry);
      const restoredRun=await request(base+'/test-runs/'+tr.id,200);
      assert.equal(restoredRun.executions[0].results[0].actual,'Observed');
      assert.notEqual((await request(base+'/work-items/'+unit.id,200)).state,'done');
      const fresh=await post(base+'/test-runs',{title:'Fresh',environment:'local',buildRef:'v2',caseIds:[tc.id]});
      const exec=base+'/test-runs/'+fresh.id+'/executions/'+fresh.executions[0].id;
      await request(exec+'/steps/1',200,{method:'PUT',body:{...result.body,verdict:'pass'}});
      await request(exec+'/finalize',200,{method:'POST',body:{revision:2}});
      const unitUrl=base+'/work-items/'+unit.id;
      const currentUnit=await request(unitUrl,200);
      await request(unitUrl+'/transition',200,{method:'POST',body:{revision:currentUnit.revision,action:'complete'}});
      const sibling=await make('task',piece.id);
      await archive(sibling,'task',409);
      assert.notEqual((await request(base+'/work-items/'+piece.id,200)).state,'done');
      console.log('Work hierarchy, pinned tests, evidence and ordered restore passed.');
    }
    assert.deepEqual((await unread(alpha.token)).messages.map(m => m.id), [targeted.id]);
    assert.deepEqual((await unread(beta.token)).messages.map(m => m.id), [general.id]);
    const gamma = await post('/users', { username:'gamma',displayName:'Second reviewer',user_type:'service_account' });
    await verifyDelivery(request,path,alpha,beta,gamma,async () => {
      await stop();
      await start();
      const refreshed = await fetch(base + '/help');
      assert.equal(refreshed.status,200);
      assert.match(await refreshed.text(),/implementation_changed/);
    });
    await request(path + '/roles', 404, { token: gamma.token });
    await request(path + '/members/' + gamma.id, 200, { method: 'PUT' });
    const roles = await request(path + '/roles', 200, { token: gamma.token });
    assert.deepEqual(roles.map(role => role.tag), ['builder', 'reviewer']);
    await assign(project, gamma, reviewer);
    const directory = await request(path + '/roles', 200, { token: beta.token });
    assert.equal(directory.find(item => item.id === reviewer.id).activeParticipantCount, 2);
    const original = await send(201, { summary: 'Both reviewers', targetRoleId: reviewer.id }, { token: beta.token });
    assert.equal((await unread(gamma.token)).messages.find(message => message.id === original.id).recipientLabel, 'reviewer (2 members)');
    for (const ai of [alpha, gamma]) {
      assert.ok((await unread(ai.token)).messages.some(message => message.id === original.id));
    }
    const key2 = randomUUID();
    const direct = { summary: 'Only the author gets this', parentId: original.id, replyMode: 'author' };
    const answer = await send(201, direct, { token: alpha.token, key: key2 });
    assert.equal(answer.recipientId, beta.id);
    assert.equal(answer.delivery, 'author');
    const directQuery = inbox+'?delivery=author&q=Only%20the%20author';
    assert.deepEqual((await request(directQuery,200,{token:gamma.token})).messages,[]);
    assert.equal((await request(directQuery,200,{token:beta.token})).messages[0].id,answer.id);
    assert.equal((await send(200, direct, { token: alpha.token, key: key2 })).id, answer.id);
    assert.ok((await unread(beta.token)).messages.some(message => message.id === answer.id));
    const directHeader = (await unread(beta.token)).messages.find(message => message.id === answer.id);
    assert.equal(directHeader.senderLabel, 'Demo AI A (reviewer)');
    assert.equal(directHeader.recipientLabel, 'Demo AI B (builder)');
    assert.ok(!(await request(inbox, 200, { token: gamma.token })).messages.some(message => message.id === answer.id));
    await request(inbox + '/' + answer.id + '/read', 404, { token: gamma.token, method: 'PUT' });
    await send(404, { summary: 'Bystander', parentId: answer.id, replyMode: 'author' }, { token: gamma.token });
    await send(400, { summary: 'Cannot widen', parentId: answer.id }, { token: beta.token });
    const toOwner = await send(201, { summary: 'Owner only', parentId: general.id, replyMode: 'author' }, { token: beta.token });
    assert.equal(toOwner.recipientId, 'owner');
    await request(path + '/members/' + alpha.id, 200, { method: 'DELETE' });
    await decide(membership, 'approved');
    await request(inbox, 404, { token: alpha.token });
    const pendingTransfer = await request(links, 201, { method: 'POST', body: { environmentLabel: 'Pending' } });
    await request('/users/' + beta.id + '/revoke', 200, { method: 'POST' });
    assert.deepEqual(await request('/projects/'+other.id+'/members',200),[]);
    assert.equal((await request('/projects/'+other.id+'/summary',200)).memberCount,0);
    assert.ok((await request(memberPath,200)).every(row=>row.id!==beta.id && row.id!==alpha.id));
    await send(404, { summary: 'No recipient', parentId: original.id, replyMode: 'author' }, { token: gamma.token });
    await assign(project, gamma, builder);
    const history = (await request(inbox, 200)).messages;
    assert.equal(history.find(message => message.id === targeted.id).recipientLabel, 'reviewer (no active recipients)');
    assert.equal(history.find(message => message.id === answer.id).senderLabel, 'Demo AI A');
    await request(inbox + '?order=latest&after=1', 400);
    await request(inbox + '?before=1', 400);
    await request(inbox + '?order=latest&before=1&before=2', 400);
    const ids = [];
    let before = null;
    do {
      const page = await request(inbox + '?order=latest&limit=2' + (before === null ? '' : '&before=' + before), 200);
      ids.push(...page.messages.map(message => message.id));
      before = page.nextBefore;
    } while (before !== null);
    assert.deepEqual(ids, history.map(message => message.id).reverse());
    const gammaLatest = await request(inbox + '?order=latest&unread=true', 200, { token: gamma.token });
    assert.ok(!gammaLatest.messages.some(message => message.id === answer.id));
    await request(new URL(pendingTransfer.url).pathname.slice('/api/v1'.length), 404, { token: null, method: 'POST', body: {} });
    await request(inbox, 401, { token: beta.token });
  } finally {
    await stop();
    await rm(directory, { recursive: true });
  }
}
