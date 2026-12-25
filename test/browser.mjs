import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const browser = process.env.PROJECT_COORDINATOR_EDGE || process.env.AI_COORDINATOR_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const temp = await mkdtemp(join(tmpdir(), 'coordinator-browser-'));
const owner = randomBytes(32).toString('hex');
const children = [];
let ws;

function launch(file, args, options) {
  const child = spawn(file, args, { windowsHide: true, ...options });
  children.push(child);
  child.on('error', () => {});
  return child;
}

async function waitFor(read, label) {
  for (let i = 0; i < 80; i++) {
    const value = await read();
    if (value) return value;
    await delay(125);
  }
  throw new Error('Timed out: ' + label);
}

try {
  const server = launch(process.execPath, ['src/server.js'], {
    env: { ...process.env, PROJECT_COORDINATOR_PORT: '0', PROJECT_COORDINATOR_DATA_DIR: join(temp, 'data'), PROJECT_COORDINATOR_OWNER_TOKEN: owner }
  });
  let output = '';
  server.stdout.on('data', chunk => { output += chunk; });
  const origin = await waitFor(() => /Listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1], 'server startup');
  console.log('Temporary app listening.');
  const profile = join(temp, 'browser');
  launch(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  const port = await waitFor(async () => {
    try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; }
    catch { return null; }
  }, 'browser startup');
  console.log('Headless Edge started.');
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(5000) })).json();
  const page = pages.find(target => target.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Browser socket timed out')), 5000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Browser socket failed')); }, { once: true });
  });
  let next = 0;
  const pending = new Map();
  ws.addEventListener('message', event => {
    const item = JSON.parse(event.data);
    pending.get(item.id)?.(item);
    pending.delete(item.id);
  });
  async function command(method, params) {
    const id = ++next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Browser command timed out')); }, 5000);
      pending.set(id, result => {
        clearTimeout(timer);
        if (result.error) reject(new Error('Browser command failed: ' + method));
        else resolve(result.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error('Browser expression failed');
    return result.result.value;
  }
  async function signOut() {
    await evaluate('document.getElementById("sign-out").click()');
    await waitFor(()=>evaluate('document.readyState==="complete" && document.querySelector("#workspace")?.hidden && !document.querySelector("#login-panel").hidden'),'signed out');
  }
  async function reloadSignedIn(mode) {
    await evaluate('document.documentElement.dataset.beforeReload="true"');
    await command('Page.reload',{ignoreCache:true});
    await waitFor(()=>evaluate('document.readyState==="complete" && !document.documentElement.dataset.beforeReload && document.querySelector("#workspace")?.hidden===false'),'restored login');
    assert.equal(await evaluate('document.getElementById("manage-menu").hidden'),mode==='user');
  }
  async function open(url) {
    if (await evaluate('document.querySelector("#workspace")?.hidden===false')) await signOut();
    await command('Page.navigate', { url: 'about:blank' });
    await waitFor(() => evaluate("location.href === 'about:blank'"), 'blank page');
    await command('Page.navigate', { url });
    await waitFor(() => evaluate("location.origin !== 'null' && document.readyState === 'complete' && !!document.querySelector('#login')"), 'page load');
  }
  async function submit(id, fields) {
    await evaluate('(() => { const form=document.getElementById(' + JSON.stringify(id) + '); for(const [key,value] of Object.entries(' + JSON.stringify(fields) + ')) form.elements[key].value=value; form.requestSubmit(); })()');
  }
  async function login(mode, token) {
    await submit('login', { mode, token });
    await waitFor(() => evaluate("!document.querySelector('#workspace').hidden"), mode + ' sign-in');
  }
  async function status(text) {
    await waitFor(() => evaluate('document.getElementById("status").textContent.includes(' + JSON.stringify(text) + ')'), text);
  }
  async function go(route) {
    if (['projects', 'roles', 'identities', 'access'].includes(route)) {
      await evaluate('document.querySelector("#manage-menu summary").click()');
    }
    if (route === 'notifications') await evaluate('document.getElementById("notifications").click()');
    await evaluate('document.querySelector("[data-route=" + ' + JSON.stringify(route) + ' + "]").click()');
    const page = ['board','backlog'].includes(route) ? 'work' : route;
    await waitFor(() => evaluate('!document.querySelector("[data-page=" + ' + JSON.stringify(page) + ' + "]").hidden'), 'page ' + route);
    if (route === 'notifications') {
      await waitFor(() => evaluate('document.getElementById("notification-state").textContent === ""'), 'notification data');
    }
  }
  async function adminClick(id) {
    await waitFor(()=>evaluate('document.getElementById('+JSON.stringify(id)+')?.disabled===false'),'enabled '+id);
    await evaluate('document.getElementById('+JSON.stringify(id)+').click()');
  }
  async function adminWrite(id,data) {
    await waitFor(()=>evaluate('document.querySelector("#admin-editor").open && !document.getElementById('+JSON.stringify(id)+').hidden'),'form '+id);
    await submit(id,data);
    await confirmWork();
  }
  async function inviteUser(type) {
    await adminClick('new-invite');
    assert.ok(await evaluate('document.getElementById("invite").disabled'));
    await evaluate('(()=>{const t=document.querySelector("#invite-form select");t.value='+JSON.stringify(type)+';t.dispatchEvent(new Event("change"));document.getElementById("invite").click()})()');
    await confirmWork();
    await status('Invitation created.');
    const url = await evaluate('document.getElementById("invite-url").value');
    assert.ok(url.startsWith(origin+'/api/v1/registrations/'));
    assert.ok(await evaluate('document.querySelector("#result-note").textContent.startsWith("'+(type==='human'?'GET':'POST')+'")'));
    await adminClick('dismiss-private');
    assert.ok(await evaluate('!document.getElementById("invite-url").value'));
    return url;
  }
  await open(origin + '/');
  console.log('Browser loaded the app.');
  await login('owner', owner);
  assert.equal(await evaluate('document.querySelector("[data-page=messages]").hidden'), false);
  await go('projects');
  await adminClick('new-project');
  await adminWrite('create-project', { name: 'Browser Demo', location: 'D:/BrowserDemo' });
  await status('Project created.');
  assert.equal(await evaluate('document.getElementById("project").value'),'');
  await adminClick('select-project');
  await waitFor(()=>evaluate('document.querySelector("#project").value!=="" && document.querySelector("#select-project").disabled'),'activate project');
  const project = await evaluate('document.getElementById("project").value');
  await go('work');
  async function workClick(id) {
    await evaluate('document.getElementById(' + JSON.stringify(id) + ').click()');
  }
  async function confirmWork() {
    await waitFor(()=>evaluate('document.querySelector("#confirm-action").open'),'confirm work');
    await workClick('confirm-yes');
  }
  async function workSave(action,fields,parent) {
    await workClick(action);
    assert.equal(await evaluate('document.querySelector("#work-editor").open'),true);
    if (parent) assert.equal(await evaluate('document.querySelector("#work-form").elements.parentId.value'),parent);
    await submit('work-form',fields);
    await confirmWork();
    await status('Work item saved.');
  }
  await waitFor(()=>evaluate('!document.querySelector("#new-work").disabled'),'work ready');
  await workSave('new-work',{type:'feature',title:'Chat feature',description:'Two participants',assigneeId:'owner'});
  await workSave('edit-work',{state:'in_progress'});
  assert.match(await evaluate('document.querySelector("#work-list").textContent'),/in progress/);
  await workSave('add-child',{title:'Room capacity',description:'Limit seats'},'FEAT-1');
  await workClick('tab-work-relations');
  await submit('work-link-form',{kind:'relates_to',targetId:'FEAT-1'});
  await confirmWork();
  await status('Relationship saved.');
  assert.match(await evaluate('document.querySelector("#work-links").textContent'),/PART-2 relates to FEAT-1/);
  await go('backlog');
  await waitFor(()=>evaluate('document.querySelector("#work-list ul ul")?.textContent.includes("PART-2")'),'backlog hierarchy');
  await evaluate('document.querySelector("#work-list .type-part button").click()');
  await waitFor(()=>evaluate('document.querySelector("#work-heading").textContent.includes("PART-2")'),'part detail');
  await workSave('add-child',{title:'Check seats',description:'Check seats'},'PART-2');
  const readTask = () => evaluate('[...["work-heading","work-meta","completion-blockers","work-family","work-links"]].map(id=>document.getElementById(id).textContent)');
  const baseline = await readTask();
  assert.match(baseline[2],/required test/);
  await workClick('collapse-tree');
  assert.equal(await evaluate('document.querySelector("#work-list ul ul").hidden'),true);
  await workClick('expand-tree');
  assert.equal(await evaluate('document.querySelector("#work-list ul ul").hidden'),false);
  await evaluate('document.querySelector("#work-search").value="Check seats"; document.querySelector("#work-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelector("#work-list ul ul ul")?.textContent.includes("TASK-3")'),'search with ancestors');
  assert.match(await evaluate('document.querySelector("#work-list").textContent'),/FEAT-1.*PART-2.*TASK-3/);
  await go('work');
  await waitFor(()=>evaluate('document.querySelector("#work-list .type-task button")!==null'),'task list');
  await evaluate('document.querySelector("#work-type").value="task";document.querySelector("#work-type").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelectorAll("#work-list article").length===1'),'filtered tasks');
  await evaluate('document.querySelector("#work-list .type-task button").click()');
  await waitFor(()=>evaluate('document.querySelector("#work-heading").textContent.includes("TASK-3") && !document.querySelector("#work-view").hidden'),'task details');
  assert.deepEqual(await readTask(),baseline);
  await evaluate('document.querySelector("#work-type").value="";document.querySelector("#work-type").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelectorAll("#work-list article").length===3'),'clear work filter');
  await go('board');
  await waitFor(()=>evaluate('document.querySelector(".kanban-columns .type-task button")!==null'),'default Tasks');
  await evaluate('document.querySelector(".kanban-columns .type-task button").click()');
  await waitFor(()=>evaluate('document.querySelector("#work-split").classList.contains("selected")'),'task drawer');
  assert.deepEqual(await readTask(),baseline);
  await workClick('close-work');
  assert.equal(await evaluate('document.activeElement.dataset.workId'),'TASK-3');
  console.log('Shared work, hierarchy, filtered lists, task drawer and focus passed.');
  await evaluate('(() => { const select=document.getElementById("board-type"); select.value="feature"; select.dispatchEvent(new Event("change")); })()');
  await waitFor(() => evaluate('document.querySelector(".kanban-columns")?.textContent.includes("FEAT-1")'), 'feature board');
  const recordsUrl = origin + '/api/v1/projects/' + project + '/records';
  async function writeRecord(payload, id = '') {
    const response = await fetch(recordsUrl + id, {
      headers:{Authorization:'Bearer ' + owner,'Content-Type':'application/json'},
      method:id ? 'PATCH' : 'POST',body:JSON.stringify(payload)
    });
    assert.equal(response.status,id ? 200 : 201);
    return (await response.json()).data;
  }
  for (let i=0;i<31;i++) await writeRecord({kind:'plan',title:'Plan ' + i,body:'Test plan'});
  const click = id => evaluate('document.getElementById(' + JSON.stringify(id) + ').click()');
  const visibleDialog = id => waitFor(() => evaluate('document.getElementById(' + JSON.stringify(id) + ').open'),id);
  await command('Emulation.setDeviceMetricsOverride',{width:1350,height:800,deviceScaleFactor:1,mobile:false});
  await go('requirements');
  await waitFor(() => evaluate('document.querySelector("#record-count").textContent==="(31)"'), 'records loaded');
  assert.equal(await evaluate('document.querySelector("#record-editor").open'),false);
  await evaluate('document.querySelector("#record-kind").value="plan"; document.querySelector("#record-kind").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelector("#record-list").children.length===30'),'filtered page');
  const pressKey = async (key,windowsVirtualKeyCode) => {
    for (const type of ['keyDown','keyUp']) await command('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode,text:key==='Enter'&&type==='keyDown'?'\r':''});
  };
  await evaluate('document.querySelector("[data-page=requirements] .divider").focus()');
  for(const [key,code,size] of [['End',35,56],['ArrowRight',39,56],['Home',36,24],['ArrowLeft',37,24],['Enter',13,32]]) {
    await pressKey(key,code);
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-valuenow")'),String(size));
  }
  await evaluate('document.getElementById("new-record").focus()');
  await pressKey('Enter',13);
  await visibleDialog('record-editor');
  assert.ok(await evaluate('document.getElementById("project").focus(); document.activeElement.closest("#record-editor")!==null'));
  await pressKey('Escape',27);
  await waitFor(()=>evaluate('document.activeElement.id==="new-record"'),'modal focus return');
  await click('new-record');
  await visibleDialog('record-editor');
  for (let i=0;i<6;i++) {
    await click('add-criterion');
    await evaluate('document.querySelector("#criteria-list").lastChild.querySelector("input").value="Criterion '+i+'"');
  }
  const draft = {kind:'requirement',title:'Two seats',body:'Only two participants can join. '.repeat(300)};
  await submit('record-form',draft);
  await visibleDialog('confirm-action');
  await click('confirm-back');
  await waitFor(()=>evaluate('!document.querySelector("#confirm-action").open'),'go back');
  await submit('record-form',draft);
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await waitFor(()=>evaluate('document.querySelector("#status").textContent || document.querySelector("#record-error").textContent'),'save outcome').then(message=>assert.equal(message,'Record saved.'));
  const requirementId = await evaluate('document.getElementById("trace-title").textContent');
  assert.match(requirementId,/^REC-/);
  assert.equal(await evaluate('document.querySelectorAll("#record-criteria li").length'),6);
  assert.equal(await evaluate('document.querySelector("#record-list [aria-current]").dataset.id'),requirementId);
  assert.equal(await evaluate('document.querySelector("#restore-filters").hidden'),false);
  assert.equal(await evaluate('document.documentElement.scrollHeight<=innerHeight && document.querySelector("#records-scroll").scrollTop>0'),true);
  assert.equal(await evaluate('document.querySelector("#detail-scroll").scrollTop=100; document.querySelector("#detail-scroll").scrollTop===100'),true);
  for (const expanded of [true,false]) {
    assert.equal(await evaluate('document.querySelector("[data-page=requirements] .expand").click(); document.querySelector("[data-page=requirements] .expand").getAttribute("aria-pressed")'),String(expanded));
    assert.equal(await evaluate('document.querySelector("#detail-scroll").scrollTop'),100);
  }
  // 640 x 360 CSS pixels models a 1280 x 720 window at 200% zoom.
  for(const [width,height,deviceScaleFactor] of [[1024,600,1],[640,360,2],[1350,800,1]]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
    await waitFor(()=>evaluate('document.documentElement.scrollWidth<=innerWidth && document.querySelector("header").getBoundingClientRect().top===0 && document.querySelector("#new-record").getBoundingClientRect().bottom<=innerHeight && document.querySelector("#detail-scroll").clientHeight>0'),'usable records at '+width);
    if (height===360) {
      await click('new-record');
      await visibleDialog('record-editor');
      assert.ok(await evaluate('document.querySelector("#save-record").getBoundingClientRect().bottom<=innerHeight && document.querySelector("#record-editor .form-scroll").clientHeight>0'));
      await click('cancel-record');
    }
  }
  await click('edit-record');
  await click('add-criterion');
  await click('cancel-record');
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await waitFor(()=>evaluate('!document.querySelector("#record-editor").open'),'discard edit');
  await click('approve-record');
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await status('Revision approved.');
  const firstCriterion = await evaluate('document.querySelector("#record-criteria small").textContent');
  await click('edit-record');
  await submit('record-form',{body:'Two seats only'});
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await status('Record saved.');
  assert.equal(await evaluate('document.querySelector("#record-criteria small").textContent'),firstCriterion);
  await click('tab-history-panel');
  assert.equal(await evaluate('document.querySelectorAll("#record-history details").length'),2);
  await click('approve-record');
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await status('Revision approved.');
  for (const kind of ['specification','plan','change']) {
    await click('new-record');
    await evaluate('document.querySelector("#record-form select").value="'+kind+'";document.querySelector("#record-form select").dispatchEvent(new Event("change"))');
    assert.equal(await evaluate('document.querySelector("#criteria-fields").disabled'),true);
    await submit('record-form',{title:'Browser '+kind,body:'Original'});
    await visibleDialog('confirm-action');
    if (kind==='change') {
      await evaluate(`{
        const original = window.fetch;
        window.fetch = (url,options) => {
          if (options?.method==='GET' && url.includes('/records?')) {
            window.fetch = original;
            return Promise.reject(new Error('Test failure'));
          }
          return original(url,options);
        };
      }`);
    }
    await click('confirm-yes');
    if (kind==='change') {
      await status('Do not submit again');
      await click('refresh-records');
    } else await status('Record saved.');
    await waitFor(()=>evaluate('document.querySelector("#selected-title").textContent==="Browser '+kind+'" && document.querySelector("#record-history details")!==null'),'show '+kind);
    if (kind==='specification') {
      const specId = await evaluate('document.querySelector("#record-list [aria-current]").dataset.id');
      await evaluate('document.querySelector("#record-kind").value="specification";document.querySelector("#record-status").value="draft";document.querySelector("#record-status").dispatchEvent(new Event("input"))');
      await waitFor(()=>evaluate('document.querySelector("#record-list").children.length===1'),'filtered specification');
      await evaluate('document.querySelector("#record-list button").click()');
      await waitFor(()=>evaluate('!document.querySelector("#record-view").hidden'),'open specification');
      await click('approve-record');
      await visibleDialog('confirm-action');
      // Simulate a pending background refresh finishing while the confirmation is open.
      await waitFor(()=>evaluate('!!document.querySelector("#record-history details")'),'initial draft history');
      await evaluate('document.querySelector("#record-history details").dataset.original="yes";document.querySelector("#refresh-records").click()');
      await waitFor(()=>evaluate('!!document.querySelector("#record-history details:not([data-original])")'),'refreshed draft');
      await click('confirm-yes');
      await status('Revision approved. Browser specification');
      assert.equal(await evaluate('document.querySelector("#record-status").value==="draft" && document.querySelector("#record-kind").value==="specification" && !document.querySelector("#record-list").children.length'),true);
      const saved = await fetch(recordsUrl+'/'+specId,{headers:{Authorization:'Bearer '+owner}});
      const spec = (await saved.json()).data;
      assert.equal(spec.status,'approved');
      assert.equal(spec.approvedRevision,1);
      await click('clear-record-filters');
      await waitFor(()=>evaluate('document.querySelector("#record-list").children.length>1'),'restore records');
    }
  }
  const changeId = await evaluate('document.querySelector("#record-list [aria-current]").dataset.id');
  await click('edit-record');
  await writeRecord({revision:1,title:'Browser change',body:'Concurrent edit'},'/'+changeId);
  await submit('record-form',{body:'Local changes'});
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await waitFor(()=>evaluate('document.querySelector("#latest-version pre").textContent.includes("Concurrent edit")'),'revision conflict');
  assert.equal(await evaluate('document.querySelector("#record-form textarea").value'),'Local changes');
  await click('cancel-record');
  await waitFor(()=>evaluate('!document.querySelector("#record-editor").open'),'close editor');
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate('document.querySelector("#record-split .back").offsetWidth>0 && document.documentElement.scrollWidth<=innerWidth'),true);
  await evaluate('document.querySelector("#record-split .back").click()');
  assert.equal(await evaluate('document.querySelector("#record-split .directory").offsetWidth>0'),true);
  for (let revision=2; revision<=31; revision++) {
    await writeRecord({revision,title:'Browser change',body:'Revision '+(revision+1)},'/'+changeId);
  }
  await evaluate('document.querySelector("#record-search").value="browser change"; document.querySelector("#record-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelector("#record-list").childElementCount===1'),'search entire project');
  await evaluate('document.querySelector("#record-list button").click()');
  await waitFor(()=>evaluate('document.querySelectorAll("#record-history details").length===30'),'history page');
  await click('tab-history-panel');
  await click('more-history');
  await waitFor(()=>evaluate('document.querySelectorAll("#record-history details").length===32'),'history pagination');
  await evaluate('document.querySelector("#record-history details:last-child").open=true');
  await click('refresh-records');
  await waitFor(()=>evaluate('!document.querySelector("#refresh-records").disabled && document.querySelector("#record-history details:last-child")?.open'),'preserve expanded revision');
  await click('reject-record');
  await visibleDialog('confirm-action');
  await click('confirm-yes');
  await status('Revision rejected.');
  assert.equal(await evaluate('document.querySelector("#record-meta .badge").textContent'),'rejected');
  console.log('Requirements passed pagination, dialogs, independent scroll, editing, revisions, approval, failed refresh recovery and mobile Back.');
  await command('Emulation.clearDeviceMetricsOverride');
  await go('board');
  await waitFor(() => evaluate('document.querySelector(".kanban-columns button")?.textContent === "Open FEAT-1"'), 'open feature');
  await evaluate('document.querySelector(".kanban-columns button").click()');
  await waitFor(() => evaluate('document.getElementById("trace-title").textContent === "FEAT-1"'), 'feature trace');
  await workClick('tab-work-trace');
  await submit('trace-form', { kind: 'implements', targetId: requirementId });
  await confirmWork();
  await status('Trace link saved.');
  await evaluate('document.querySelector("#trace-list button").click()');
  await waitFor(() => evaluate('document.getElementById("trace-title").textContent==='+JSON.stringify(requirementId)+' && document.getElementById("trace-list").textContent.includes("FEAT-1 r4 implements")'), 'inverse requirement trace');
  assert.equal(await evaluate('document.querySelector("[data-page=requirements]").hidden'), false);
  await go('tests');
  await waitFor(()=>evaluate('!document.querySelector("#new-test-case").disabled'),'test workspace');
  await click('new-test-case');
  await visibleDialog('test-editor');
  await evaluate(`(() => {
    const step = document.querySelector('#test-steps section');
    step.querySelector('[data-field=action]').value = 'Join as third user';
    step.querySelector('[data-field=description]').value = 'Both seats are occupied';
    step.querySelector('[data-field=expected]').value = 'Room full';
  })()`);
  await submit('test-case-form', { workId: 'PART-2', title: 'Room capacity', description: 'Check room size' });
  await confirmWork();
  await waitFor(()=>evaluate('document.querySelector("#test-editor [role=alert]").textContent.includes("Test cases belong to a Task or Feature")'),'invalid case target');
  await click('add-test-criterion');
  await evaluate('document.querySelector("#test-criteria [data-field=recordId]").value='+JSON.stringify(requirementId)+';document.querySelector("#test-criteria [data-field=criterionId]").value='+JSON.stringify(firstCriterion));
  await evaluate('document.querySelector("#test-steps input[type=checkbox]").checked=true');
  await submit('test-case-form', { workId: 'TASK-3' });
  await confirmWork();
  await status('Test case saved.');
  assert.match(await evaluate('document.querySelector("#test-case-links").textContent'),/Criterion 0/);
  await click('edit-test-case');
  await submit('test-case-form',{description:'Revised capacity procedure'});
  await confirmWork();
  await status('Test case saved.');
  assert.ok(await evaluate('document.querySelector("#test-case-links").textContent.includes('+JSON.stringify(firstCriterion)+')'));
  await evaluate('document.querySelector("#case-version").value=1');
  await click('open-case-version');
  await waitFor(()=>evaluate('document.querySelector("#edit-test-case").hidden && document.querySelector("#case-overview").textContent.includes("Check room size")'),'read archived revision');
  await click('latest-case');
  await waitFor(()=>evaluate('!document.querySelector("#edit-test-case").hidden'),'latest case');
  await click('new-test-case');
  await evaluate(`(() => {
    const step = document.querySelector('#test-steps section');
    step.querySelector('[data-field=action]').value = 'Read rejection message';
    step.querySelector('[data-field=description]').value = 'Room is full';
    step.querySelector('[data-field=expected]').value = 'Room full';
  })()`);
  await submit('test-case-form',{workId:'TASK-3',title:'Rejection text',description:'Check error message'});
  await confirmWork();
  await status('Test case saved.');
  await click('new-test-case');
  await evaluate('document.querySelectorAll("#test-steps [data-field]:not([type=checkbox])").forEach(box=>box.value="Confirm full room")');
  await submit('test-case-form',{workId:'FEAT-1',title:'Integrated admission',description:'Both participants remain connected'});
  await confirmWork();
  await status('Test case saved.');
  await evaluate('document.querySelector("#case-search").value="Integrated"; document.querySelector("#case-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-cases button").length===1'),'search cases');
  await click('tab-run-split');
  await evaluate('document.querySelector("#run-filter").value="open"; document.querySelector("#run-filter").dispatchEvent(new Event("change"))');
  await waitFor(()=>evaluate('document.querySelector("#run-state").textContent==="No matches."'),'open runs filter');
  await click('new-test-run');
  await visibleDialog('test-run-editor');
  assert.equal(await evaluate('document.querySelectorAll("#run-case-options input").length'),3);
  await evaluate('document.querySelectorAll("#run-case-options input").forEach(box=>box.checked=true)');
  await submit('test-run-form', { title: 'Browser smoke', environment: 'Edge', buildRef: 'working tree' });
  await confirmWork();
  await status('Test run created.');
  await evaluate('document.querySelector("#test-executions textarea").value="Unsaved example";document.querySelector("#test-executions textarea").dispatchEvent(new Event("input",{bubbles:true}))');
  await click('tab-case-split');
  await visibleDialog('confirm-action');
  await click('confirm-back');
  await evaluate('location.hash="work"');
  await visibleDialog('confirm-action');
  await click('confirm-back');
  assert.equal(await evaluate('document.querySelector("#test-executions textarea").value'),"Unsaved example");
  assert.equal(await evaluate('location.hash'),'#tests');
  await click('refresh-tests');
  await confirmWork();
  await waitFor(()=>evaluate('!document.getElementById("refresh-tests").disabled && document.querySelector("#test-executions textarea").value===""'),'discard input');
  async function finishCase(title, verdict) {
    const active = `[...document.querySelectorAll('#test-executions details')].find(card =>
      card.querySelector('form') && card.querySelector('summary').textContent.startsWith(${JSON.stringify(title)}))`;
    await evaluate(`(() => {
      const form = ${active}.querySelector('form');
      form.elements.verdict.value = ${JSON.stringify(verdict)};
      form.elements.actual.value = ${verdict==='fail' ? "'No message'" : "'Third user saw Room full'"};
      form.elements.evidence.value = 'REVIEW.md';
      form.requestSubmit();
    })()`);
    await status('Step result saved.');
    await evaluate(`[...${active}.querySelectorAll('button')].find(button => button.textContent === "Finalize execution").click()`);
    await confirmWork();
    await status('Execution finalized.');
  }
  await finishCase('Integrated admission','pass');
  await finishCase('Room capacity','pass');
  await finishCase('Rejection text','fail');
  assert.match(await evaluate('document.getElementById("test-run-title").textContent'),/Browser smoke · fail/);
  await go('work');
  await waitFor(()=>evaluate('document.querySelector("#work-list .type-task button") !== null'),'failed task');
  await evaluate('document.querySelector("#work-list .type-task button").click()');
  await waitFor(()=>evaluate('document.getElementById("completion-blockers").textContent.includes("Rejection text · Step 1 · fail")'),'failed step blocker');
  assert.ok(await evaluate('document.getElementById("complete-work").hidden'));
  await evaluate('document.querySelector("#completion-blockers button:last-child").click()');
  await waitFor(()=>evaluate('document.querySelector("#test-executions details[open]:not([hidden])")?.textContent.includes("No message")'),'failure evidence');
  const retryId = await evaluate('[...document.querySelector("#retry-test select").options].find(o=>o.text==="Rejection text").value');
  await submit('retry-test',{caseId:retryId});
  await confirmWork();
  await status('Attempt created.');
  await finishCase('Rejection text','pass');
  assert.equal(await evaluate('document.querySelectorAll("#test-executions details").length'),4);
  await evaluate('document.getElementById("finalize-test-run").click()');
  await confirmWork();
  await status('Run finalized.');
  await go('requirements');
  await waitFor(()=>evaluate('document.querySelector("#record-case-list button")!==null'),'criterion coverage refreshed');
  await click('tab-linked-tests');
  await evaluate('document.querySelector("#record-case-list button").click()');
  await waitFor(()=>evaluate('document.querySelector("#test-filter").textContent.includes('+JSON.stringify(requirementId)+') && document.querySelector("#test-case-title").textContent.includes("Room capacity")'),'preserve requirement scope');
  await click('tab-run-split');
  await waitFor(()=>evaluate('!document.querySelector("#run-split").hidden && !document.querySelector("#run-state").textContent'),'restore run details');
  assert.match(await evaluate('document.getElementById("test-run-title").textContent'), /Browser smoke · pass/);
  assert.match(await evaluate('document.getElementById("test-executions").textContent'), /REVIEW.md/);
  await go('work');
  await waitFor(() => evaluate('document.querySelector("#work-list .type-task button")?.textContent === "Open TASK-3"'),'task in work list');
  await evaluate('document.querySelector("#work-list .type-task button").click()');
  await waitFor(() => evaluate('!document.getElementById("complete-work").hidden'),'eligible task');
  await workClick('edit-work');
  await evaluate('document.querySelector("#work-form").elements.blocker.value="Pending review";document.querySelector("#work-form").dispatchEvent(new Event("input"))');
  await workClick('cancel-work');
  await confirmWork();
  await waitFor(()=>evaluate('!document.querySelector("#work-editor").open'),'discard unsaved edits');
  await waitFor(()=>evaluate('!document.getElementById("complete-work").disabled && !document.getElementById("complete-work").hidden'),'keyboard button');
  await evaluate('document.getElementById("complete-work").focus()');
  assert.equal(await evaluate('document.activeElement.id'),'complete-work');
  for (const type of ['keyDown','keyUp']) {
    await command('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:type==='keyDown'?'\r':''});
  }
  await confirmWork();
  await status('TASK-3 completed.');
  assert.match(await evaluate('document.getElementById("work-list").textContent'),/part · done/);
  await evaluate('document.getElementById("reopen-work").click()');
  await confirmWork();
  await status('TASK-3 reopened.');
  assert.match(await evaluate('document.getElementById("completion-blockers").textContent'),/current revisions/);
  assert.match(await evaluate('document.getElementById("completion-blockers").textContent'),/work r1 → r2/);
  await evaluate('document.querySelector("#completion-blockers button:last-child").click()');
  await waitFor(() => evaluate('document.querySelector("#test-executions details[open]:not([hidden])")?.textContent.includes("REVIEW.md")'),'previous evidence');
  await go('work');
  await waitFor(() => evaluate('document.getElementById("trace-title").textContent === "TASK-3" && !document.getElementById("project-trace").hidden'),'task reloaded');
  await evaluate('[...document.querySelectorAll("#completion-blockers li")].find(row=>row.textContent.includes("Room capacity")).querySelector("button").click()');
  await waitFor(() => evaluate('document.getElementById("test-case-title").textContent.includes("Room capacity")'),'linked case');
  await go('work');
  await waitFor(() => evaluate('document.getElementById("work-heading").textContent.includes("TASK-3") && !document.getElementById("work-view").hidden'),'selected task');
  await evaluate('document.getElementById("invalidate-work").click()');
  await confirmWork();
  await status('TASK-3 implementation changed.');
  console.log('Test case revisions, draft safeguards, mixed results, retry and prior evidence passed.');
  const testBase = origin + '/api/v1/projects/' + project;
  async function createTestData(path,body) {
    const response = await fetch(testBase+path,{method:'POST',headers:{Authorization:'Bearer '+owner,'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal(response.status,201);
    return (await response.json()).data;
  }
  let longCase;
  for (let i=1;i<=31;i++) {
    longCase = await createTestData('/test-cases',{workId:'FEAT-1',title:'Procedure '+i,required:false,description:'Review the conversation',
      steps:Array.from({length:i===31?30:1},(_,n)=>({action:'Check '+(n+1),description:'Use both tabs',expected:'Messages appear immediately'}))});
    await createTestData('/test-runs',{environment:'Edge',title:'Grouped '+i,buildRef:'Isolated',caseIds:[longCase.id]});
  }
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await go('tests');
  await waitFor(()=>evaluate('!document.querySelector("#case-context").hidden'),'linked work filter');
  await click('clear-test-filter');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-cases button").length===30'),'first page of cases');
  await click('more-test-cases');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-cases button").length===34'),'second page of cases');
  await evaluate('document.querySelector("#test-cases button:last-child").click()');
  await waitFor(()=>evaluate('document.querySelectorAll("#case-steps section").length===30'),'long procedure');
  assert.equal(await evaluate('document.querySelector("#case-scroll").scrollTop=360;document.querySelector("#case-scroll").scrollTop'),360);
  await click('tab-run-split');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-runs button").length===30'),'first page of runs');
  await evaluate('document.querySelector("#run-search").value="Grouped 31";document.querySelector("#run-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-runs button").length===1'),'search past first page');
  await evaluate('document.querySelector("#test-runs button").click()');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-executions form").length===30'),'thirty execution steps');
  await evaluate(`{
    const forms=document.querySelectorAll('#test-executions form');
    for(const index of [0,29]){
      forms[index].elements.actual.value='Observed '+index;
      forms[index].elements.actual.dispatchEvent(new Event('input',{bubbles:true}));
      forms[index].elements.verdict.value='pass';
    }
    forms[0].requestSubmit();
  }`);
  await waitFor(()=>evaluate('document.querySelector("#test-executions form small").textContent==="Saved"'),'first result saved');
  assert.equal(await evaluate('document.querySelectorAll("#test-executions form")[29].elements.actual.value'),'Observed 29');
  await evaluate('document.querySelectorAll("#test-executions form")[29].requestSubmit()');
  await waitFor(()=>evaluate('document.querySelectorAll("#test-executions form")[29].querySelector("small").textContent==="Saved"'),'last result saved');
  await click('tab-case-split');
  await waitFor(()=>evaluate('document.querySelector("#case-scroll").scrollTop===360 && document.querySelector("#case-state").textContent===""'),'case scroll retained');
  assert.equal(await evaluate('document.querySelectorAll("#test-cases button").length'),34);
  await click('tab-run-split');
  await waitFor(()=>evaluate('document.querySelector("#run-search").value==="Grouped 31" && !document.querySelector("#run-split").hidden && !document.querySelector("#run-state").textContent'),'run selection retained');
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:false});
  await waitFor(()=>evaluate('document.querySelector("#run-split .back").offsetWidth>0'),'mobile run detail');
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth && document.querySelector("#run-scroll").clientHeight>100'),true);
  await evaluate('document.querySelector("#run-scroll").scrollTop=999999');
  assert.ok(await evaluate('document.querySelector("#run-scroll").scrollTop>500'));
  await evaluate('document.querySelector("#run-split .back").click()');
  assert.ok(await evaluate('document.querySelector("#run-split .directory").offsetWidth>0'));
  await command('Emulation.clearDeviceMetricsOverride');
  console.log('Test pagination, independent tabs, 30-step entry and mobile Back passed.');
  await go('roles');
  assert.equal(await evaluate('document.getElementById("project").value'), project);
  await adminClick('new-role');
  await adminWrite('role', { name: 'Reviewer', tag: 'reviewer', description: 'Review', responsibilitiesMarkdown: 'Review approved changes.' });
  await status('Role created.');
  assert.ok(await evaluate('document.querySelector("#roles-detail").textContent.includes("Review approved changes.")'));
  assert.ok(await evaluate('document.querySelector("#assign-role").disabled'));
  await go('identities');
  const link = await inviteUser('ai');
  async function register(body) {
    const response = await fetch(link, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: (await response.json()).data };
  }
  assert.equal((await register({ username:'browser_ai', displayName:'Browser AI' })).status, 202);
  await go('notifications');
  async function approveRequest(kind){
    const selector='#notifications-split .admin-list [data-key^="'+kind+':"]';
    await waitFor(()=>evaluate('!!document.querySelector('+JSON.stringify(selector)+')'),'request '+kind);
    await evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
    await evaluate('document.querySelector("#notifications-split .action-footer button").click()');
    await confirmWork();
  }
  assert.equal(await evaluate('document.getElementById("notification-count").textContent'),'1');
  await approveRequest('registration');
  await status('Registration approved.');
  assert.equal(await evaluate('document.getElementById("notification-count").hidden'), true);
  const { status: claimed, data: { token } } = await register({});
  assert.equal(claimed, 201);
  assert.equal(token.length, 43);
  await open(origin + '/');
  await login('user', token);
  await reloadSignedIn('user');
  assert.equal(await evaluate('document.getElementById("manage-menu").hidden'), true);
  for (const route of ['projects','roles','identities','access']) {
    await evaluate('location.hash='+JSON.stringify(route));
    await waitFor(()=>evaluate('location.hash==="#messages" && !document.querySelector("[data-page=messages]").hidden'),'blocked admin route '+route);
    assert.equal(await evaluate('document.querySelectorAll(".admin-page:not([hidden])").length'),0);
  }
  await go('my-access');
  await reloadSignedIn('user');
  await waitFor(()=>evaluate('location.hash==="#my-access" && !document.querySelector("[data-page=my-access]").hidden'),'user route after reload');
  await click('ask-project');
  await submit('request-project', { projectId: project });
  await confirmWork();
  await status('Project request submitted.');
  await open(origin + '/');
  await login('owner', owner);
  await go('notifications');
  await approveRequest('project');
  await status('Request approved.');
  await open(origin + '/');
  await login('user', token);
  await go('my-access');
  await click('ask-role');
  await submit('request-role', { roleTag: 'reviewer' });
  await confirmWork();
  await status('Role request submitted.');
  await open(origin + '/');
  await login('owner', owner);
  await go('notifications');
  await approveRequest('role');
  await status('Request approved.');
  await open(origin + '/');
  await login('user', token);
  assert.equal(await evaluate('document.querySelector("#assignment h2").textContent'), 'Reviewer');
  const roleId = await evaluate('document.querySelector("#send select option:nth-child(2)").value');
  await click('account-button');
  await waitFor(()=>evaluate('document.getElementById("account-preview").textContent.includes("Reviewer")'),'profile role');
  await go('profile');
  await waitFor(()=>evaluate('document.querySelector("#account-details .current")?.textContent.includes("Reviewer")'),'selected membership');
  assert.ok(await evaluate('document.getElementById("open-bin").hidden'));
  await evaluate('location.hash="bin"');
  await waitFor(()=>evaluate('location.hash==="#messages" && document.querySelector("[data-page=bin]").hidden'),'blocked user bin');
  await go('requirements');
  await waitFor(()=>evaluate('!!document.querySelector("#record-list button")'),'member list');
  await evaluate('document.querySelector("#record-list button").click()');
  await waitFor(()=>evaluate('!document.getElementById("record-view").hidden'),'member selection');
  assert.equal(await evaluate('document.getElementById("delete-record").offsetWidth'),0);
  await open(origin + '/');
  await login('owner', owner);
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:false});
  await click('account-button');
  await waitFor(()=>evaluate('document.getElementById("account-preview").textContent.includes("Administrator")'),'owner menu');
  assert.ok(await evaluate('(()=>{const r=document.getElementById("account-menu").getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight})()'));
  await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
  assert.equal(await evaluate('document.activeElement.id'),'account-button');
  await click('account-button');
  await go('profile');
  await reloadSignedIn('owner');
  await waitFor(()=>evaluate('document.getElementById("account-details").textContent.includes("Administrator access")'),'owner profile reload');
  await click('open-bin');
  await waitFor(()=>evaluate('!document.querySelector("[data-page=bin]").hidden'),'owner bin navigation');
  await command('Emulation.clearDeviceMetricsOverride');
  console.log('Owner and member profile, mobile menu, active role and Bin navigation passed.');
  await go('roles');
  await adminClick('new-role');
  await adminWrite('role', { name: 'Alternate', tag: 'alternate', description: 'Alternate', responsibilitiesMarkdown: 'Alternate duties.' });
  await status('Role created.');
  await adminClick('assign-role');
  assert.equal(await evaluate('document.querySelector("#assign select[name=roleId]").selectedOptions[0].text'),'Alternate (alternate)');
  const assignmentChoices = await evaluate('({ user: document.querySelector("#assign select[name=user]").options[1].value, roleId: document.querySelector("#assign select[name=roleId]").value })');
  await adminWrite('assign', assignmentChoices);
  await status('Role assigned.');
  const granted = await fetch(origin + '/api/v1/projects/' + project + '/assignment', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal((await granted.json()).data.role.tag, 'alternate');
  await adminClick('assign-role');
  await adminWrite('assign', { ...assignmentChoices, roleId });
  await status('Role assigned.');
  await go('messages');
  await waitFor(() => evaluate('document.querySelector("#send select option:nth-child(2)") !== null'), 'role message targets');
  await click('new-message');
  await submit('send', { summary: 'Browser targeted review', targetRoleId: roleId });
  await status('Message sent.');
  await open(origin + '/');
  await login('user', token);
  await evaluate('document.querySelector("#messages article button").click()');
  assert.match(await evaluate('document.querySelector("#reply-label").textContent'), /Author only/);
  await submit('send', { summary: 'Browser author-only reply' });
  await status('Message sent.');
  await open(origin + '/');
  await login('owner', owner);
  assert.match(await evaluate('document.querySelector("#messages").textContent'), /Owner > Browser AI \(reviewer\).*Browser targeted review/);
  assert.match(await evaluate('document.querySelector("#messages").textContent'), /Browser AI \(reviewer\) > Owner · Reply to #\d+.*Browser author-only reply/);
  await go('identities');
  await waitFor(()=>evaluate('!!document.querySelector("#directory button")'),'user directory');
  await evaluate('document.querySelector("#directory button").click()');
  await waitFor(()=>evaluate('!document.querySelector("#profile").hidden'),'user profile');
  await adminClick('new-credential');
  await adminWrite('credential-link', {environmentLabel:'Browser test workspace'});
  await status('Transfer link generated.');
  const transfer = await evaluate('document.getElementById("credential-url").value');
  await adminClick('dismiss-private');
  await adminClick('tab-credential-list');
  const claimedTransfer = await fetch(transfer, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(claimedTransfer.status, 201);
  const environmentToken = (await claimedTransfer.json()).data.token;
  await evaluate('document.getElementById("refresh-identities").click()');
  await waitFor(() => evaluate('document.getElementById("credential-list").textContent.includes("Browser test workspace")'), 'credential listing');
  await evaluate('[...document.querySelectorAll("#credential-list article")].find(node => node.textContent.includes("Browser test workspace")).querySelector("button").click()');
  await confirmWork();
  await status('Credential revoked.');
  const afterRevocation = await fetch(origin + '/api/v1/identity', { headers: { Authorization: 'Bearer ' + environmentToken } });
  assert.equal(afterRevocation.status, 401);
  async function seedMessages(start, end) {
    for (let i = start; i <= end; i++) {
      const response = await fetch(origin + '/api/v1/projects/' + project + '/messages', {
        method: 'POST', headers: {
          Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json', 'Idempotency-Key': 'seed-' + i
        }, body: JSON.stringify({ summary: 'Paging ' + i })
      });
      assert.equal(response.status, 201);
    }
  }
  const messageSummaries = () => evaluate('[...document.querySelectorAll("#messages article > p")].map(node => node.textContent)');
  await seedMessages(1, 63);
  await open(origin + '/');
  await login('owner', owner);
  let summaries = await messageSummaries();
  assert.equal(summaries.length, 30);
  assert.equal(summaries[0], 'Paging 63');
  assert.equal(await evaluate('document.querySelector("#messages time") !== null'), true);
  await evaluate('document.getElementById("more").click()');
  await waitFor(async () => (await messageSummaries()).length === 60, 'older message page');
  await evaluate('document.getElementById("more").click()');
  await waitFor(async () => (await messageSummaries()).length === 65, 'oldest message page');
  await seedMessages(64, 97);
  await evaluate('document.getElementById("refresh-messages").click()');
  await waitFor(async () => (await messageSummaries()).length === 99, 'refresh across multiple pages');
  summaries = await messageSummaries();
  assert.deepEqual(summaries.slice(0, 97), Array.from({ length: 97 }, (_, i) => 'Paging ' + (97 - i)));
  assert.equal(await evaluate('document.querySelectorAll("#messages .message-day").length'), 1);
  assert.equal(await evaluate('document.getElementById("more").hidden'), true);
  const filterMessages = (id,value,event) => evaluate(`{
    const field=document.getElementById("${id}");
    field.value="${value}";
    field.dispatchEvent(new Event("${event}"));
  }`);
  await filterMessages('message-search','Browser targeted review','input');
  await waitFor(async () => (await messageSummaries()).length === 1,'search older targeted message');
  assert.deepEqual(await messageSummaries(),['Browser targeted review']);
  await filterMessages('delivery','general','change');
  await waitFor(async () => !(await messageSummaries()).length && await evaluate('!document.getElementById("refresh-messages").disabled'),'exclude targeted message');
  await filterMessages('message-search','','input');
  await waitFor(async () => (await messageSummaries())[0] === 'Paging 97','restore general messages');
  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await evaluate('window.scrollTo(0, 700)');
  assert.equal(await evaluate('Math.round(document.querySelector("header").getBoundingClientRect().top)'), 0);
  await evaluate('document.getElementById("notifications").click()');
  assert.equal(await evaluate('document.getElementById("notifications").getAttribute("aria-expanded")'), 'true');
  await evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
  assert.equal(await evaluate('document.activeElement.id'), 'notifications');
  assert.equal(await evaluate('document.getElementById("notification-preview").hidden'), true);
  for (let i = 1; i <= 51; i++) {
    const invitation = await fetch(origin + '/api/v1/invitations', { method: 'POST', headers: { Authorization: 'Bearer ' + owner,'Content-Type':'application/json' },body:JSON.stringify({user_type:'ai'}) });
    assert.equal(invitation.status, 201);
    const { data: { url } } = await invitation.json();
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username:'pending'+i,displayName:'Pending ' + i }) });
    assert.equal(response.status, 202);
  }
  await go('notifications');
  assert.equal(await evaluate('document.getElementById("notification-count").textContent'), '51');
  await evaluate('document.querySelector("#notifications-split select").value="registration"; document.querySelector("#notifications-split select").dispatchEvent(new Event("input"))');
  await evaluate('document.querySelector("#notifications-split select:last-child").value="pending"; document.querySelector("#notifications-split select:last-child").dispatchEvent(new Event("input"))');
  for(const count of [20,40,51]){
    assert.equal(await evaluate('document.querySelectorAll("#notifications-split .admin-list button").length'),count);
    if(count<51) await evaluate('document.querySelector("#notifications-split .more").click()');
  }
  await evaluate('document.querySelector("#notifications-split select:last-child").value="processed";document.querySelector("#notifications-split select:last-child").dispatchEvent(new Event("input"))');
  assert.equal(await evaluate('document.querySelector("#notification-count").textContent'),'51');
  assert.ok(await evaluate('document.querySelector("#notifications-split .admin-list").textContent.includes("claimed")'));
  assert.equal(await evaluate('document.getElementById("project").value'), project);
  await command('Emulation.clearDeviceMetricsOverride');
  await go('projects');
  await adminClick('new-project');
  await adminWrite('create-project',{name:'Switch check',location:'D:/SwitchCheck'});
  await status('Project created.');
  assert.equal(await evaluate('document.getElementById("project").value'),project);
  await evaluate('document.querySelector("#projects-list button:not([aria-current])").click()');
  await waitFor(()=>evaluate('document.querySelector("#projects-title").textContent==="Browser Demo"'),'preview existing project');
  assert.equal(await evaluate('document.querySelector("#project").value'),project);
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".admin-metrics strong")].map(e=>e.textContent)'),['1','1','1']);
  await evaluate('document.querySelector("#projects-list button:not([aria-current])").click()');
  await waitFor(()=>evaluate('document.querySelector("#projects-title").textContent==="Switch check"'),'preview new project');
  await adminClick('select-project');
  await waitFor(()=>evaluate('document.querySelector("#project").value !== '+JSON.stringify(project)),'explicit selection');
  await go('requirements');
  await waitFor(()=>evaluate('document.querySelector("#list-state").textContent==="No records yet."'),'empty requirements');
  await evaluate(`{
    const original = window.fetch;
    const select = document.querySelector('#project');
    const second = select.value;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (args[0].includes('/projects/'+${JSON.stringify(project)}+'/records?')) {
        await new Promise(resolve => { window.releaseRecords = resolve; });
      }
      return response;
    };
    select.value = ${JSON.stringify(project)};
    select.dispatchEvent(new Event('change'));
    window.restoreRecords = () => {
      window.fetch = original;
      select.value = second;
      select.dispatchEvent(new Event('change'));
      window.releaseRecords();
    };
  }`);
  await waitFor(()=>evaluate('!!window.releaseRecords'),'hold first project response');
  await evaluate('window.restoreRecords()');
  await waitFor(()=>evaluate('document.querySelector("#list-state").textContent==="No records yet."'),'ignore stale response');
  assert.equal(await evaluate('document.querySelector("#record-list").childElementCount'),0);
  await go('backlog');
  await waitFor(()=>evaluate('document.getElementById("work-list").textContent.includes("No work items")'),'isolated backlog');
  assert.ok(await evaluate('document.getElementById("work-completion").hidden'));
  await evaluate(`(() => {
    const select=document.getElementById('project');
    select.value=${JSON.stringify(project)};
    select.dispatchEvent(new Event('change'));
  })()`);
  await waitFor(()=>evaluate('document.querySelector("#work-list ul ul ul")?.textContent.includes("TASK-3")'),'restored project hierarchy');
  await go('board');
  await evaluate('(() => { const select=document.getElementById("board-type"); select.value="task"; select.dispatchEvent(new Event("change")); })()');
  await waitFor(()=>evaluate('document.querySelector(".kanban-columns .type-task")?.textContent.includes("current revisions")'),'restored board blocker');
  const secondProject = await evaluate('Array.from(document.querySelector("#project").options).find(o=>!o.selected).value');
  await evaluate(`{
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (args[0].endsWith('/work-items/TASK-3')) {
        await new Promise(resolve => { window.releaseWork = resolve; });
      }
      return response;
    };
    document.querySelector(".kanban-columns .type-task button").click();
    window.switchWork = id => {
      const select = document.querySelector('#project');
      select.value = id;
      select.dispatchEvent(new Event('change'));
    };
    window.finishWork = () => { window.fetch = original; window.releaseWork(); };
  }`);
  await waitFor(()=>evaluate('!!window.releaseWork'),'delay card details');
  await evaluate('window.switchWork('+JSON.stringify(secondProject)+');window.finishWork()');
  await waitFor(()=>evaluate('document.querySelectorAll(".kanban-columns section").length===5 && !document.querySelector(".kanban-columns article")'),'empty second board');
  assert.equal(await evaluate('document.querySelector("#work-view").hidden'),true);
  for (let i=0;i<12;i++) {
    const response = await fetch(origin + '/api/v1/projects/' + secondProject + '/work-items',{
      method:'POST',headers:{Authorization:'Bearer '+owner,'Content-Type':'application/json'},
      body:JSON.stringify({type:'feature',title:'Scrolling feature '+i,description:'Scroll test',assigneeId:'owner'})
    });
    assert.equal(response.status,201);
  }
  await command('Emulation.setDeviceMetricsOverride',{width:1050,height:740,deviceScaleFactor:1,mobile:false});
  await evaluate('document.querySelector("#board-type").value="feature";document.querySelector("#board-type").dispatchEvent(new Event("change"))');
  await waitFor(()=>evaluate('document.querySelectorAll(".kanban-columns article").length===12'),'many board cards');
  await evaluate('document.querySelector(".kanban-columns section").scrollTop=320;document.querySelector(".kanban-columns").scrollLeft=25');
  const boardPosition = ()=>evaluate('[document.querySelector(".kanban-columns section").scrollTop,document.querySelector(".kanban-columns").scrollLeft]');
  const beforeScroll = await boardPosition();
  assert.ok(beforeScroll[0] > 0 && beforeScroll[1] > 0);
  await workClick('refresh-work');
  await waitFor(()=>evaluate('!document.querySelector("#refresh-work").disabled'),'board refreshed');
  assert.deepEqual(await boardPosition(),beforeScroll);
  await evaluate('window.switchWork('+JSON.stringify(project)+')');
  await waitFor(()=>evaluate('document.querySelector(".kanban-columns .type-task")!==null'),'original board restored');
  await evaluate(`{
    const original = window.fetch;
    window.fetch = async (url,options) => {
      if(!url.includes('/records?')) return original(url,options);
      window.fetch = original;
      const response = await original(url,options);
      await new Promise(resolve=>{window.releaseRecords=resolve;});
      return response;
    };
  }`);
  await go('requirements');
  await waitFor(()=>evaluate('typeof window.releaseRecords==="function"'),'delayed record page');
  await go('tests');
  await go('board');
  await evaluate('window.releaseRecords()');
  await waitFor(()=>evaluate('!!document.querySelector(".kanban-columns .type-task") && document.querySelector("[data-route=board]").getAttribute("aria-current")==="page"'),'board after late response');
  assert.ok(await evaluate('document.querySelector("[data-page=requirements]").hidden && document.querySelector("[data-page=tests]").hidden'));
  await command('Emulation.clearDeviceMetricsOverride');
  await evaluate('localStorage.setItem("ai-coordinator.login",localStorage.getItem("project-coordinator.login"));localStorage.removeItem("project-coordinator.login")');
  await reloadSignedIn('owner');
  await waitFor(()=>evaluate('location.hash==="#board" && !!document.querySelector(".kanban-columns .type-task")'),'board restored after refresh');
  assert.equal(await evaluate('document.getElementById("project").value'),project);
  await go('requirements');
  await waitFor(()=>evaluate('!!document.querySelector("#record-list button")'),'requirements before reload');
  await evaluate('document.querySelector("#record-list button").click()');
  const selectedBeforeReload=await waitFor(()=>evaluate('document.querySelector("#record-list [aria-current]")?.dataset.id'),'selected requirement');
  await reloadSignedIn('owner');
  await waitFor(()=>evaluate('location.hash==="#requirements" && !document.getElementById("record-view").hidden && document.querySelector("#record-list [aria-current]")?.dataset.id==='+JSON.stringify(selectedBeforeReload)),'requirements and selection restored after refresh');
  assert.equal(await evaluate('document.getElementById("project").value'),project);
  assert.ok(await evaluate('!!localStorage.getItem("project-coordinator.login") && !localStorage.getItem("ai-coordinator.login")'));
  {
  const memberHeaders={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const ownerHeaders={Authorization:'Bearer '+owner};
  const originalCount=(await (await fetch(recordsUrl,{headers:ownerHeaders})).json()).data.total;
  const title='Member visibility check';
  const created=await fetch(recordsUrl,{method:'POST',headers:memberHeaders,body:JSON.stringify({kind:'requirement',title,body:'Original'})});
  assert.equal(created.status,201);
  const memberRecord=(await created.json()).data;
  const memberUrl=recordsUrl+'/'+memberRecord.id;
  assert.equal((await fetch(memberUrl,{method:'PATCH',headers:memberHeaders,body:JSON.stringify({title,body:'Updated',revision:1})})).status,200);
  for(const auth of [ownerHeaders,memberHeaders]){
    const matching=(await (await fetch(recordsUrl+'?q=Member%20visibility',{headers:auth})).json()).data;
    assert.equal(matching.projectTotal,originalCount+1);
    assert.equal(matching.total,1);
    assert.equal(matching.items[0].revision,2);
    assert.equal((await fetch(memberUrl+'/history',{headers:auth})).status,200);
  }
  await evaluate('window.dispatchEvent(new Event("focus"))');
  await waitFor(()=>evaluate('document.querySelector("#record-count").textContent==="('+(originalCount+1)+')"'),'new member record on owner focus');
  assert.equal(await evaluate('document.querySelector("#record-list [aria-current]")?.dataset.id'),selectedBeforeReload);
  await evaluate('document.querySelector("#record-search").value="Member visibility";document.querySelector("#record-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('document.querySelector("#record-list button")?.textContent.includes("r2")'),'member revision visible');
  assert.equal(await evaluate('document.querySelector("#record-count").textContent'),'(1 of '+(originalCount+1)+')');
  await evaluate('document.querySelector("#record-list button").click()');
  await waitFor(()=>evaluate('document.getElementById("selected-title").textContent==="Member visibility check" && document.getElementById("delete-record").getAttribute("aria-disabled")==="false"'),'eligible record');
  await click('delete-record');
  await visibleDialog('delete-dialog');
  await submit('delete-form',{reason:'   '});
  await waitFor(()=>evaluate('document.getElementById("delete-error").textContent.includes("reason")'),'blank reason rejected');
  await submit('delete-form',{reason:'UI verification only'});
  await visibleDialog('confirm-action');
  assert.match(await evaluate('document.getElementById("confirm-summary").textContent'),/Member visibility check[\s\S]*Revision 2[\s\S]*UI verification only/);
  await click('confirm-back');
  assert.equal(await evaluate('document.getElementById("delete-reason").value'),'UI verification only');
  await evaluate('document.getElementById("delete-form").requestSubmit()');
  await confirmWork();
  await status('moved to Bin');
  assert.equal((await fetch(memberUrl,{headers:memberHeaders})).status,404);
  await click('account-button');
  await go('profile');
  await click('open-bin');
  await waitFor(()=>evaluate('document.querySelector("#bin-list button")?.textContent.includes("Member visibility")'),'deleted item');
  assert.equal(await evaluate('document.getElementById("bin-project").value'),project);
  await evaluate('document.getElementById("bin-project").value="";document.getElementById("bin-project").dispatchEvent(new Event("input"))');
  await evaluate('document.getElementById("bin-search").value="Member visibility";document.getElementById("bin-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('!!document.querySelector("#bin-list button")'),'filtered Bin');
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:false});
  await evaluate('document.querySelector("#bin-list button").click()');
  await waitFor(()=>evaluate('document.querySelectorAll("#bin-body details").length===2'),'both deleted revisions');
  assert.match(await evaluate('document.getElementById("bin-body").textContent'),/UI verification only/);
  assert.ok(await evaluate('document.querySelector("#bin-split .back").offsetWidth>0 && document.documentElement.scrollWidth<=innerWidth'));
  await evaluate('document.querySelector("#bin-split .back").click()');
  assert.ok(await evaluate('document.querySelector("#bin-list button").offsetWidth>0'));
  await command('Emulation.clearDeviceMetricsOverride');
  await click('restore-entry');
  await visibleDialog('confirm-action');
  await click('confirm-back');
  await click('restore-entry');
  await confirmWork();
  await status('restored to');
  assert.equal((await fetch(memberUrl,{headers:memberHeaders})).status,200);
  await go('requirements');
  await waitFor(()=>evaluate('!document.getElementById("clear-record-filters").hidden'),'original filters');
  await waitFor(()=>evaluate('!!document.querySelector("#record-list button")'),'restored record visible');
  await evaluate('document.querySelector("#record-list button").click()');
  await waitFor(()=>evaluate('!document.getElementById("record-view").hidden && document.getElementById("delete-record").getAttribute("aria-disabled")==="false"'),'restored record eligible');
  await click('delete-record');
  await submit('delete-form',{reason:'Concurrent edit check'});
  await visibleDialog('confirm-action');
  assert.equal((await fetch(memberUrl,{method:'PATCH',headers:memberHeaders,body:JSON.stringify({title,body:'Newer edit',revision:2})})).status,200);
  await confirmWork();
  await waitFor(()=>evaluate('document.getElementById("delete-error").textContent.includes("Record changed")'),'stale deletion prevented');
  await click('cancel-delete');
  assert.equal((await (await fetch(memberUrl,{headers:memberHeaders})).json()).data.revision,3);
  await click('clear-record-filters');
  await waitFor(()=>evaluate('document.querySelector("#record-count").textContent==="('+(originalCount+1)+')"'),'clear owner filters');
  console.log('Owner and member record visibility, refresh and filter counts passed.');
  await evaluate('document.querySelector("#record-search").value='+JSON.stringify(requirementId)+';document.querySelector("#record-search").dispatchEvent(new Event("input"))');
  await waitFor(()=>evaluate('!!document.querySelector("#record-list button")'),'linked requirement');
  await evaluate('document.querySelector("#record-list button").click()');
  await waitFor(()=>evaluate('!document.getElementById("view-dependencies").hidden'),'linked object blockers');
  await click('delete-record');
  assert.equal(await evaluate('document.getElementById("delete-dialog").open'),false);
  await click('view-dependencies');
  await visibleDialog('record-dependencies');
  assert.match(await evaluate('document.getElementById("dependency-list").textContent'),/FEAT-1/);
  await click('close-dependencies');
  console.log('Owner deletion, cancellation, history, restore and dependency controls passed.');
  const createBinFixture=async (resource,payload)=>{
    const response=await fetch(origin+'/api/v1/projects/'+project+'/'+resource,{
      method:'POST',headers:{...ownerHeaders,'Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal(response.status,201);
    return (await response.json()).data;
  };
  const disposable=await createBinFixture('work-items',{type:'feature',title:'Bin example',description:'Temporary',assigneeId:'owner'});
  const disposableCase=await createBinFixture('test-cases',{workId:disposable.id,title:'Bin example',description:'Example',
    required:true,steps:[{action:'Open',description:'Open page',expected:'Visible'}]});
  await createBinFixture('test-runs',{title:'Bin example',environment:'Local',buildRef:'Test',caseIds:[disposableCase.id]});
  async function removeFixture(kind,container,footer,label) {
    await evaluate('document.getElementById("'+kind+'-search").value="Bin example";document.getElementById("'+kind+'-search").dispatchEvent(new Event("input"))');
    await waitFor(()=>evaluate('document.getElementById("'+container+'").textContent.includes("Bin example")'),'find '+kind);
    await evaluate('document.querySelector("#'+container+' button").click()');
    await waitFor(()=>evaluate('document.querySelector("#'+footer+' #delete-record")?.getAttribute("aria-disabled")==="false"'),'delete enabled '+kind);
    await click('delete-record');
    await visibleDialog('delete-dialog');
    await submit('delete-form',{reason:'Temporary '+kind});
    await confirmWork();
    await status(label+' moved to Bin');
  }
  await go('tests');
  await click('tab-run-split');
  await removeFixture('run','test-runs','run-delete-actions','Test Run');
  await click('tab-case-split');
  await removeFixture('case','test-cases','case-delete-actions','Test Case');
  await go('work');
  await removeFixture('work','work-list','work-actions','Feature');
  await click('account-button');
  await go('profile');
  await click('open-bin');
  for (const label of ['Feature','Test Case','Test Run']) {
    await waitFor(()=>evaluate('document.querySelector("#bin-list button")?.textContent.startsWith("'+label+'")'),'restore '+label);
    await evaluate('document.querySelector("#bin-list button").click()');
    await waitFor(()=>evaluate('!!document.querySelector("#bin-body details")'),'history '+label);
    await click('restore-entry');
    await confirmWork();
    await waitFor(()=>evaluate('document.getElementById("bin-detail").hidden'),'restored '+label);
  }
  console.log('UI archived and restored a run, case and feature in dependency order.');
  }
  await signOut();
  await open(origin + '/');
  assert.ok(await evaluate('!document.querySelector("#login-panel").hidden'));
  await evaluate('localStorage.setItem("ai-coordinator.login","x".repeat(43))');
  await open(origin + '/');
  await waitFor(()=>evaluate('!localStorage.getItem("ai-coordinator.login") && !document.querySelector("#login-panel").hidden'),'rejected credential cleared');
  await login('owner',owner);
  console.log('Edge passed project switching, board, backlog, inverse trace, mixed run, retry, keyboard completion and reload.');
  await go('identities');
  await adminClick('new-user');
  await adminWrite('register',{user_type:'service_account',username:'ci',displayName:'Build Service'});
  await status('User created.');
  await evaluate('document.querySelector("#admin-editor").dispatchEvent(new Event("cancel",{cancelable:true}))');
  assert.ok(await evaluate('document.querySelector("#admin-editor").open && document.getElementById("issued-token").value.length===43'));
  await adminClick('dismiss-private');
  assert.ok(await evaluate('!document.getElementById("issued-token").value'));
  await waitFor(()=>evaluate('!document.getElementById("profile").hidden'),'user details');
  await adminClick('edit-profile');
  await evaluate('document.querySelector("#edit-user input").value="Updated service";document.querySelector("#edit-user input").dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("#edit-user .admin-cancel").click()');
  await visibleDialog('confirm-action');
  await click('confirm-back');
  assert.equal(await evaluate('document.querySelector("#edit-user input").value'),'Updated service');
  await adminWrite('edit-user',{displayName:'Updated service'});
  await status('User details saved.');
  assert.ok(await evaluate('document.getElementById("directory").textContent.includes("Updated service")'));
  const serviceId = await evaluate('document.querySelector("#directory [aria-current]").dataset.id');
  await go('access');
  await adminClick('grant-access');
  await adminWrite('membership',{user:serviceId});
  await status('Project access granted.');
  assert.ok(await evaluate('document.querySelector("#access-detail").textContent.includes("Unassigned")'));
  await adminClick('member-role');
  await waitFor(()=>evaluate('document.querySelector("#admin-editor").open'),'member role shortcut');
  assert.equal(await evaluate('document.querySelector("#assign").elements.user.value'),serviceId);
  await adminWrite('assign',{roleId});
  await status('Role assigned.');
  assert.ok(await evaluate('document.querySelector("#roles-detail").textContent.includes("Updated service")'));
  await go('identities');
  await waitFor(()=>evaluate('document.querySelector("#profile-projects").textContent.includes("Reviewer")'),'profile membership and role');
  await adminClick('tab-profile-projects');
  await evaluate('[...document.querySelectorAll("#profile-projects button")].find(b=>b.textContent==="Project access").click()');
  await waitFor(()=>evaluate('location.hash==="#access" && document.querySelector("#access-list [aria-current]")?.dataset.id==='+JSON.stringify(serviceId)+' && document.querySelector("#access-detail").textContent.includes("Reviewer")'),'membership shortcut');
  await adminClick('remove-member');
  assert.ok(await evaluate('document.querySelector("#member-impact").textContent.includes("Reviewer")'));
  await submit('membership',{});
  await visibleDialog('confirm-action');
  await click('confirm-back');
  assert.ok(await evaluate('document.querySelector("#admin-editor").open'));
  await adminWrite('membership',{});
  await status('Project access revoked.');
  assert.equal(await evaluate('document.querySelector("#access-list").textContent.includes("Updated service")'),false);
  await go('identities');
  await waitFor(()=>evaluate('document.querySelector("#profile-projects").textContent.includes("No memberships.")'),'access removal in profile');
  await adminClick('revoke-user');
  await confirmWork();
  await status('User revoked.');
  assert.equal(await evaluate('document.querySelector("#new-credential").hidden'),true);
  await evaluate('document.querySelector("#status-filter").value="revoked";document.querySelector("#status-filter").dispatchEvent(new Event("input"))');
  assert.ok(await evaluate('document.querySelector("#directory").textContent.includes("Updated service") && !document.querySelector("#directory").textContent.includes("Browser AI")'));
  const automation = await inviteUser('service_account');
  const serviceResponse = await fetch(automation,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'automation_check',displayName:'Service registration'})});
  assert.equal(serviceResponse.status,202);
  const serviceRequest = (await serviceResponse.json()).data;
  const ownerHeaders = {Authorization:'Bearer '+owner,'Content-Type':'application/json'};
  const serviceApproval = await fetch(origin+'/api/v1/registration-requests/'+serviceRequest.requestId+'/decision',
    {method:'PUT',headers:ownerHeaders,body:JSON.stringify({decision:'approved'})});
  assert.equal(serviceApproval.status,200);
  const serviceClaim = await fetch(automation,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  assert.equal(serviceClaim.status,201);
  assert.equal((await serviceClaim.json()).data.user_type,'service_account');
  console.log('Project directory, preview, memberships, role changes, revocation and Service account invitation passed.');
  const human = await inviteUser('human');
  await signOut();
  await command('Page.navigate',{url:human});
  await waitFor(()=>evaluate('document.querySelector("#registration")?.hidden===false'),'human form');
  await submit('registration',{username:'tester',displayName:'Sample Tester'});
  await waitFor(()=>evaluate('document.querySelector("#check")?.hidden===false'),'human pending');
  const headers = {Authorization:'Bearer '+owner,'Content-Type':'application/json'};
  let cursor = 0, request;
  do {
    const queue = await (await fetch(origin+'/api/v1/registration-requests?after='+cursor,{headers})).json();
    request = queue.data.requests.find(r=>r.username==='tester');
    cursor = queue.data.nextAfter;
  } while (!request && cursor!==null);
  assert.equal(request.user_type,'human');
  const approved = await fetch(origin+'/api/v1/registration-requests/'+request.id+'/decision',
    {method:'PUT',headers,body:JSON.stringify({decision:'approved'})});
  assert.equal(approved.status,200);
  await evaluate('document.getElementById("check").click()');
  await waitFor(()=>evaluate('document.querySelector("#claim")?.hidden===false'),'human approval');
  assert.equal(await evaluate('document.getElementById("credential").value.length'),0);
  await evaluate('document.getElementById("claim").click()');
  await waitFor(()=>evaluate('document.querySelector("#credential")?.value.length===43'),'human claim');
  assert.equal((await fetch(human)).status,404);
  const humanToken = await evaluate('document.getElementById("credential").value');
  await open(origin+'/');
  await login('user',humanToken);
  assert.ok(await evaluate('document.getElementById("manage-menu").hidden'));
  assert.equal(await evaluate('document.getElementById("project").value'),'');
  await evaluate('location.hash="work";location.hash="tests";location.hash="requirements";location.hash="my-access"');
  await waitFor(()=>evaluate('document.querySelector("[data-page=my-access]").offsetWidth>0 && document.querySelectorAll("[data-page]:not([hidden])").length===1'),'rapid switching');
  const currentUser=await fetch(origin+'/api/v1/identity',{headers:{Authorization:'Bearer '+humanToken}});
  const currentId=(await currentUser.json()).data.id;
  assert.equal((await fetch(origin+'/api/v1/users/'+currentId+'/revoke',{method:'POST',headers,body:'{}'})).status,200);
  await click('refresh-access-feed');
  await waitFor(()=>evaluate('document.querySelector("#workspace")?.hidden && document.querySelector("#login-panel")?.hidden===false'),'revoked session cleared');
  assert.equal(await evaluate('document.querySelector("#messages").children.length'),0);
  console.log('User directory, private Human invitation, rapid navigation and active session revocation passed.');
  await command('Browser.close');
  console.log('Edge browser passed: navigation, sticky mobile header, 51-item notification count, approvals, messaging and credentials.');
} catch (error) {
  console.error(error);
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
    await delay(500);
  }
  throw error;
} finally {
  ws?.close();
  for (const child of children.reverse()) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await Promise.race([exited, delay(3000, undefined, { ref: false })]);
    }
  }
  await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
