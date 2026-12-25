import {adminWorkspace} from './admin-view.js';
import {binWorkspace} from './bin-view.js';
import {testWorkspace} from './test-view.js';
import {renderWorkList} from './work-view.js';
import {splitPane, tabStrip, confirmAction} from './workspace.js';
const byId = id => document.getElementById(id);
const project = byId('project');
const status = byId('status');
const messages = byId('messages');
let token, mode, actorId;
const loginKey = 'project-coordinator.login';
const oldKey = 'ai-coordinator.login';

function savedLogin() {
  try { return localStorage.getItem(loginKey) ?? localStorage.getItem(oldKey); }
  catch { return null; }
}

function clearLogin() {
  if (token && savedLogin() === token) {
    localStorage.removeItem(oldKey);
    localStorage.removeItem(loginKey);
  }
  token = mode = undefined;
}

window.addEventListener('storage', event => {
  if ((event.key === oldKey || event.key === loginKey || event.key === null) && token && savedLogin() !== token) {
    location.reload();
  }
});
let inboxRequest = 0;
let inboxState = { scope: null, rows: [], nextBefore: null };
let pendingSend;
let reply;


let noticeTimer;
function announce(text, error = false) {
  clearTimeout(noticeTimer);
  if (['#bin','#tests','#requirements','#work','#board','#backlog','#projects','#identities','#access','#roles'].includes(location.hash) && text && !error) {
    noticeTimer = setTimeout(() => { status.textContent = ''; },4500);
  }
  status.textContent = text;
  status.classList.toggle('error', error);
}

async function api(path, method = 'GET', body, key) {
  const sentToken = token;
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  const response = await fetch('/api/v1' + path, { method, headers, body: JSON.stringify(body), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && sentToken && sentToken === token) {
      clearLogin();
      if (!byId('workspace').hidden) location.reload();
    }
    const error = new Error(result.error?.message ?? 'Request failed');
    error.status = response.status;
    error.blockers = result.error?.blockers;
    throw error;
  }
  return result.data;
}

function on(id, event, action) {
  byId(id).addEventListener(event, async e => {
    e.preventDefault();
    const form = e.currentTarget;
    const button = event === 'submit' ? form.querySelector('button:not([type="button"])') : form.tagName === 'BUTTON' ? form : null;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    announce('');
    try { await action(form); }
    catch (error) { announce(error.message, true); }
    finally { if (button) button.disabled = false; }
  });
}

const values = form => Object.fromEntries(new FormData(form));
function projectPath() {
  if (!project.value) throw new Error('Select a project first.');
  return '/projects/' + encodeURIComponent(project.value);
}
const option = (label, value) => new Option(label, value);
function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function setReply(value) {
  reply = value;
  byId('reply-context').hidden = !value;
  byId('role-picker').hidden = Boolean(value);
  byId('send').elements.targetRoleId.disabled = Boolean(value);
  byId('reply-label').textContent = value ? 'Reply to #' + value.id + (value.mode === 'author' ? ' · Author only' : ' · Original audience') : '';
}

function replyButton(label, value) {
  const button = element('button', label);
  button.addEventListener('click', () => {
    compose(value);
  });
  return button;
}

async function loadProjects(selected = project.value) {
  const projects = await api('/projects');
  projectOptions(projects,selected,mode==='owner' && !byId('workspace').hidden);
}

function projectOptions(projects,selected,preserveEmpty=false) {
  project.replaceChildren(...projects.map(p => option(p.name, p.id)));
  if (!projects.length) project.add(option('No projects available', ''));
  if (projects.some(p => p.id === selected)) project.value = selected;
  else if (projects.length && preserveEmpty) {
    project.add(option('Select a project',''),0);
    project.value = '';
  }
  if (reply?.projectId !== project.value) setReply(undefined);
}

const admin = adminWorkspace({api,project,projectOptions,navigate,announce,loadNotifications,owner:()=>mode==='owner'});

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const localDay = date => date.toDateString();
const inboxScope = () => JSON.stringify([project.value,byId('unread').checked,byId('message-search').value.trim(),byId('delivery').value]);

function dayLabel(date) {
  if (!date) return 'Date unavailable';
  const today = new Date();
  if (localDay(date) === localDay(today)) return 'Today';
  today.setDate(today.getDate() - 1);
  return localDay(date) === localDay(today) ? 'Yesterday' : dayFormat.format(date);
}

function renderMessages(rows, path, unread, scope) {
  const fragment = document.createDocumentFragment();
  let previousDay;
  for (const message of rows) {
    const date = message.createdAt === null ? null : new Date(message.createdAt);
    const day = date ? localDay(date) : null;
    if (day !== previousDay) {
      const heading = element('h3', dayLabel(date));
      heading.className = 'message-day';
      fragment.append(heading);
      previousDay = day;
    }
    const card = document.createElement('article');
    const reference = message.parentId ? ' · Reply to #' + message.parentId : '';
    const header = element('small', 'Message #' + message.id + ' · ' + message.senderLabel + ' > ' + message.recipientLabel + reference);
    if (date) {
      const time = element('time', clockFormat.format(date));
      time.dateTime = date.toISOString();
      header.append(document.createTextNode(' · '), time);
    }
    card.append(header, element('p', message.summary));
    if (message.evidenceRefs.length) card.append(element('pre', message.evidenceRefs.join('\n')));
    card.append(replyButton('Reply to author', { id: message.id, mode: 'author', projectId: project.value }));
    if (message.delivery !== 'author') card.append(replyButton('Reply to audience', { id: message.id, mode: 'audience', projectId: project.value }));
    if (unread) {
      const read = element('button', 'Mark read');
      read.addEventListener('click', async () => {
        read.disabled = true;
        try {
          await api(path + '/messages/' + message.id + '/read', 'PUT');
          if (scope === inboxScope()) await loadInbox();
        } catch (error) {
          if (scope === inboxScope()) announce(error.message, true);
          read.disabled = false;
        }
      });
      card.append(read);
    }
    fragment.append(card);
  }
  if (rows.length) messages.replaceChildren(fragment);
  else messages.textContent = unread ? 'No unread messages.' : 'No messages yet.';
}

async function loadInbox(append = false) {
  const request = ++inboxRequest;
  const scope = inboxScope();
  const current = () => request === inboxRequest && scope === inboxScope();
  const olderButton = byId('more');
  const refreshButton = byId('refresh-messages');
  const switched = inboxState.scope !== scope;
  if (switched) {
    inboxState = { scope, rows: [], nextBefore: null };
    messages.replaceChildren();
    byId('assignment').replaceChildren();
    byId('assignment').hidden = true;
    olderButton.hidden = true;
  }
  byId('new-message').disabled = true;
  refreshButton.hidden = !project.value;
  if (!project.value) {
    messages.textContent = 'Select a project to view messages.';
    return;
  }
  const path = projectPath();
  const unread = mode === 'user' && byId('unread').checked;
  const previous = inboxState;
  if (append && previous.nextBefore === null) return;

  const fetchPage = before => {
    const query = new URLSearchParams({ order: 'latest', limit: '30', unread: String(unread) });
    const term=byId('message-search').value.trim();
    if(term) query.set('q',term);
    if(byId('delivery').value) query.set('delivery',byId('delivery').value);
    if (before !== null) query.set('before', String(before));
    return api(path + '/messages?' + query);
  };
  olderButton.disabled = refreshButton.disabled = true;
  try {
    let [page, assignment, roles] = await Promise.all([
      fetchPage(append ? previous.nextBefore : null),
      mode === 'user' && !append ? api(path + '/assignment') : null,
      !append ? api(path + '/roles') : null
    ]);
    if (!current()) return;
    const rows = append ? [...previous.rows, ...page.messages] : [...page.messages];
    const boundary = previous.rows.at(-1)?.id;
    // Re-read previously loaded history, including any arrivals between it and the first page.
    while (!append && boundary !== undefined && page.nextBefore !== null && rows.at(-1).id > boundary) {
      page = await fetchPage(page.nextBefore);
      if (!current()) return;
      rows.push(...page.messages);
    }
    let nextBefore = page.nextBefore;
    if (!append && boundary !== undefined && rows.length > 30) {
      const firstOlder = rows.findIndex(row => row.id < boundary);
      const retain = firstOlder < 0 ? rows.length : Math.max(30, firstOlder);
      if (retain < rows.length) {
        rows.length = retain;
        nextBefore = rows.at(-1).id;
      }
    }
    const uniqueRows = [...new Map(rows.map(row => [row.id, row])).values()];
    if (roles) {
      const select = byId('send').elements.targetRoleId;
      const target = select.value;
      select.replaceChildren(option('Everyone in project', ''), ...roles.map(role =>
        option(role.name + ' (' + role.activeParticipantCount + ')', role.id)));
      if (roles.some(role => role.id === target)) select.value = target;
    }
    if (assignment) {
      const panel = byId('assignment');
      panel.replaceChildren();
      if (assignment.role) panel.append(element('h2', assignment.role.name), element('p', assignment.role.description), element('pre', assignment.role.responsibilitiesMarkdown));
      else panel.append(element('p', 'Project access granted. No role assigned.'));
      panel.hidden = false;
    }
    byId('new-message').disabled = false;
    const scroll=byId('message-scroll');
    const top=scroll.scrollTop;
    renderMessages(uniqueRows, path, unread, scope);
    scroll.scrollTop=append?top:0;
    inboxState = { scope, rows: uniqueRows, nextBefore };
    olderButton.hidden = nextBefore === null;
  } catch (error) {
    if (current()) throw error;
  } finally {
    if (current()) olderButton.disabled = refreshButton.disabled = false;
  }
}

// Only retain public selection IDs in this tab. Revalidate access on reload.
const resumeKey = 'project-coordinator.resume';
window.addEventListener('pagehide', () => {
  if (!token || !mode || byId('workspace').hidden) return;
  const recordId = location.hash === '#requirements' && recordProject === project.value
    ? recordSelection?.id : undefined;
  try {
    sessionStorage.setItem(resumeKey, JSON.stringify({actorId, projectId:project.value, recordId}));
  } catch { /* The URL still identifies the page. */ }
});

async function connect(credential, expectedMode) {
  const route = expectedMode ? 'messages' : location.hash.slice(1) || 'messages';
  let resume;
  try {
    resume = JSON.parse(sessionStorage.getItem(resumeKey));
    sessionStorage.removeItem(resumeKey);
  } catch { /* Storage may be disabled. */ }
  token = credential;
  try {
    const identity = await api('/identity');
    if (expectedMode && identity.category !== expectedMode) throw new Error('Select the access type that matches your token.');
    mode = identity.category;
    actorId = identity.id;
    if (expectedMode || resume?.actorId !== actorId) resume = null;
    await loadProjects(resume?.projectId);
    if (route === 'messages') await loadInbox();
  } catch (error) {
    token = mode = undefined;
    throw error;
  }
  if (expectedMode || savedLogin() === token) {
    try { localStorage.setItem(loginKey, token); localStorage.removeItem(oldKey); }
    catch { announce('Browser storage unavailable. Sign in again after refreshing.',true); }
  }
  byId('manage-menu').hidden = mode !== 'owner';
  byId('my-access').hidden = mode !== 'user';
  byId('open-bin').hidden = mode !== 'owner';
  byId('registration-section').hidden = mode !== 'owner';
  byId('unread-control').hidden = mode !== 'user';
  byId('login-panel').hidden = true;
  byId('workspace').hidden = false;
  byId('app-nav').hidden = false;
  const state = route === 'requirements' && resume?.projectId === project.value
    ? {projectId:project.value, recordId:resume.recordId} : null;
  if (route === 'messages') {
    history.replaceState(null, '', '#messages');
    showPage('messages');
  } else {
    history.replaceState(state, '', location.href);
    await navigate(route);
  }
  if (!['notifications','my-access'].includes(location.hash.slice(1))) await loadNotifications();
}

on('login', 'submit', async form => {
  const data = values(form);
  form.elements.token.value = '';
  await connect(data.token.trim(), data.mode);
});

on('sign-out', 'click', async () => {
  if (admin.locked && !await admin.guard()) return;
  if (location.hash==='#tests' && !await tests.guard()) return;
  clearLogin();
  location.reload();
});
on('project', 'change', async () => {
  if(draftDialog){
    const next=project.value;
    project.value=draftDialog.project;
    if(!await cancelDraft())return;
    project.value=next;
  }
  if (mode==='owner' && ownerPages.has(location.hash.slice(1))) {
    if (admin.locked) {
      const next = project.value;
      project.value = admin.scope;
      if (!await admin.guard()) return;
      project.value = next;
    }
    byId('send').reset();
    setReply(undefined);
    return admin.enter(location.hash.slice(1));
  }
  if (editor.open) {
    const next = project.value;
    project.value = editing.projectId;
    if (!await cancelEditor()) return;
    project.value = next;
  }
  if (['#work','#board','#backlog'].includes(location.hash)) {
    if (workDialog.open) {
      const next = project.value;
      project.value = workView.projectId;
      if (!await cancelWorkEdit()) return;
      project.value = next;
    }
    rememberWork();
    setupWork(location.hash.slice(1));
    return loadWork();
  }
  if (location.hash==='#profile') return loadProfile(byId('account-details'));
  if (location.hash==='#bin') return bin.enter();
  if (location.hash==='#my-access'||location.hash==='#notifications') return loadNotifications();
  if (location.hash === '#requirements') return loadRecords();
  if (location.hash === '#tests') {
    const next = project.value;
    project.value = tests.projectId;
    if (!await tests.guard()) return;
    project.value = next;
    return tests.enter();
  }
  byId('send').reset();
  byId('send').elements.targetRoleId.replaceChildren(option('Everyone in project', ''));
  setReply(undefined);
  return loadInbox();
});
on('cancel-reply','click',()=>compose());
on('delivery','change',()=>loadInbox());
let searchTimerMessages;
byId('message-search').oninput=()=>{
  clearTimeout(searchTimerMessages);
  searchTimerMessages=setTimeout(()=>loadInbox().catch(error=>announce(error.message,true)),180);
};
on('unread', 'change', () => loadInbox());
on('more', 'click', () => loadInbox(true));
on('refresh-messages', 'click', async () => { await loadInbox(); });
on('refresh', 'click', async () => {
  await Promise.all([loadProjects(), loadNotifications()]);
});
const composer=byId('composer');
const accessEditor=byId('access-editor');
let draftDialog,posting=false;
window.addEventListener('beforeunload',event=>{
  if(draftDialog?.dirty || posting){event.preventDefault();event.returnValue=true;}
});
function beginDraft(dialog,form){
  draftDialog={dialog,form,route:location.hash,project:project.value,dirty:false};
  form.querySelector('[role=alert]').textContent='';
  dialog.showModal();
}
function compose(value){
  const form=byId('send');
  if(!composer.open) {
    form.reset();
    beginDraft(composer,form);
  }
  setReply(value);
  byId('compose-title').textContent=value?'Reply to message':'New message';
  byId('compose-project').textContent=project.selectedOptions[0].text;
  if(value){
    const parent=inboxState.rows.find(m=>m.id===value.id);
    if(parent) byId('reply-label').textContent+=' · '+parent.senderLabel+' > '+parent.recipientLabel+'\n'+parent.summary;
  }
  form.elements.summary.focus();
}
function finishDraft(){
  draftDialog.form.reset();
  draftDialog.dialog.close();
  draftDialog=null;
  setReply(undefined);
}
async function cancelDraft(){
  if(posting)return false;
  if(draftDialog.dirty && !await confirmAction('Discard draft?','Unsaved changes will be lost.','Discard','Keep editing'))return false;
  finishDraft();
  return true;
}
for(const dialog of [composer,accessEditor]){
  dialog.oncancel=e=>{e.preventDefault();void cancelDraft();};
  dialog.oninput=()=>{draftDialog.dirty=true;};
}
byId('new-message').onclick=()=>compose();
byId('close-compose').onclick=byId('cancel-compose').onclick=cancelDraft;
on('refresh-access-feed','click',loadNotifications);
for(const kind of ['project','role']){
  const form=byId('request-'+kind);
  form.querySelector('[type=button]').onclick=cancelDraft;
  on('ask-'+kind,'click',()=>{
    if(kind==='role')projectPath();
    byId('ask-title').textContent=kind==='project'?'Request project access':'Request role · '+project.selectedOptions[0].text;
    for(const f of accessEditor.querySelectorAll('form'))f.hidden=f!==form;
    beginDraft(accessEditor,form);
    form.querySelector('input').focus();
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    const value=form.querySelector('input').value.trim();
    if(posting||!value)return;
    if(!await confirmAction('Submit request?',byId('ask-title').textContent+'\n'+value,'Submit request'))return;
    posting=form.inert=true;
    try{
      await api('/access-requests','POST',kind==='project'?{kind,projectId:value}:{kind,projectId:project.value,roleTag:value});
      finishDraft();
      await loadNotifications();
      announce((kind==='project'?'Project':'Role')+' request submitted.');
    }catch(error){form.querySelector('[role=alert]').textContent=error.message;}
    finally{posting=form.inert=false;}
  };
}
on('send', 'submit', async form => {
  const path = projectPath() + '/messages';
  const data = values(form);
  const body = {
    summary: data.summary,
    evidenceRefs: data.refs.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  };
  if (reply) {
    body.parentId = reply.id;
    body.replyMode = reply.mode;
  } else if (data.targetRoleId) body.targetRoleId = data.targetRoleId;
  const payload = JSON.stringify([path, body]);
  if (pendingSend?.payload !== payload) pendingSend = { payload, key: crypto.randomUUID() };
  posting=form.inert=true;
  try {
    await api(path, 'POST', body, pendingSend.key);
  } catch (error) {
    if (error.status >= 400 && error.status < 500) pendingSend = undefined;
    form.querySelector('[role=alert]').textContent=error.message;
    return;
  }finally{posting=form.inert=false;}
  pendingSend = undefined;
  finishDraft();
  try{await loadInbox();}catch{announce('Message sent. Refresh messages to reload.',true);return;}
  announce('Message sent.');
});


const ownerPages = new Set(['projects', 'roles', 'identities', 'access']);
const accountButton = byId('account-button');
const accountMenu = byId('account-menu');
function positionAccount() {
  if (accountMenu.hidden) return;
  const rect = accountButton.getBoundingClientRect();
  const top = Math.min(rect.bottom+6,innerHeight/2);
  accountMenu.style.top = top+'px';
  accountMenu.style.maxHeight = (innerHeight-top-12)+'px';
  accountMenu.style.right = Math.max(12,Math.min(innerWidth-rect.right,innerWidth-accountMenu.offsetWidth-12))+'px';
}
function closeAccount() {
  accountMenu.hidden = true;
  accountButton.setAttribute('aria-expanded','false');
}
function accountField(label,value) {
  const field = element('div','');
  field.className='account-field';
  field.append(element('small',label),element('strong',value));
  return field;
}
const profileRequests = new WeakMap();
async function loadProfile(target) {
  const request = {};
  profileRequests.set(target,request);
  target.textContent='Loading profile…';
  const selected = project.value;
  let data;
  try { data = await api('/me/profile'); }
  catch(error) {
    if (profileRequests.get(target)===request) target.textContent=error.message;
    return;
  }
  if (profileRequests.get(target)!==request || !token || selected!==project.value || data.id!==actorId) return;
  const owner = data.category==='owner';
  const type = owner ? 'Administrator' : {human:'Human',ai:'AI',service_account:'Service account'}[data.user_type];
  const member = data.memberships.find(m=>m.projectId===selected);
  const title = element('div','');
  title.className='account-name';
  const name = element('div','');
  name.append(element('strong',data.displayName));
  if (data.username) name.append(element('small','@'+data.username));
  name.append(element('small',type));
  const initials = data.displayName.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
  title.append(element('span',initials),name);
  const current = accountField('Current project',selected ? project.selectedOptions[0].text : 'None selected');
  if (target===byId('account-preview')) {
    target.replaceChildren(title,current);
    if (owner) target.append(accountField('Access','All projects'));
    else if (selected) target.append(accountField('Project role',member ? member.roleName || 'Unassigned' : 'No access'));
    return;
  }
  const info = element('section','');
  info.append(title,accountField('Public ID',data.id));
  if (!owner) info.append(accountField('Description',data.description || 'No description provided.'));
  const access = element('section','');
  access.append(element('h3',owner?'Administrator access':'Project memberships'));
  if (owner) access.append(element('p','You can manage all projects.'),current);
  else if (!data.memberships.length) access.append(element('p','No project memberships yet.'));
  for (const m of data.memberships) {
    const row = accountField(m.projectName,m.roleName || 'Unassigned');
    if (m===member) {
      row.classList.add('current');
      row.append(element('small','Current project'));
    }
    access.append(row);
  }
  target.replaceChildren(info,access);
}
accountButton.onclick=()=>{
  if (!accountMenu.hidden) return closeAccount();
  setPreview(false);
  byId('manage-menu').open=false;
  accountMenu.hidden=false;
  accountButton.setAttribute('aria-expanded','true');
  positionAccount();
  void loadProfile(byId('account-preview'));
};
window.addEventListener('resize',positionAccount);
for (const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
  if (!byId('account-control').contains(e.target)) closeAccount();
});
accountMenu.querySelector('a').onclick=()=>{
  closeAccount();
  if (location.hash==='#profile') byId('refresh-profile').focus();
};
on('refresh-profile','click',()=>loadProfile(byId('account-details')));
byId('open-bin').onclick=()=>{ if(mode==='owner') location.hash='bin'; };
const pages = [...document.querySelectorAll('[data-page]')];

function setPreview(open) {
  byId('notification-preview').hidden = !open;
  byId('notifications').setAttribute('aria-expanded', String(open));
}

function showPage(requested, focus = false) {
  bin.invalidate();
  tests.invalidate();
  rememberWork();
  admin.invalidate();
  const allowed = ['messages', 'notifications', 'work', 'board', 'backlog', 'requirements', 'tests','profile'].includes(requested) ||
    (mode==='owner' && requested==='bin') ||
    (mode === 'owner' ? ownerPages.has(requested) : requested === 'my-access');
  const route = allowed ? requested : 'messages';
  if (route !== requested) history.replaceState(null, '', '#' + route);
  for (const page of pages) {
    page.hidden = page.dataset.page !== (['board','backlog'].includes(route) ? 'work' : route);
    if (focus && !page.hidden) page.querySelector('[data-page-title]').focus({ preventScroll: true });
  }
  for (const link of document.querySelectorAll('[data-route]')) {
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  byId('manage-menu').classList.toggle('current', ownerPages.has(route));
  byId('board-filter').hidden = route !== 'board';
  byId('work-page-title').textContent = ({ board: 'Board', backlog: 'Backlog' })[route] ?? 'Project work';
  if (['requirements','work','backlog','board'].includes(route)) announce('');
  setRecordRoute(route === 'requirements');
  setupWork(route);
  byId('project-trace').hidden = true;
  byId('manage-menu').open = false;
  setPreview(false);
  closeAccount();
  if (focus) window.scrollTo(0, 0);
  return route;
}

async function navigate(route) {
  const page = showPage(route, true);
  try {
    if (page==='profile') await loadProfile(byId('account-details'));
    else if (page==='bin') await bin.enter();
    else if (page === 'notifications' || page==='my-access') await loadNotifications();
    else if (['work','board','backlog'].includes(page)) {
      await loadWork();
    }
    else if (page === 'requirements') {
      const target = history.state?.projectId === project.value ? history.state.recordId : null;
      await loadRecords(false,target && target !== recordSelection?.id ? target : null);
    }
    else if (page === 'tests') await tests.enter();
    else if (page === 'messages') {
      await loadProjects();
      await loadInbox();
    }
    else if (ownerPages.has(page)) await admin.enter(page);
  } catch (error) {
    announce(error.message, true);
  }
}

window.addEventListener('hashchange', async () => {
  if (bin.locked) {
    history.replaceState(history.state,'','#'+document.querySelector('[data-page]:not([hidden])').dataset.page);
    return;
  }
  if(draftDialog){
    const dest=location.hash;
    history.replaceState(null,'',draftDialog.route);
    if(!await cancelDraft())return;
    history.replaceState(null,'',dest);
  }
  if (admin.locked) {
    const destination = location.hash;
    history.replaceState(null,'','#'+document.querySelector('[data-page]:not([hidden])').dataset.page);
    if (!await admin.guard()) return;
    history.replaceState(null,'',destination);
  }
  if (tests.needsGuard()) {
    const destination = location.hash;
    history.replaceState(null,'','#tests');
    if (!await tests.guard()) return;
    history.replaceState(null,'',destination);
  }
  if (workDialog.open) {
    const destination = location.hash;
    history.replaceState(null,'','#' + workView.route);
    if (!await cancelWorkEdit()) return;
    history.replaceState(null,'',destination);
  }
  if (editor.open) {
    const destination = location.hash;
    history.replaceState(null,'','#requirements');
    if (!await cancelEditor()) return;
    history.replaceState(null,'',destination);
  }
  if (token && !byId('workspace').hidden) void navigate(location.hash.slice(1));
});
for (const link of document.querySelectorAll('[data-route]')) {
  link.addEventListener('click', event => {
    if (location.hash === '#tests' && link.hash === '#tests') { event.preventDefault(); return; }
    if (location.hash === link.hash) {
      event.preventDefault();
      void navigate(link.dataset.route);
    }
  });
}
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.notification-control')) setPreview(false);
  if (!event.target.closest('#manage-menu')) byId('manage-menu').open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!accountMenu.hidden) {
    closeAccount();
    accountButton.focus();
    return;
  }
  if (!byId('notification-preview').hidden) {
    setPreview(false);
    byId('notifications').focus();
  } else if (byId('manage-menu').open) {
    byId('manage-menu').open = false;
    byId('manage-menu').querySelector('summary').focus();
  }
});

const categories = {registration:'User registration',project:'Project access',role:'Role request',membership:'Membership'};
const feeds = ['notifications','my-access'].map(route=>{
  const root=byId(route+'-split');
  const view={root,route,show:splitPane(root,'layout.'+route),list:root.querySelector('.admin-list'),
    detail:root.querySelector('.admin-detail'),more:root.querySelector('.more'),limit:20,
    controls:[...root.querySelectorAll('input,select')]};
  for (const input of view.controls) input.oninput=()=>{view.limit=20;renderFeed(view);};
  view.more.onclick=()=>{view.limit+=20;renderFeed(view);};
  return view;
});
let notices=[], memberships=[], notificationVersion=0;
async function readRequestFeed(path, filter) {
  const rows=[];
  let cursor=null;
  do {
    const query=new URLSearchParams(filter);
    if(cursor!==null) query.set('after',cursor);
    const page=await api(path+'?'+query);
    rows.push(...page.requests);
    cursor=page.nextAfter;
  } while(cursor!==null);
  return rows.reverse();
}
function requestLabel(item) {
  if(item.kind==='registration') return item.displayName+' (@'+item.username+') · '+item.user_type;
  const name=[...project.options].find(entry=>entry.value===item.projectId)?.text;
  return [item.userName,name||item.projectId,item.roleTag].filter(Boolean).join(' · ');
}
function showRequest(view,item,focus) {
  const detail=view.detail;
  const body=detail.querySelector('.pane-scroll');
  const title=detail.querySelector('h3');
  const actions=detail.querySelector('.action-footer');
  const same=view.key===item.key;
  const top=same?body.scrollTop:0;
  view.key=item.key;
  view.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  [...view.list.children].find(b=>b.dataset.key===item.key)?.setAttribute('aria-current','true');
  view.root.querySelector('.placeholder').hidden=true;
  detail.hidden=false;
  title.textContent=categories[item.kind]+' · '+item.status;
  body.replaceChildren(element('h3',requestLabel(item)));
  for(const [name,value] of [['Project ID',item.projectId],['Request ID',item.id],['User ID',item.userId],['Role tag',item.roleTag],['Description',item.description],['Deadline',item.deadline && new Date(item.deadline).toLocaleString()]]) {
    if(value) body.append(element('strong',name),element('p',value));
  }
  if(item.responsibilitiesMarkdown) body.append(element('pre',item.responsibilitiesMarkdown));
  actions.replaceChildren();
  actions.hidden=mode!=='owner'||item.status!=='pending';
  if(!actions.hidden) for(const [label,decision] of [['Approve','approved'],['Reject','rejected']]) {
    actions.append(actionButton(label,async()=>{
      if(!await confirmAction(label+' '+categories[item.kind].toLowerCase()+'?',requestLabel(item)+'\n'+item.id,label)) return;
      const path=item.kind==='registration'?'/registration-requests/':'/access-requests/';
      await api(path+item.id+'/decision','PUT',{decision});
      await loadNotifications();
      announce((item.kind==='registration'?'Registration ':'Request ')+decision+'.');
    }));
  }
  body.scrollTop=top;
  if(focus){view.show(true);if(view.root.querySelector('.back').offsetWidth)title.focus();}
}
function renderFeed(view) {
  const [search,category,state]=view.controls.map(c=>c.value.trim().toLowerCase());
  const items=(view.route==='notifications'?notices:[...memberships,...notices]).filter(item=>
    (!category||category===item.kind) && (!state || (state==='pending'?item.status==='pending':item.status!=='pending'&&item.kind!=='membership')) &&
    [requestLabel(item),item.projectId,item.id,item.description].join(' ').toLowerCase().includes(search));
  const shown=items.slice(0,view.limit);
  view.more.hidden=shown.length>=items.length;
  const top=view.list.parentNode.scrollTop;
  view.list.replaceChildren(...shown.map(item=>{
    const row=element('button','');
    row.dataset.key=item.key;
    const badge=element('span',item.status);
    badge.className='badge '+item.status;
    row.append(element('small',categories[item.kind]),element('strong',requestLabel(item)),badge);
    row.onclick=()=>showRequest(view,item,true);
    return row;
  }));
  if(!items.length)view.list.textContent='No matching entries.';
  view.list.parentNode.scrollTop=top;
  const selected=shown.find(row=>row.key===view.key);
  if(selected) showRequest(view,selected,false);
  else {
    view.key=null;
    view.detail.hidden=true;
    view.root.querySelector('.placeholder').hidden=false;
    view.show(false);
  }
}
async function loadNotifications() {
  const version=++notificationVersion;
  const own=mode==='owner';
  const mine=location.hash==='#my-access'&&!own;
  const state=byId(mine?'access-feed-state':'notification-state');
  state.textContent='Loading notifications…';
  const preview=byId('notification-preview-items');
  const badge=byId('notification-count');
  try {
    const [registrations,access,projects]=await Promise.all([
      own?readRequestFeed('/registration-requests',{scope:'all'}):[],
      readRequestFeed('/access-requests'),
      mine?api('/projects'):null
    ]);
    let rows;
    if(projects) rows=await Promise.all(projects.map(async p=>{
      const {role}=await api('/projects/'+p.id+'/assignment');
      return {key:'membership:'+p.id,kind:'membership',projectId:p.id,status:'active',roleTag:role?.tag??'Unassigned',
        description:role?.description,responsibilitiesMarkdown:role?.responsibilitiesMarkdown};
    }));
    if(version!==notificationVersion)return;
    if(rows){memberships=rows;projectOptions(projects,project.value);}
    notices=[...registrations.map(r=>({...r,kind:'registration'})),...access]
      .map(r=>({...r,key:r.kind+':'+r.id})).sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending')||b.sequence-a.sequence);
    feeds.forEach(renderFeed);
    const pending=notices.filter(row=>row.status==='pending');
    badge.hidden=!own||!pending.length;
    badge.textContent=badge.hidden?'':String(pending.length);
    byId('notifications').setAttribute('aria-label',badge.hidden?'Notifications':'Notifications, '+pending.length+' pending approvals');
    preview.replaceChildren();
    for(const kind of ['registration','project','role']){
      const group=(own?pending:notices).filter(item=>item.kind===kind).slice(0,3);
      if(!group.length)continue;
      preview.append(element('h3',categories[kind]));
      const list=element('ul','');
      for(const row of group) list.append(element('li',requestLabel(row)+' · '+row.status));
      preview.append(list);
    }
    if(!preview.children.length)preview.textContent=own?'No pending approvals.':'No notifications.';
    state.textContent='';
  } catch(error) {
    if(version!==notificationVersion)return;
    badge.hidden=true;
    notices=[]; memberships=[];
    feeds.forEach(renderFeed);
    preview.textContent='Refresh notifications to retry.';
    state.textContent=error.message;
  }
}
byId('notifications').addEventListener('click', () => {
  const open = byId('notification-preview').hidden;
  byId('manage-menu').open = false;
  setPreview(open);
  if (open) void loadNotifications();
});

let workSelection, workView, workEdit, workTimer;
let workRequest = 0, workDetailRequest = 0;
const workForm = byId('work-form');
const workDialog = byId('work-editor');
const workList = byId('work-list');
const workScroll = byId('work-scroll');
const workDetails = byId('work-detail-scroll');
const workSplit = byId('work-split');
const showWorkDetail = splitPane(workSplit,'layout.work.width');
const childTypes = {package:['feature'],feature:['part','issue','bug'],part:['task','issue','bug'],task:['issue','bug']};
const workViews = new Map();
const workFields = {q:'work-search',type:'work-type',state:'work-state',person:'work-person'};
for (const key of ['type','state']) {
  for (const entry of workForm.elements[key].options) byId(workFields[key]).add(option(entry.text,entry.value));
}
const chooseWorkTab = tabStrip(byId('work-view'),name => {
  if (workView.tab !== name) workDetails.scrollTop = 0;
  workView.tab = name;
});
function rememberWork() {
  if (!workView) return;
  workView.top = workScroll.scrollTop;
  workView.detailTop = workDetails.scrollTop;
  const board = workList.querySelector('.kanban-columns');
  if (!board) return;
  workView.left = board.scrollLeft;
  for (const col of board.children) workView.columns[col.dataset.column] = col.scrollTop;
}
function clearWork(forget = true) {
  workDetailRequest++;
  traceRequest++;
  workSelection = null;
  for (const id of ['work-heading','work-meta','work-description','work-family','work-links','work-case-list','completion-blockers']) byId(id).replaceChildren();
  byId('complete-work').hidden = true;
  if (forget && workView) workView.selected = null;
  byId('work-view').hidden = true;
  byId('work-empty').hidden = false;
  byId('work-completion').hidden = true;
  byId('project-trace').hidden = true;
  workList.querySelector('[aria-current]')?.removeAttribute('aria-current');
  showWorkDetail(false);
}
function setupWork(route) {
  clearTimeout(workTimer);
  workRequest++;
  clearWork(false);
  workView = null;
  if (!['board','backlog','work'].includes(route)) return;
  const key = project.value + '/' + route;
  if (!workViews.has(key)) workViews.set(key,{
    route, projectId:project.value, q:'', type:route==='board'?'task':'', state:'',person:'',
    folded:new Set(), items:[], names:new Map(), top:0, left:0, columns:{}, detailTop:0
  });
  workView = workViews.get(key);
  workSplit.classList.toggle('board',route==='board');
  byId('work-directory-head').hidden = route==='board';
  byId('work-filters').hidden = route!=='work';
  byId('expand-tree').hidden = byId('collapse-tree').hidden = route!=='backlog';
  byId('work-list-title').textContent = route==='backlog' ? 'Hierarchy' : 'Work items';
  byId('new-work').disabled = true;
  byId('more-work').hidden = true;
  byId('work-loading').textContent = '';
  byId('work-trace').append(byId('project-trace'));
  workList.replaceChildren();
  syncWorkFilters();
}
function syncWorkFilters() {
  for (const [key,id] of Object.entries(workFields)) byId(id).value = workView[key];
  if (workView.route === 'board') byId('board-type').value = workView.type;
  byId('restore-work').hidden = !workView.restore;
}
function currentWork(view) {
  return view && view === workView && view.projectId === project.value && location.hash === '#' + view.route && !!token;
}
function drawWork() {
  const view = workView;
  renderWorkList(workList,view,view.items,view.names,completionSummary,id => {
    if (currentWork(view)) openWork(view.projectId,id).catch(error => announce(error.message,true));
  });
  workScroll.scrollTop = view.top;
  byId('more-work').hidden = !view.cursor;
}

function actionButton(label, action) {
  const button = element('button',label);
  button.type = 'button';
  button.addEventListener('click',async () => {
    button.disabled = true;
    try { await action(); }
    catch (error) { announce(error.message,true); }
    finally { button.disabled = false; }
  });
  return button;
}

function testButtons(row,projectId,workId,caseId,result,filter={workId}) {
  const open = execution => {
    if (projectId === project.value) return showLinkedTests(filter,caseId,execution);
  };
  row.append(actionButton('View case',()=>open()));
  const execution = result?.previous ?? result;
  if (execution?.runId) row.append(actionButton(result.previous ? 'View previous result' : 'View result',()=>open(execution)));
}

function completionSummary(item) {
  const gate = item.completion;
  const progress = gate.childrenTotal ? gate.childrenDone + '/' + gate.childrenTotal + ' children done · ' : '';
  return progress + (item.state === 'done' ? 'Done' : gate.blockers.length
    ? gate.blockers.length + ' blocking completion' : 'Ready to complete');
}

function renderCompletion(item) {
  const gate = item.completion;
  const done = item.state === 'done';
  const derived = gate.completionMode === 'derived';

  byId('work-completion').hidden = false;
  byId('completion-status').textContent = completionSummary(item) + (derived ? ' · Automatic' : ' · Work revision ' + item.workRevision);
  byId('complete-work').hidden = derived || done || !gate.canComplete;
  byId('reopen-work').hidden = derived || !done;
  byId('invalidate-work').hidden = gate.completionMode !== 'explicit';
  byId('completion-blockers').replaceChildren(...gate.blockers.map(blocker => {
    const row = element('li',blocker.message + ' ');
    if (blocker.caseId) testButtons(row,item.projectId,item.id,blocker.caseId,blocker);
    if (blocker.itemId !== item.id) row.append(actionButton('Open ' + blocker.itemId,() => openWork(item.projectId,blocker.itemId)));
    return row;
  }));
}

async function refreshItem(item) {
  if (workSelection === item && currentWork(workView)) await loadWork();
}

for (const [button,action] of [['complete-work','complete'],['reopen-work','reopen'],['invalidate-work','implementation_changed']]) {
  on(button,'click',async () => {
    const item = workSelection;
    if (!item || !currentWork(workView) || workDialog.open) return;
    const warning = action === 'complete' ? 'Completion checks will run again.' : 'This can invalidate test results and reopen related work.';
    if (!await confirmAction(byId(button).textContent + '?',item.id + ' · ' + item.title + '\nRevision ' + item.revision + '\n' + warning,byId(button).textContent)) return;
    if (workSelection !== item || !currentWork(workView)) return;
    try {
      await api(projectPath() + '/work-items/' + item.id + '/transition','POST',{action,revision:item.revision});
    } catch (error) {
      if (error.status === 409) await refreshItem(item);
      throw error;
    }
    await refreshItem(item);
    announce(item.id + (action === 'complete' ? ' completed.' : action === 'reopen' ? ' reopened.' : ' implementation changed.'));
  });
}

async function openWork(projectId, id, refresh = false) {
  const view = workView;
  if (!currentWork(view) || view.projectId !== projectId) return;
  const request = ++workDetailRequest;
  const current = () => currentWork(view) && request === workDetailRequest;
  const path = projectPath() + '/work-items';
  let item;
  try {
    item = await api(path + '/' + encodeURIComponent(id));
  } catch (error) {
    if (!current()) return;
    if ([403,404].includes(error.status)) clearWork();
    throw error;
  }
  if (!current()) return;
  const same = view.selected === id;
  const top = same ? (workSelection ? workDetails.scrollTop : view.detailTop) : 0;
  if (!refresh && view.pending !== id) view.pending = null;
  view.selected = id;
  workSelection = item;
  workList.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const button = workList.querySelector('[data-work-id="' + id + '"]');
  if (view.route === 'board' && button) view.origin = id;
  button?.setAttribute('aria-current','true');
  if (!refresh && button) {
    for (let branch = button.closest('ul'); branch; branch = branch.parentElement.closest('ul')) {
      if (branch.hidden) branch.parentElement.querySelector('.branch-toggle').click();
    }
    button.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  byId('work-empty').hidden = true;
  byId('work-view').hidden = false;
  if (!refresh || !same || !workSplit.classList.contains('selected') && view.route==='board') showWorkDetail(true);
  byId('work-heading').textContent = byId('work-heading').title = id + ' · ' + item.title;
  byId('work-meta').replaceChildren(element('span',item.state.replaceAll('_',' ')),
    item.type + ' · Revision ' + item.revision + ' · ' + completionSummary(item));
  byId('work-meta').firstChild.className = 'badge ' + (item.state==='done'?'approved':item.state);
  const assignee = view.names.get(item.assigneeId) ?? 'Previous assignee (inactive)';
  byId('work-description').replaceChildren(element('h3',item.title),element('strong','Assigned to ' + assignee),
    element('p',item.description),element('p','Parent: ' + (item.parentId ?? 'None')),element('p','Blocker: ' + (item.blocker ?? 'None')));
  byId('add-child').hidden = !childTypes[item.type];
  renderCompletion(item);
  if (mode==='owner') void bin.check(item,item.type,byId('work-actions'));
  byId('work-actions').hidden = [...byId('work-actions').children].every(b=>b.hidden);
  byId('tab-work-coverage').hidden = !['task','feature'].includes(item.type);
  byId('project-trace').hidden = true;
  byId('work-case-list').replaceChildren();
  byId('work-link-form').reset();
  const related = (other,label) => actionButton(label,()=>openWork(projectId,other));
  byId('work-links').replaceChildren(...item.links.map(({sourceId,kind,targetId}) => {
    const row = element('li',sourceId + ' ' + kind.replaceAll('_',' ') + ' ' + targetId + ' ');
    row.append(related(sourceId===id?targetId:sourceId,'Open'),actionButton('Remove link',async () => {
      if (!await confirmAction('Remove relationship?',sourceId + ' → ' + targetId,'Remove link')) return;
      if (!current() || item !== workSelection) return;
      await api(path + '/' + sourceId + '/links','DELETE',{kind,targetId});
      await refreshItem(item);
    }));
    return row;
  }));
  if (!item.links.length) byId('work-links').append(element('li','No relationships yet.'));
  const family = byId('work-family');
  family.replaceChildren();
  if (item.parentId) family.append(related(item.parentId,'Parent · ' + item.parentId));
  chooseWorkTab(same ? view.tab : 'work-description');
  if (!refresh && (view.route==='board' || workSplit.querySelector('.back').offsetWidth)) {
    byId('work-heading').focus({preventScroll:true});
  }
  async function loadChildren() {
    if (!childTypes[item.type]) return;
    let cursor = 0;
    do {
      const page = await api(path + '?parentId=' + id + '&limit=100&after=' + cursor);
      if (!current()) return;
      for (const child of page.items) family.append(related(child.id,'Child · ' + child.id + ' · ' + child.title));
      cursor = page.nextAfter;
    } while (cursor);
  }
  const tab = view.tab;
  await Promise.all([loadChildren(),openTrace(id)]);
  if (current() && view.tab===tab) workDetails.scrollTop = top;
}

async function loadWork(append=false,reveal=null) {
  const view = workView;
  if (!currentWork(view)) return;
  clearTimeout(workTimer);
  if (!view.projectId) { workList.textContent = 'Select a project to view work.'; return; }
  const request = ++workRequest;
  const detail = workDetailRequest;
  const current = () => request===workRequest && currentWork(view);
  const path = projectPath();
  const query = new URLSearchParams();
  const hierarchy = view.route!=='work';
  if (!hierarchy) {
    for (const [key,value] of Object.entries({q:view.q,type:view.type,state:view.state,assigneeId:view.person})) {
      if (value) query.set(key,value);
    }
  } else query.set('limit','100');
  const wanted = reveal ?? view.pending ?? view.selected;
  const items = append ? [...view.items] : [];
  let cursor = append ? view.cursor : 0;
  byId('work-loading').textContent = 'Loading work…';
  try {
    const people = await api(path + '/work-assignees');
    if (!current()) return;
    do {
      query.set('after',cursor);
      const page = await api(path + '/work-items?' + query);
      if (!current()) return;
      items.push(...page.items);
      cursor = page.nextAfter;
    } while (cursor && (hierarchy || !append && (items.length < view.items.length || wanted && !items.some(i=>i.id===wanted))));
    if (workList.childElementCount) rememberWork();
    view.names = new Map(people.map(p=>[p.id,p.name]));
    byId('work-person').replaceChildren(option('All assignees',''), ...people.map(p=>option(p.name,p.id)));
    if (view.person && !view.names.has(view.person)) byId('work-person').add(option('Previous assignee',view.person));
    byId('work-person').value = view.person;
    byId('new-work').disabled = false;
    view.items = items;
    view.cursor = cursor;
    if (wanted && !append && detail===workDetailRequest && (reveal || view.pending)) {
      const row = items.find(i=>i.id===wanted);
      if (!row && !hierarchy && query.size>1) {
        view.restore = {q:view.q,type:view.type,state:view.state,person:view.person};
        Object.assign(view,{q:'',type:'',state:'',person:''});
        syncWorkFilters();
        return loadWork(false,wanted);
      }
      if (view.route==='backlog' && row && view.q && ![row.title,row.id].some(s=>s.toLowerCase().includes(view.q.toLowerCase()))) {
        view.restore = {q:view.q};
        view.q = '';
        syncWorkFilters();
      }
      if (view.route==='board' && ['task','feature'].includes(row?.type)) {
        view.type = row.type;
        syncWorkFilters();
      }
    }
    drawWork();
    byId('work-loading').textContent = '';
    if (!append && wanted && detail===workDetailRequest) {
      const focus = !!(reveal || view.pending);
      await openWork(view.projectId,wanted,!focus);
      if (current()) view.pending = null;
    }
  } catch (error) {
    if (!current()) return;
    if ([403,404].includes(error.status)) {
      clearWork();
      workList.replaceChildren();
      byId('new-work').disabled = true;
      workViews.delete(view.projectId + '/' + view.route);
    }
    byId('work-loading').textContent = 'Refresh work to retry.';
    throw error;
  }
}

function filterWork(restore=false) {
  clearTimeout(workTimer);
  workRequest++;
  clearWork();
  const view = workView;
  const previous = view.q;
  if (restore) Object.assign(view,view.restore);
  else if (view.route==='board') view.type = byId('board-type').value;
  else {
    view.q = byId('work-search').value.trim();
    if (view.route==='work') {
      view.type = byId('work-type').value;
      view.state = byId('work-state').value;
      view.person = byId('work-person').value;
    }
  }
  view.restore = view.pending = null;
  if (view.route==='backlog') {
    if (!previous && view.q) view.beforeSearch = view.folded;
    view.folded = view.q ? new Set() : view.beforeSearch ?? view.folded;
  }
  view.top = view.left = 0;
  view.columns = {};
  view.items = [];
  workList.replaceChildren();
  byId('more-work').hidden = byId('restore-work').hidden = true;
  if (restore) syncWorkFilters();
  workTimer = setTimeout(()=>loadWork().catch(error=>announce(error.message,true)),150);
}
for (const id of Object.values(workFields)) byId(id).addEventListener('input',()=>filterWork());
on('restore-work','click',()=>filterWork(true));
on('board-type','change',()=>filterWork());
on('refresh-work','click',()=>loadWork());
on('more-work','click',()=>loadWork(true));
for (const id of ['expand-tree','collapse-tree']) on(id,'click',()=>{
  rememberWork();
  workView.folded = new Set(id==='collapse-tree' ? workView.items.map(item=>item.id) : []);
  drawWork();
});
function closeDrawer() {
  const target = workList.querySelector('[data-work-id="' + workView.origin + '"]');
  clearWork();
  (target ?? byId('board-type')).focus({preventScroll:true});
}
on('close-work','click',closeDrawer);
window.addEventListener('keydown',event=>{
  if (event.key==='Escape' && workView?.route==='board' && workSelection && !document.querySelector('dialog[open]')) closeDrawer();
});

function startWorkEdit(item=null,parent=null) {
  const view = workView;
  if (!currentWork(view)) return;
  const fields = workForm.elements;
  workEdit = {view,item,parent,dirty:false,saving:false};
  workForm.reset();
  fields.assigneeId.replaceChildren(...[...view.names].map(([id,name])=>option(name,id)));
  if (item && !view.names.has(item.assigneeId)) fields.assigneeId.add(option('Inactive assignee',item.assigneeId));
  for (const entry of fields.type.options) entry.disabled = !!parent && !childTypes[parent.type].includes(entry.value);
  fields.type.disabled = !!item;
  fields.parentId.readOnly = !!parent;
  fields.state.disabled = item?.state==='done';
  if (item) {
    for (const key of ['type','title','description','parentId','assigneeId','state','blocker']) fields[key].value = item[key] ?? '';
  } else {
    fields.type.value = parent ? childTypes[parent.type][0] : view.type || 'package';
    fields.parentId.value = parent?.id ?? '';
  }
  byId('work-title').textContent = item ? 'Edit ' + item.id + ' · Revision ' + item.revision : parent ? 'Add child to ' + parent.id : 'Create work item';
  byId('work-context').textContent = project.selectedOptions[0].text;
  byId('work-error').textContent = '';
  byId('latest-work').hidden = true;
  byId('save-work').disabled = false;
  workDialog.showModal();
  workForm.querySelector('.form-scroll').scrollTop = 0;
  fields.title.focus();
}
async function cancelWorkEdit() {
  if (workEdit?.saving) return false;
  if (workEdit?.dirty && !await confirmAction('Discard changes?','Unsaved work item changes will be lost.','Discard','Keep editing')) return false;
  workDialog.close();
  workEdit = null;
  return true;
}
workForm.oninput = () => { if (workEdit) workEdit.dirty = true; };
workDialog.oncancel = e => { e.preventDefault(); void cancelWorkEdit(); };
on('close-work-editor','click',cancelWorkEdit);
on('cancel-work','click',cancelWorkEdit);
on('new-work','click',()=>startWorkEdit());
on('edit-work','click',()=>workSelection && startWorkEdit(workSelection));
on('add-child','click',()=>workSelection && startWorkEdit(null,workSelection));

workForm.onsubmit = async event => {
  event.preventDefault();
  const context = workEdit;
  if (!context || context.saving || byId('save-work').disabled) return;
  const {view,item,parent} = context;
  const data = values(workForm);
  const type = item?.type ?? data.type;
  const errorBox = byId('work-error');
  for (const field of ['parentId','blocker']) data[field] = data[field].trim() || null;
  if (!data.title.trim() || !data.description.trim()) {
    errorBox.textContent = 'Enter a title and description.'; return;
  }
  const parentItem = view.items.find(row => row.id === data.parentId);
  if ((!data.parentId && ['task','part'].includes(type)) || (parentItem && !childTypes[parentItem.type]?.includes(type)) ||
      (parent && !childTypes[parent.type].includes(type))) {
    errorBox.textContent = 'Select a valid parent. Tasks belong to parts and parts belong to features.'; return;
  }
  if (item) data.revision = item.revision;
  const summary = [byId('work-context').textContent, type + ' · ' + data.title,
    'Assignee: ' + workForm.elements.assigneeId.selectedOptions[0].text, 'Parent: ' + (data.parentId || 'None'),
    'State: ' + (data.state ?? item?.state)?.replaceAll('_',' ')];
  if (item) summary.push('Editing revision ' + item.revision + '. Changing the description or parent can invalidate test results.');
  if (!await confirmAction(item ? 'Save changes to ' + item.id + '?' : 'Create work item?',summary.join('\n'),'Confirm & save')) return;
  if (!currentWork(view) || context!==workEdit) return;
  context.saving = true;
  workForm.inert = true;
  const path = projectPath() + '/work-items' + (item ? '/' + item.id : '');
  let saved;
  try {
    saved = await api(path,item?'PATCH':'POST',data);
  } catch (error) {
    errorBox.textContent = error.message;
    if (error.status===403) {
      clearWork();
      workList.replaceChildren();
      byId('save-work').disabled = byId('new-work').disabled = true;
    } else if (error.status===409 && item) {
      byId('save-work').disabled = true;
      errorBox.textContent += ' Copy your draft before closing and refreshing.';
      try {
        const latest = await api(path);
        byId('latest-work').hidden = false;
        byId('latest-work').querySelector('pre').textContent = [latest.title,latest.description,latest.state,latest.parentId,latest.blocker,latest.assigneeId].join('\n');
        byId('latest-work').scrollIntoView();
      } catch { errorBox.textContent += ' Latest version unavailable.'; }
    } else if (!error.status || error.status>=500) {
      byId('save-work').disabled = true;
      errorBox.textContent += ' Save outcome unknown. Refresh work before retrying.';
    }
    return;
  } finally {
    workForm.inert = false;
    context.saving = false;
  }
  workDialog.close();
  workEdit = null;
  if (!currentWork(view)) return;
  view.pending = saved.id;
  try {
    await loadWork(false,saved.id);
    if (currentWork(view)) announce('Work item saved.');
  } catch { announce('Work item saved. Refresh work to reload it. Do not resubmit.',true); }
};
on('work-link-form', 'submit', async form => {
  if (!workSelection) throw new Error('Open a work item first.');
  const projectId = project.value;
  const id = workSelection.id;
  const editor = workDetailRequest;
  const data = values(form);
  data.targetId = data.targetId.trim();
  if (!await confirmAction('Link work items?',id + ' · ' + data.kind + ' · ' + data.targetId,'Link items')) return;
  if (project.value !== projectId || editor !== workDetailRequest) return;
  await api(projectPath() + '/work-items/' + encodeURIComponent(id) + '/links', 'PUT', data);
  if (project.value === projectId && editor === workDetailRequest) {
    form.reset();
    await refreshItem(workSelection);
    announce('Relationship saved.');
  }
});

const recordForm = byId('record-form');
const editor = byId('record-editor');
const recordList = byId('record-list');
const listScroll = byId('records-scroll');
const detailScroll = byId('detail-scroll');
const recordFilters = ['record-search','record-kind','record-status'].map(byId);
const kindNames = new Map([...recordForm.elements.kind.options].map(o => [o.value,o.text]));
for (const [value,name] of kindNames) byId('record-kind').add(option(name,value));
const showRecord = splitPane(byId('record-split'),'layout.requirements.width');
let recordSelection, recordProject, recordCursor, historyCursor, traceSelection, traceCursor;
let recordListRequest = 0, recordDetailRequest = 0, traceRequest = 0;
let recordTab, searchTimer, previousFilters, editing, dirty, saving, pendingReveal;
const bin = binWorkspace({api,project,kindNames,element,announce,owner:()=>mode==='owner',
  selected:()=>location.hash==='#tests'?tests.selected():location.hash==='#requirements'?recordSelection:workSelection,
  dirty:()=>location.hash==='#tests' && tests.needsGuard(),
  async removed(record) {
    if (location.hash==='#tests') return tests.removed();
    if (['#work','#board','#backlog'].includes(location.hash)) {
      clearWork();
      workView.pending=null;
      return loadWork();
    }
    if (!currentRecords(record.projectId)) return;
    if (recordSelection?.id===record.id) {
      clearDetails();
      history.replaceState(null,'',location.href);
      pendingReveal=null;
    }
    recordList.querySelector('[data-id="'+record.id+'"]')?.remove();
    await loadRecords();
  }
});
const chooseTab = tabStrip(byId('record-view'), name => {
  if (recordTab !== name) detailScroll.scrollTop = 0;
  recordTab = name;
});
const tracePanel = byId('project-trace');
const traceHome = tracePanel.parentNode;
function setRecordRoute(active) {
  byId('record-split').removeAttribute('aria-busy');
  clearTimeout(searchTimer);
  recordListRequest++;
  recordDetailRequest++;
  traceRequest++;
  if (active) byId('record-trace').append(tracePanel);
  else traceHome.insertBefore(tracePanel,document.querySelector('[data-page="projects"]'));
}

function clearDetails() {
  byId('record-split').removeAttribute('aria-busy');
  recordDetailRequest++;
  traceRequest++;
  recordSelection = undefined;
  tracePanel.hidden = true;
  byId('record-view').hidden = true;
  byId('record-empty').hidden = false;
  showRecord(false);
  recordList.querySelector('[aria-current]')?.removeAttribute('aria-current');
}

function badge(record) {
  const label = element('span',record.status);
  label.className = 'badge ' + record.status;
  return label;
}

function rowFor(record) {
  const button = element('button','');
  button.dataset.id = record.id;
  const meta = element('span',kindNames.get(record.kind) + ' · r' + record.revision);
  meta.className = 'row-meta';
  meta.append(badge(record));
  button.append(element('strong',record.title),meta);
  if (recordSelection?.id === record.id) button.setAttribute('aria-current','true');
  button.onclick = () => openRecord(record.id).catch(error => announce(error.message,true));
  return button;
}

function currentRecords(id) {
  return id === project.value && location.hash === '#requirements' && !!token;
}

function updateFilters(values) {
  recordFilters.forEach((field,index) => field.value = values?.[index] ?? '');
}

async function loadRecords(append = false, reveal = null) {
  clearTimeout(searchTimer);
  const selectedProject = project.value;
  const request = ++recordListRequest;
  const state = byId('list-state');
  byId('records-project').textContent = selectedProject ? project.selectedOptions[0].text : '';
  if (selectedProject !== recordProject) {
    announce('');
    pendingReveal = null;
    recordProject = selectedProject;
    byId('clear-record-filters').hidden = true;
    clearDetails();
    recordList.replaceChildren();
    updateFilters();
    previousFilters = null;
    byId('restore-filters').hidden = true;
    byId('record-count').textContent = '';
  }
  byId('new-record').disabled = !selectedProject;
  byId('more-records').hidden = true;
  if (!selectedProject) { state.textContent = 'Select a project.'; return; }
  const query = new URLSearchParams();
  recordFilters.forEach((field,i) => {
    if (field.value.trim()) query.set(['q','kind','status'][i],field.value.trim());
  });
  const filtered = query.size > 0;
  byId('clear-record-filters').hidden = !filtered;
  const top = listScroll.scrollTop;
  const detailRequest = recordDetailRequest;
  if (!append && pendingReveal) reveal ??= pendingReveal;
  const wanted = reveal ?? recordSelection?.id;
  const count = recordList.childElementCount;
  let cursor = append ? recordCursor : null;
  state.textContent = 'Loading records…';
  const rows = [];
  let page;
  try {
    do {
      if (cursor) query.set('after',cursor);
      page = await api(projectPath() + '/records?' + query);
      if (request !== recordListRequest || !currentRecords(selectedProject)) return;
      rows.push(...page.items);
      cursor = page.nextAfter;
    } while (!append && cursor && (rows.length < count || (wanted && !rows.some(r => r.id === wanted))));
    if (!append && detailRequest === recordDetailRequest && wanted && !rows.some(r => r.id === wanted)) {
      if (reveal && filtered) {
        previousFilters = recordFilters.map(field => field.value);
        updateFilters();
        byId('restore-filters').hidden = false;
        return loadRecords(false,reveal);
      }
      clearDetails();
    }
    if (!append) recordList.replaceChildren();
    recordList.append(...rows.map(rowFor));
    byId('record-count').textContent = filtered ? '(' + page.total + ' of ' + page.projectTotal + ')' : '(' + page.total + ')';
    state.textContent = page.total ? '' : filtered ? 'No matching records.' : 'No records yet.';
    recordCursor = cursor;
    byId('more-records').hidden = cursor === null;
    if (!append) listScroll.scrollTop = top;
    if (!append && wanted && detailRequest === recordDetailRequest && rows.some(row => row.id === wanted)) {
      await openRecord(wanted,!!reveal);
      if (pendingReveal === wanted) pendingReveal = null;
    }
  } catch (error) {
    if (request !== recordListRequest || !currentRecords(selectedProject)) return;
    if ([403,404].includes(error.status)) {
      recordList.replaceChildren();
      clearDetails();
      byId('record-count').textContent = '';
    }
    state.textContent = 'Refresh records to retry.';
    throw error;
  }
}

async function openRecord(id, reveal = true) {
  const selectedProject = project.value;
  const request = ++recordDetailRequest;
  const same = recordSelection?.id === id;
  const top = same ? detailScroll.scrollTop : 0;
  const historyLength = same ? byId('record-history').childElementCount : 0;
  const expandedVersions = same ? [...byId('record-history').children].map(item => item.open) : [];
  if (reveal && pendingReveal !== id) pendingReveal = null;
  const tab = same ? recordTab : 'record-description';
  const current = () => request === recordDetailRequest && currentRecords(selectedProject);
  byId('record-split').setAttribute('aria-busy','true');
  let record;
  try {
    record = await api(projectPath() + '/records/' + encodeURIComponent(id));
  } catch (error) {
    if (!current()) return;
    if ([403,404].includes(error.status)) clearDetails();
    throw error;
  } finally {
    if (current()) byId('record-split').removeAttribute('aria-busy');
  }
  if (!current()) return;
  const selected = [...recordList.children].find(row => row.dataset.id === id);
  if (!selected && reveal) return loadRecords(false,id);
  recordSelection = record;
  recordList.querySelector('[aria-current]')?.removeAttribute('aria-current');
  selected?.setAttribute('aria-current','true');
  if (reveal) selected?.scrollIntoView({block:'nearest'});
  if (reveal && !same) {
    history.replaceState({recordId:id,projectId:selectedProject},'',location.href);
  }
  byId('record-empty').hidden = true;
  byId('record-view').hidden = false;
  if (reveal || !same) showRecord(true);
  byId('selected-title').textContent = record.title;
  byId('selected-title').title = record.title;
  byId('record-meta').replaceChildren(badge(record), '  ' + kindNames.get(record.kind) + ' · Revision ' + record.revision +
    (record.approvedRevision ? ' · Approved baseline ' + record.approvedRevision : ''));
  byId('record-description').replaceChildren(element('h3',record.title),element('small',id),element('p',record.body));
  const criteria = element('ol','');
  for (const criterion of record.criteria) {
    const li = element('li',criterion.text);
    li.append(element('small',criterion.id));
    criteria.append(li);
  }
  byId('record-criteria').replaceChildren(record.criteria.length ? criteria : 'No acceptance criteria.');
  byId('tab-record-criteria').hidden = byId('tab-linked-tests').hidden = record.kind !== 'requirement';
  byId('record-decisions').hidden = mode !== 'owner';
  byId('reject-record').hidden = byId('approve-record').hidden = record.status !== 'draft';
  if (mode==='owner') void bin.check(record);
  byId('record-history').replaceChildren();
  byId('record-case-list').replaceChildren();
  byId('more-history').hidden = true;
  tracePanel.hidden = true;
  chooseTab(tab);
  if (reveal && byId('record-split').querySelector('.back').offsetWidth) byId('selected-title').focus();
  await Promise.all([loadRecordHistory(),openTrace(id)]);
  while (current() && historyCursor && byId('record-history').childElementCount < historyLength) {
    await loadRecordHistory(true);
  }
  if (current() && tab === recordTab) {
    expandedVersions.forEach((open,i) => {
      if (open && byId('record-history').children[i]) byId('record-history').children[i].open = true;
    });
    detailScroll.scrollTop = top;
  }
}

function addCriterion(criterion = {}) {
  const row = element('label', 'Criterion');
  const input = document.createElement('input');
  input.required = true;
  input.maxLength = 2000;
  input.value = criterion.text ?? '';
  if (criterion.id) input.dataset.id = criterion.id;
  const remove = element('button','Remove criterion');
  remove.type = 'button';
  remove.className = 'secondary';
  remove.addEventListener('click', () => { row.remove(); dirty = true; });
  row.append(input,remove);
  byId('criteria-list').append(row);
}

async function loadRecordHistory(append = false) {
  const record = recordSelection;
  if (!record) return;
  const path = projectPath() + '/records/' + encodeURIComponent(record.id) + '/history';
  const page = await api(path + (append ? '?after=' + historyCursor : ''));
  if (recordSelection !== record || project.value !== record.projectId || location.hash !== '#requirements') return;
  const list = byId('record-history');
  if (!append) list.replaceChildren();
  for (const version of page.items) {
    const entry = document.createElement('details');
    entry.append(element('summary', 'Revision ' + version.revision + ' · ' + version.title + (version.decision ? ' · ' + version.decision : '')));
    entry.append(element('pre',version.body));
    for (const criterion of version.criteria) entry.append(element('p',criterion.id + ' · ' + criterion.text));
    list.append(entry);
  }
  historyCursor = page.nextAfter;
  byId('more-history').hidden = historyCursor === null;
}

async function openTrace(id, append = false) {
  const selectedProject = project.value;
  const route = location.hash;
  const request = ++traceRequest;
  const page = await api(projectPath() + '/trace/' + encodeURIComponent(id) + (append ? '?after=' + traceCursor : ''));
  if (request !== traceRequest || selectedProject !== project.value || route !== location.hash) return;
  traceSelection = id;
  traceCursor = page.nextAfter;
  const panel = byId('project-trace');
  const list = byId('trace-list');
  if (!append) list.replaceChildren();
  const caseList = byId(route === '#requirements' ? 'record-case-list' : 'work-case-list');
  if (!append) caseList.replaceChildren();
  if (!append) for (const test of page.tests) {
    const pins = test.criteria.map(link => link.criterionId + ' r' + link.recordRevision);
    const row = element('li',[test.workId,test.title,...pins,test.latest?.verdict ?? 'No current finalized result'].join(' · ') + ' ');
    testButtons(row,selectedProject,test.workId,test.caseId,test.latest,route==='#requirements'?{recordId:id}:{workId:id});
    caseList.append(row);
  }
  if (!append && !page.tests.length) caseList.append(element('li','No linked tests yet.'));
  if (!append && !page.items.length) list.append(element('li','No trace links yet.'));
  for (const link of page.items) {
    const item = document.createElement('li');
    item.textContent = link.sourceId + ' r' + link.sourceRevision + ' ' + link.kind + ' ' + link.targetId + ' r' + link.targetRevision + ' ';
    const other = link.sourceId === id ? link.targetId : link.sourceId;
    const button = element('button','Open ' + other);
    button.addEventListener('click', async () => {
      try {
        const targetRoute = other.startsWith('REC-') ? 'requirements' : 'work';
        history.pushState(null,'','#' + targetRoute);
        await navigate(targetRoute);
        if (project.value !== selectedProject) return;
        if (targetRoute === 'requirements') await openRecord(other);
        else await openWork(selectedProject,other);
      } catch (error) { announce(error.message,true); }
    });
    item.append(button);
    list.append(item);
  }
  if (!append) {
    const kind = route === '#requirements' ? recordSelection?.kind : null;
    const relation = {specification:'details',plan:'plans',change:'affects'}[kind];
    byId('trace-form').reset();
    byId('trace-form').hidden = kind === 'requirement';
    if (relation) byId('trace-form').elements.kind.value = relation;
  }
  byId('trace-title').textContent = id;
  byId('more-trace').hidden = traceCursor === null;
  panel.hidden = false;
}

on('refresh-records','click',() => loadRecords());
on('clear-record-filters','click',() => { updateFilters(); filterRecords(); });
// Another participant may have saved changes while this window was inactive.
let returnRefresh;
function refreshVisibleRecords() {
  clearTimeout(returnRefresh);
  if (document.hidden || !currentRecords(recordProject)) return;
  const version = recordListRequest;
  returnRefresh = setTimeout(() => {
    if (version !== recordListRequest || document.hidden || !currentRecords(recordProject) ||
        document.querySelector('dialog[open]')) return;
    loadRecords().catch(error => announce(error.message,true));
  },150);
}
document.addEventListener('visibilitychange',refreshVisibleRecords);
window.addEventListener('focus',refreshVisibleRecords);
on('more-records','click',() => loadRecords(true));
function filterRecords() {
  byId('record-count').textContent = '';
  pendingReveal = null;
  history.replaceState(null,'',location.href);
  recordListRequest++;
  clearTimeout(searchTimer);
  clearDetails();
  listScroll.scrollTop = 0;
  recordList.replaceChildren();
  byId('more-records').hidden = true;
  byId('restore-filters').hidden = true;
  searchTimer = setTimeout(() => loadRecords().catch(error => announce(error.message,true)),180);
}
for (const field of recordFilters) field.addEventListener('input',filterRecords);
on('restore-filters','click',() => { updateFilters(previousFilters); filterRecords(); });

function addEditorRow() {
  addCriterion();
  dirty = true;
  byId('criteria-list').lastChild.querySelector('input').focus();
}
function syncCriteria() {
  const inactive = recordForm.elements.kind.value !== 'requirement';
  byId('criteria-fields').hidden = byId('criteria-fields').disabled = inactive;
}
function startEditor(record) {
  editing = { record, projectId:project.value, name:project.selectedOptions[0].text };
  dirty = false;
  recordForm.reset();
  byId('record-error').textContent = '';
  byId('latest-version').hidden = true;
  byId('save-record').disabled = false;
  recordForm.elements.kind.disabled = !!record;
  if (record) {
    for (const key of ['kind','title','body']) recordForm.elements[key].value = record[key];
  }
  byId('criteria-list').replaceChildren();
  for (const criterion of record?.criteria ?? []) addCriterion(criterion);
  syncCriteria();
  byId('record-title').textContent = record ? 'Edit record · Revision ' + record.revision : 'Create record';
  byId('editing-project').textContent = editing.name;
  editor.showModal();
  editor.querySelector('.form-scroll').scrollTop = 0;
  recordForm.elements.title.focus();
}

async function cancelEditor() {
  if (saving) return false;
  if (dirty && !await confirmAction('Discard changes?', 'Your unsaved record changes will be lost.', 'Discard','Keep editing')) return false;
  editor.close();
  editing = null;
  dirty = false;
  return true;
}
editor.oncancel = e => { e.preventDefault(); void cancelEditor(); };
on('close-record','click',cancelEditor);
on('cancel-record','click',cancelEditor);
on('new-record','click',() => startEditor());
on('edit-record','click',() => startEditor(recordSelection));
on('add-criterion','click',addEditorRow);
on('more-history','click',() => loadRecordHistory(true));
on('more-trace','click',() => openTrace(traceSelection,true));
recordForm.elements.kind.addEventListener('change',syncCriteria);
recordForm.oninput = () => { dirty = true; };

async function revealSaved(record, message) {
  if (!currentRecords(record.projectId)) return;
  pendingReveal = record.id;
  try {
    await loadRecords(false,record.id);
    if (currentRecords(record.projectId)) announce(message);
  } catch {
    announce(message + ' Refresh records to reload the list. Do not submit again.',true);
  }
}

recordForm.onsubmit = async event => {
  event.preventDefault();
  if (saving || !editing || byId('save-record').disabled) return;
  const context = editing;
  const record = context.record;
  const data = values(recordForm);
  data.criteria = byId('criteria-fields').hidden ? [] : [...byId('criteria-list').querySelectorAll('input')].map(input =>
    ({ ...(input.dataset.id ? { id: input.dataset.id } : {}), text: input.value }));
  const errorBox = byId('record-error');
  if (!data.title.trim() || !data.body.trim() || data.criteria.some(c => !c.text.trim()) || data.criteria.length > 50) {
    errorBox.textContent = 'Fill in each field with text. Use at most 50 criteria.';
    return;
  }
  if (record) data.revision = record.revision;
  const summary = [context.name,kindNames.get(record?.kind ?? data.kind),data.title,
    'Acceptance criteria: ' + data.criteria.length, 'Save draft revision ' + ((record?.revision ?? 0)+1) + '?'];
  if (!await confirmAction(record ? 'Confirm revision' : 'Confirm record creation',summary.join('\n'),'Confirm & save')) return;
  if (context !== editing || !currentRecords(context.projectId)) return;
  saving = true;
  errorBox.textContent = '';
  recordForm.inert = true;
  byId('close-record').disabled = true;
  const path = projectPath() + '/records' + (record ? '/' + record.id : '');
  let result;
  try {
    result = await api(path,record ? 'PATCH' : 'POST',data);
  } catch (error) {
    errorBox.textContent = error.message;
    if ([403,404].includes(error.status)) {
      recordList.replaceChildren();
      clearDetails();
      byId('save-record').disabled = true;
    } else if (error.status === 409 && record) {
      byId('save-record').disabled = true;
      errorBox.textContent += ' Copy your changes before closing and refreshing.';
      try {
        const latest = await api(path);
        byId('latest-version').hidden = false;
        byId('latest-version').querySelector('pre').textContent =
          ['Revision ' + latest.revision,latest.title,latest.body,...latest.criteria.map(c=>c.text)].join('\n');
        byId('latest-version').scrollIntoView();
      } catch { errorBox.textContent += ' Latest revision unavailable.'; }
    } else if (!error.status || error.status >= 500) {
      byId('save-record').disabled = true;
      errorBox.textContent += ' Save outcome unknown. Copy your draft and refresh records before retrying.';
    }
    return;
  } finally {
    recordForm.inert = false;
    byId('close-record').disabled = false;
    saving = false;
  }
  editor.close();
  editing = null;
  dirty = false;
  await revealSaved(result,'Record saved.');
};

async function recordDecision(decision) {
  const record = recordSelection;
  const summary = [project.selectedOptions[0].text, record.title, 'Revision ' + record.revision].join('\n');
  if (!await confirmAction('Confirm decision',summary,decision === 'approved' ? 'Approve revision' : 'Reject revision')) return;
  if (!currentRecords(record.projectId)) return;
  if (recordSelection?.id !== record.id || recordSelection.revision !== record.revision || recordSelection.status !== 'draft') {
    announce('Decision not submitted. Reopen the current draft and try again.',true);
    return;
  }
  let result;
  try {
    result = await api(projectPath() + '/records/' + record.id + '/decision','PUT',{ revision: record.revision,decision });
  } catch (error) {
    if (!currentRecords(record.projectId)) return;
    if (recordSelection?.id === record.id) await loadRecords();
    throw error;
  }
  if (!currentRecords(record.projectId)) return;
  const message = 'Revision ' + decision + '. ' + record.title + ' (r' + record.revision + ')';
  if (result.id !== record.id || result.revision !== record.revision || result.status !== decision ||
      (decision === 'approved' && result.approvedRevision !== record.revision)) {
    announce('Unexpected decision response. Refresh records and check History before retrying.',true);
    return;
  }
  try {
    await loadRecords();
    if (currentRecords(record.projectId)) announce(message);
  } catch {
    announce(message + ' Refresh records to reload the list. Do not submit again.',true);
  }
}
on('approve-record','click',() => recordDecision('approved'));
on('reject-record','click',() => recordDecision('rejected'));
on('trace-form','submit',async form => {
  const selectedProject = project.value;
  const id = traceSelection;
  const request = traceRequest;
  const link = values(form);
  if (!await confirmAction('Add trace link?', [id,link.kind,link.targetId].join('\n'),'Add link')) return;
  if (request !== traceRequest || selectedProject!==project.value) return;
  await api(projectPath() + '/trace/' + encodeURIComponent(id),'PUT',link);
  if (project.value !== selectedProject || request !== traceRequest) return;
  form.reset();
  await openTrace(id);
  announce('Trace link saved.');
});

const tests = testWorkspace({api,project,projectPath,announce,on,bin,
  identity:()=>({id:token && actorId,owner:mode==='owner'})});

async function showLinkedTests(filter,caseId,result) {
  tests.link(filter,caseId,result);
  history.pushState(null,'','#tests');
  await navigate('tests');
}

on('work-tests','click',() => showLinkedTests({ workId: workSelection.id }));
on('record-tests','click',() => showLinkedTests({ recordId: recordSelection.id }));

const savedCredential = savedLogin();
if (savedCredential) {
  byId('login-panel').hidden = true;
  try { await connect(savedCredential); }
  catch (error) {
    byId('login-panel').hidden = !byId('workspace').hidden;
    announce(error.status === 401 ? 'Your saved login is no longer valid. Sign in again.' : error.message,true);
  }
}
