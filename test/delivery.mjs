import assert from 'node:assert/strict';

// Only the approval decisions use owner credentials.
export async function verifyDelivery(request, project, reviewer, builder, outsider, restart) {
  const call = (actor, path, method='GET', body, status=200) =>
    request(project + path,status,{token:actor.token,method,body});
  const create = (actor,path,body) => call(actor,path,'POST',body,201);
  const approve = record => request(project + '/records/' + record.id + '/decision',200,{
    method:'PUT',body:{revision:record.revision,decision:'approved'}
  });
  const link = (from,kind,to) => call(builder,'/trace/' + from.id,'PUT',{kind,targetId:to.id});
  const work = (type,title,parent,assignee=builder) => create(builder,'/work-items',{
    type,title,description:title,parentId:parent?.id,assigneeId:assignee.id
  });
  const read = item => call(reviewer,'/work-items/' + item.id);
  const move = async (actor,item,action='complete',status=200) =>
    call(actor,'/work-items/' + item.id + '/transition','POST',{action,revision:(await read(item)).revision},status);

  const req = await create(reviewer,'/records',{kind:'requirement',title:'Private chat',
    body:'Two seats per room',criteria:[{text:'Two users join'},{text:'A third user is rejected'}]});
  await approve(req);
  const change = await create(builder,'/records',{kind:'change',title:'Explain rejection',body:'Show Room full'});
  await link(change,'affects',req);
  await approve(change);
  const revision = await call(reviewer,'/records/' + req.id,'PATCH',{revision:1,title:req.title,
    body:'Two seats. Show Room full to a third user.',criteria:[req.criteria[0],{...req.criteria[1],text:'Third user sees Room full'}]});
  assert.equal(revision.approvedRevision,1);
  assert.equal((await approve(revision)).approvedRevision,2);
  const feature = await work('feature','Private chat',null,reviewer);
  const plan = await create(builder,'/records',{kind:'plan',title:'Seat allocation',body:'Check capacity before admission.'});
  await link(plan,'plans',feature);
  await link(feature,'implements',revision);
  const part = await work('part','Admission',feature);
  const first = await work('task','Allocate two seats',part);
  const second = await work('task','Reject third user',part);
  const cases = await Promise.all([first,second,feature].map((item,i) => create(reviewer,'/test-cases',{
    workId:item.id,title:item.title,description:'Verify ' + item.title,required:true,
    criteria:revision.criteria.filter((_,j) => i===2 || i===j).map(c => ({recordId:req.id,criterionId:c.id})),
    steps:[{action:'Join chat',description:item.title,expected:i===0?'Both users admitted':'Room full',evidenceRequired:true}]
  })));
  const run = ids => create(reviewer,'/test-runs',{title:'Admission checks',environment:'Isolated',buildRef:'sample',caseIds:ids.map(c=>c.id)});
  const group = await run(cases.slice(0,2));
  const path = '/test-runs/' + group.id;
  const record = async (e,verdict) => {
    const endpoint = '/test-runs/' + e.runId + '/executions/' + e.id;
    const saved = await call(reviewer,endpoint + '/steps/1','PUT',{revision:e.revision,verdict,
      actual:verdict==='fail'?'No explanation':e.caseId===cases[0].id?'Both users admitted':'Room full',
      evidence:['sample/' + e.id + '.txt']});
    return call(reviewer,endpoint + '/finalize','POST',{revision:saved.revision});
  };
  for (const endpoint of [path,'/trace/'+req.id,'/work-items/'+feature.id,'/test-cases/'+cases[0].id]) {
    await call(outsider,endpoint,'GET',undefined,404);
  }
  await move(outsider,first,'complete',404);
  await call(outsider,path+'/executions','POST',{caseId:cases[0].id,revision:1},404);
  await record(group.executions.find(e=>e.caseId===cases[0].id),'pass');
  await record(group.executions.find(e=>e.caseId===cases[1].id),'fail');
  assert.equal((await call(builder,path)).verdict,'fail');
  assert.equal((await move(builder,second,'complete',409)).blockers[0].caseId,cases[1].id);
  const retry = await create(reviewer,path+'/executions',{caseId:cases[1].id,revision:group.revision});
  await record(retry,'pass');
  const closed = await call(reviewer,path+'/finalize','POST',{revision:2});
  assert.equal(closed.verdict,'pass');
  assert.equal(closed.executions.length,3);
  await move(builder,first);
  assert.equal((await read(part)).completion.childrenDone,1);
  await move(builder,second);
  assert.equal((await read(part)).state,'done');
  assert.equal((await move(reviewer,feature,'complete',409)).blockers[0].code,'test_not_run');
  const integration = await run([cases[2]]);
  await record(integration.executions[0],'pass');
  await call(reviewer,'/test-runs/'+integration.id+'/finalize','POST',{revision:1});
  assert.equal((await move(reviewer,feature)).state,'done');
  await restart();
  assert.equal((await read(feature)).state,'done');
  const trace = await call(builder,'/trace/'+req.id);
  assert.ok(trace.items.some(l=>l.sourceId===feature.id && l.targetRevision===2));
  assert.ok((await call(builder,'/trace/'+feature.id)).items.some(l=>l.sourceId===plan.id));
  assert.equal(trace.tests.length,3);
  for (const test of trace.tests) {
    assert.ok(test.criteria.every(c=>c.recordRevision===2));
    const {runId,executionId} = test.latest;
    const execution = (await call(builder,'/test-runs/'+runId)).executions.find(e=>e.id===executionId);
    assert.equal(execution.verdict,'pass');
    assert.deepEqual(execution.results[0].evidence,['sample/'+executionId+'.txt']);
  }
  await move(builder,second,'reopen');
  assert.equal((await read(first)).state,'done');
  for (const item of [second,part,feature]) assert.equal((await read(item)).state,'in_progress');
  const reasons = (await read(feature)).completion.blockers.map(b=>b.code);
  assert.ok(reasons.includes('stale_test') && reasons.includes('child_incomplete'));
  console.log('Delivery passed with two members, outsider denial, retry, restart, trace and reopening.');
}
