import {splitPane,tabStrip,confirmAction} from './workspace.js';

const byId = id => document.getElementById(id);
const types = {human:'Human',ai:'AI',service_account:'Service account'};
const person = row => row.displayName+' (@'+row.username+')';
const date = value => new Date(value).toLocaleString();
const node = (tag,content='') => {
  const el = document.createElement(tag);
  el.textContent = content;
  return el;
};
function field(label,value) {
  const block = node('div');
  block.className = 'directory-field';
  block.append(node('strong',label),node('p',value || '—'));
  return block;
}
function directory(route) {
  const root = byId(route+'-split');
  const get = selector => root.querySelector(selector);
  return {
    route,root,show:splitPane(root,'layout.'+route+'.width'),list:get('.admin-list'),
    listScroll:get('.directory .pane-scroll'),body:get('.detail .pane-scroll'),
    state:get('.admin-state'),count:get('.admin-count'),filters:[...root.querySelectorAll('.directory input,.directory select')],
    detail:get('.admin-detail'),empty:get('.placeholder'),heading:get('.detail .pane-head h3'),
    meta:get('.row-meta'),restore:get('.restore'),rows:[]
  };
}

export function adminWorkspace({api,project,projectOptions,navigate,announce,loadNotifications,owner}) {
  const pages = new Map(['projects','roles','identities','access'].map(key=>[key,directory(key)]));
  const editor = byId('admin-editor');
  const profileTab = tabStrip(byId('profile'),()=>{ byId('profile-info').parentNode.scrollTop=0; });
  let page, version=0, detailVersion=0, session, writing=false;
  const active = () => owner() && page && location.hash==='#'+page.route;
  const projectName = () => project.selectedOptions[0]?.text ?? 'No project selected';
  const path = id => '/projects/'+encodeURIComponent(id);
  const report = error => announce(error.message,true);
  const button = (label,action) => {
    const b = node('button',label);
    b.type = 'button';
    b.className = 'secondary';
    b.onclick = async ()=>{
      b.disabled = true;
      try { await action(); } catch (error) { report(error); }
      finally { b.disabled = false; }
    };
    return b;
  };
  function clear(view) {
    detailVersion++;
    view.selected = null;
    view.detail.hidden = true;
    view.empty.hidden = false;
    view.show(false);
    view.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    view.root.removeAttribute('aria-busy');
  }
  function invalidate() {
    version++;
    detailVersion++;
    page = null;
  }
  function filters(view,values=[]) {
    view.filters.forEach((control,index)=>{control.value=values[index] ?? '';});
  }
  function render(view,reveal) {
    const [search,kind,status] = view.filters.map(control=>control.value.trim().toLowerCase());
    const rows = view.rows.filter(row=>{
      if (view.route==='identities' && ((kind && row.user_type!==kind) || (status && !!row.revoked!==(status==='revoked')))) return false;
      if (view.route==='roles' && kind && (kind==='assigned')!==!!row.assigned.length) return false;
      return [row.title,row.subtitle,row.id,row.username].join(' ').toLowerCase().includes(search);
    });
    if (reveal && view.rows.some(r=>r.id===reveal) && !rows.some(r=>r.id===reveal)) {
      view.previous = view.filters.map(control=>control.value);
      filters(view);
      return render(view,reveal);
    }
    if (view.selected && !rows.some(r=>r.id===view.selected.id)) clear(view);
    view.restore.hidden = !view.previous;
    view.count.textContent = '('+rows.length+(rows.length===view.rows.length?'':' of '+view.rows.length)+')';
    view.state.textContent = rows.length ? '' : view.rows.length ? 'No matching results.' :
      ({projects:'No projects yet.',roles:'No roles yet.',identities:'No users yet.',access:project.value?'No active members.':'Select a project first.'})[view.route];
    const top = view.listScroll.scrollTop;
    view.list.replaceChildren(...rows.map(row=>{
      const b = node('button');
      b.dataset.id = row.id;
      if (view.selected?.id===row.id) b.setAttribute('aria-current','true');
      const badge = node('span',row.status);
      badge.className = 'badge '+row.tone;
      b.append(node('strong',row.title),node('small',row.subtitle),badge);
      b.onclick = ()=>select(view,row,true).catch(report);
      return b;
    }));
    view.listScroll.scrollTop = top;
  }
  for (const view of pages.values()) {
    for (const control of view.filters) control.oninput = ()=>{
      view.previous = null;
      view.listScroll.scrollTop = 0;
      render(view);
    };
    view.restore.onclick = ()=>{
      filters(view,view.previous);
      view.previous = null;
      render(view);
    };
    byId('refresh-'+view.route).onclick = ()=>refresh().catch(report);
  }
  function userRow(user) {
    return {...user,title:user.displayName,subtitle:'@'+user.username+' · '+types[user.user_type]+' · '+user.projectCount+' projects',
      status:user.revoked?'Revoked':'Active',tone:user.revoked?'rejected':'approved'};
  }
  async function refresh(reveal) {
    if (!active()) return;
    const view = page;
    const request = ++version;
    const scope = project.value;
    const valid = ()=>active() && page===view && version===request && scope===project.value;
    const changed = view.scope!==scope && ['roles','access'].includes(view.route);
    view.scope = scope;
    if (changed) {
      clear(view);
      view.list.replaceChildren();
      view.rows = [];
      view.previous = null;
      filters(view);
    }
    const selection = ++detailVersion;
    view.state.textContent = 'Loading…';
    view.root.setAttribute('aria-busy','true');
    if (view.route==='roles') byId('assign-role').disabled = true;
    if (view.route==='access') byId('grant-access').disabled = true;
    try {
      let rows;
      if (view.route==='projects') {
        const data = await api('/projects');
        if (!valid()) return;
        projectOptions(data,scope,true);
        rows = data.map(item=>({...item,title:item.name,subtitle:item.location,
          status:item.id===scope?'Active project':'Preview',tone:item.id===scope?'approved':''}));
      } else if (view.route==='identities') {
        rows = (await api('/users')).map(userRow);
      } else {
        const [members,catalog] = await Promise.all([
          scope ? api(path(scope)+'/members') : [],
          view.route==='roles' ? api('/roles/catalog') : api('/users?status=active')
        ]);
        if (!valid()) return;
        view.members = members;
        if (view.route==='roles') {
          view.catalog = catalog;
          byId('role-filter').disabled = !scope;
          byId('assign-role').disabled = !members.length || !catalog.length;
          const byRole = new Map();
          for (const member of members) {
            if (!member.roleId) continue;
            if (!byRole.has(member.roleId)) byRole.set(member.roleId,[]);
            byRole.get(member.roleId).push(member);
          }
          rows = catalog.map(role=>{
            const assigned = byRole.get(role.id) ?? [];
            return {...role,assigned,title:role.name,subtitle:role.tag,
              status:!scope?'Reusable':assigned.length?assigned.length+' assigned here':'Unassigned here',tone:assigned.length?'approved':''};
          });
        } else {
          const ids = new Set(members.map(m=>m.id));
          view.available = catalog.filter(user=>!ids.has(user.id));
          byId('grant-access').disabled = !scope || !view.available.length;
          byId('project-id').textContent = scope ? 'Project ID: '+scope : 'Select a project.';
          rows = members.map(member=>({...member,title:member.displayName,
            subtitle:'@'+member.username+' · '+types[member.user_type]+(member.roleTag?' · '+member.roleTag:''),
            status:member.roleName || 'Unassigned',tone:member.roleId?'approved':''}));
        }
      }
      if (!valid()) return;
      view.rows = rows;
      render(view,reveal);
      const row = rows.find(item=>item.id===(reveal ?? view.selected?.id));
      if (row && (selection===detailVersion || reveal && !view.selected)) await select(view,row,!!reveal);
    } catch (error) {
      if (!valid()) return;
      view.list.replaceChildren();
      view.rows = [];
      clear(view);
      view.state.textContent = 'Directory unavailable. Refresh to retry.';
      throw error;
    } finally { if (valid()) view.root.removeAttribute('aria-busy'); }
  }

  async function enter(route) {
    if (!owner() || !pages.has(route)) return;
    page = pages.get(route);
    announce('');
    await refresh();
  }
  async function select(view,row,reveal) {
    const request = ++detailVersion;
    const scope = project.value;
    const valid = ()=>active() && view===page && scope===project.value && request===detailVersion &&
      [...view.list.children].some(b=>b.dataset.id===row.id);
    const top = view.selected?.id===row.id ? view.body.scrollTop : 0;
    const same = view.selected?.id===row.id;
    let data = row;
    view.root.setAttribute('aria-busy','true');
    try {
      if (view.route==='projects') data = {...row,...await api(path(row.id)+'/summary')};
      if (view.route==='roles') data = {...row,...await api('/roles?tag='+encodeURIComponent(row.tag))};
      if (view.route==='identities') data = await api('/users/'+row.id);
    } catch (error) {
      if (valid()) { clear(view); throw error; }
      return;
    } finally { if (request===detailVersion) view.root.removeAttribute('aria-busy'); }
    if (!valid()) return;
    view.selected = data;
    view.detail.hidden = false;
    view.empty.hidden = true;
    if (reveal || !same) view.show(true);
    view.heading.textContent = view.heading.title = view.route==='identities'?person(data):row.title;
    view.meta.textContent = row.status;
    const body = view.body;
    if (view.route==='projects') {
      const counts = node('div');
      counts.className = 'admin-metrics';
      for (const [name,count] of [['Active members',data.memberCount],['Assigned roles',data.roleCount],['Requirements',data.requirementCount]]) {
        const tile = node('div');
        tile.append(node('strong',count),node('span',name));
        counts.append(tile);
      }
      body.replaceChildren(counts,field('Project ID',data.id),field('Location',data.location));
      byId('select-project').disabled = data.id===scope;
    } else if (view.route==='roles') {
      view.meta.textContent = data.tag+' · Reusable role';
      body.replaceChildren(field('Role ID',data.id),field('Description',data.description),
        field('Assigned in '+projectName(),data.assigned.map(person).join('\n') || (scope?'No active assignments.':'Select a project.')),
        field('Responsibilities',data.responsibilitiesMarkdown));
    } else if (view.route==='access') {
      view.meta.textContent = '@'+data.username+' · '+types[data.user_type];
      body.replaceChildren(field('Project',projectName()),field('User ID',data.id),
        field('Assigned role',data.roleName ? data.roleName+' ('+data.roleTag+')':'Unassigned'));
    } else renderProfile(data,same);
    view.body.scrollTop = top;
    view.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const b = [...view.list.children].find(button=>button.dataset.id===row.id);
    b.setAttribute('aria-current','true');
    if (reveal) {
      b.scrollIntoView({block:'nearest'});
      if (view.root.querySelector('.back').offsetWidth) view.heading.focus({preventScroll:true});
    }
  }

  async function memberShortcut(route,projectId,userId) {
    if (![...project.options].some(o=>o.value===projectId)) return announce('Refresh projects before switching.',true);
    project.value = projectId;
    history.pushState(null,'','#'+route);
    await navigate(route);
    if (!active() || project.value!==projectId || page.route!==route) return;
    if (route==='roles') {
      if (!page.members?.some(m=>m.id===userId)) return announce('Membership changed. Refresh the profile.',true);
      if (!page.catalog?.length) return announce('Create a reusable role first.',true);
      openEditor('assign',userId);
    } else await refresh(userId);
  }
  function renderProfile(user,same) {
    byId('profile-info').replaceChildren(field('User ID',user.id),field('Type',types[user.user_type]),
      field('Description',user.description),field('Created',user.createdAt?date(user.createdAt):'Unknown'));
    const memberships = byId('profile-projects');
    memberships.replaceChildren();
    for (const member of user.memberships) {
      const card = field(member.projectName,member.roleName || 'Unassigned');
      if (!user.revoked) card.append(
        button('Assign role',()=>memberShortcut('roles',member.projectId,user.id)),
        button('Project access',()=>memberShortcut('access',member.projectId,user.id)));
      memberships.append(card);
    }
    if (!user.memberships.length) memberships.textContent='No memberships.';
    else if (user.revoked) memberships.prepend(node('p','This account is revoked. Its saved memberships no longer grant access.'));
    const list = byId('credential-list');
    list.replaceChildren();
    if (!user.credentials.length) list.textContent='No credentials issued.';
    for (const credential of user.credentials) {
      const card = node('article');
      const revoked = user.revoked || credential.revokedAt;
      card.append(node('strong',credential.environmentLabel),node('p',revoked?'Revoked':'Active'),
        node('small','Issued '+date(credential.issuedAt)+(credential.revokedAt?' · Revoked '+date(credential.revokedAt):'')));
      if (!revoked) card.append(button('Revoke credential',()=>revoke(user,credential)));
      list.append(card);
    }
    byId('new-credential').hidden = byId('revoke-user').hidden = !!user.revoked;
    if (!same) profileTab('profile-info');
  }

  async function revoke(user,credential) {
    if (!user || user.revoked || writing) return;
    const title = credential?'Revoke credential':'Revoke user';
    const summary = credential ? 'Disable only '+credential.environmentLabel+' issued '+date(credential.issuedAt)+'.' :
      'Disable all credentials and access across every project. Pending access requests will be superseded.';
    if (!await confirmAction(title+'?',person(user)+'\n'+summary,title)) return;
    if (!active() || page.selected!==user) return;
    writing = true;
    try {
      await api('/users/'+user.id+(credential?'/credentials/'+credential.id:'/revoke'),credential?'DELETE':'POST');
      await afterSave(user.id,credential?'Credential revoked.':'User revoked.');
    } finally { writing=false; }
  }

  const forms = {
    'create-project':['New project','Project created.'],
    role:['New role','Role created.'],
    assign:['Assign role','Role assigned.'],
    register:['Create user','User created. Save the token securely.'],
    'edit-user':['Edit user','User details saved.'],
    'invite-form':['Invite user','Invitation created.'],
    'credential-link':['Environment credentials','Transfer link generated. Share it privately.'],
    membership:['Grant project access','Project access granted.']
  };
  function openEditor(id,userId) {
    if (!active() || session || writing) return;
    if (id==='assign' && (!page.catalog?.length || !page.members?.length)) return;
    if (id==='membership' && !userId && !page.available?.length) return;
    const form = byId(id);
    const selected = page.selected;
    const revokeMember = id==='membership' && !!userId;
    const title = revokeMember?'Revoke project access':forms[id][0];
    const scoped = id==='membership' || id==='assign';
    const subtitle = scoped?projectName()+' · '+project.value:
      ['edit-user','credential-link'].includes(id)?person(selected):
      id==='role'?'Reusable across projects':'Project Coordinator';
    session = {id,form,scope:project.value,selected,view:page,title,subtitle,revokeMember};
    const submit = form.querySelector('[type=submit]');
    submit.disabled = false;
    byId('admin-title').textContent = title;
    byId('admin-context').textContent = subtitle;
    form.reset();
    form.querySelector('[role=alert]').textContent = '';
    form.hidden = false;
    const controls = form.elements;
    if (id==='assign' || id==='membership') {
      const options = id==='assign' || revokeMember ? page.members : page.available;
      controls.user.replaceChildren(new Option('Choose a user',''),...options.map(u=>new Option(person(u),u.id)));
      controls.user.disabled = revokeMember;
      controls.user.value = userId ?? '';
      if (id==='assign') {
        controls.roleId.replaceChildren(new Option('Choose a role',''),...page.catalog.map(role=>new Option(role.name+' ('+role.tag+')',role.id)));
        controls.roleId.value = userId ? '' : selected?.id ?? '';
        controls.user.onchange = ()=>{
          const member = page.members.find(m=>m.id===controls.user.value);
          byId('role-impact').textContent = member?.roleName ?
            'This replaces '+member.roleName+' in this project only.' : 'One role is allowed per member in this project.';
        };
        controls.user.onchange();
      } else {
        submit.textContent = title;
        submit.classList.toggle('danger',revokeMember);
        byId('member-impact').textContent = revokeMember ?
          'Remove membership'+(selected.roleName?' and the '+selected.roleName+' role':'')+'. Pending requests for this project will be superseded. Other projects are unaffected.' :
          'Give project membership. A role can be assigned separately.';
      }
    }
    if (id==='edit-user') {
      controls.displayName.value = selected.displayName;
      controls.description.value = selected.description ?? '';
    }
    if (id==='invite-form') {
      byId('invitation-method').textContent='';
      submit.disabled=true;
    }
    editor.showModal();
    form.querySelector('.form-scroll').scrollTop=0;
    form.querySelector('input,textarea,select:not(:disabled)')?.focus();
  }
  byId('invite-form').elements.user_type.onchange = event=>{
    const type = event.target.value;
    byId('invite').disabled = !type;
    byId('invitation-method').textContent = !type?'':type==='human'?'GET · Open the private link in a browser.':'POST · Use the private API link for registration and token collection.';
  };
  function closeEditor() {
    for (const input of byId('private-result').querySelectorAll('input')) {
      input.value='';
      input.parentElement.hidden=true;
    }
    byId('private-result').hidden=true;
    byId('result-note').textContent=byId('copy-state').textContent='';
    byId('admin-close').hidden=false;
    session.form.reset();
    session.form.hidden=true;
    editor.close();
    session=null;
  }
  async function guard() {
    if (writing || session?.result) return false;
    if (!session) return true;
    if (session.dirty && !await confirmAction('Discard changes?','Unsaved entries will be lost.','Discard','Keep editing')) return false;
    closeEditor();
    return true;
  }
  window.addEventListener('beforeunload',event=>{
    if (owner() && (writing || session?.dirty || session?.result)) {
      event.preventDefault();
      event.returnValue=true;
    }
  });
  editor.oncancel = event=>{ event.preventDefault(); void guard(); };
  editor.oninput = editor.onchange = ()=>{ if (session && !session.result) session.dirty=true; };
  for (const cancel of editor.querySelectorAll('.admin-cancel')) cancel.onclick = guard;
  byId('dismiss-private').onclick = closeEditor;
  byId('copy-private').onclick = async()=>{
    const context = session;
    try {
      await navigator.clipboard.writeText(context.result.value);
      if (session===context) byId('copy-state').textContent='Copied.';
    } catch {
      if (session===context) {
        context.result.select();
        byId('copy-state').textContent='Press Ctrl+C to copy the selected value.';
      }
    }
  };
  function privateResult(id,value,note) {
    session.form.hidden=true;
    session.result=byId(id);
    session.result.value=value;
    session.result.parentElement.hidden=false;
    byId('result-note').textContent=note;
    byId('admin-close').hidden=true;
    byId('private-result').hidden=false;
    session.result.focus();
  }

  function operation(ctx) {
    const {id,form,scope,selected,revokeMember,title} = ctx;
    const data = Object.fromEntries(new FormData(form));
    const controls = form.elements;
    const user = controls.user;
    const op = {method:'POST',body:data,message:forms[id][1]};
    switch (id) {
      case 'create-project': return {...op,url:'/projects',note:data.name+'\n'+data.location+'\nYour active project stays unchanged.'};
      case 'role': return {...op,url:'/roles',note:data.name+' ('+data.tag+')\n'+data.description};
      case 'assign': return {...op,url:path(scope)+'/assignments/'+user.value,method:'PUT',body:{roleId:data.roleId},
        note:[user.selectedOptions[0].text,controls.roleId.selectedOptions[0].text,byId('role-impact').textContent].join('\n')};
      case 'membership': return {...op,url:path(scope)+'/members/'+user.value,method:revokeMember?'DELETE':'PUT',body:undefined,
        message:revokeMember?'Project access revoked.':forms[id][1],note:user.selectedOptions[0].text+'\n'+byId('member-impact').textContent};
      case 'register': return {...op,url:'/users',note:person(data)+' · '+types[data.user_type]+'\nThe token will be shown once.'};
      case 'edit-user': return {...op,url:'/users/'+selected.id,method:'PATCH',note:data.displayName+'\n'+data.description};
      case 'invite-form': return {...op,url:'/invitations',note:types[data.user_type]+'\n'+byId('invitation-method').textContent};
      case 'credential-link': return {...op,url:'/users/'+selected.id+'/credential-links',note:data.environmentLabel+'\nIssue a private transfer link for this user.'};
      default: throw new Error('Unknown action: '+title);
    }
  }
  async function afterSave(id,message) {
    try {
      await Promise.all([refresh(id),loadNotifications()]);
      announce(message);
    } catch { announce(message+' Refresh the directory to retry loading. Do not submit again.',true); }
  }
  async function save(event) {
    event.preventDefault();
    const context = session;
    if (writing || !context || context.result) return;
    const {title,subtitle,id,form,view,scope} = context;
    const op = operation(context);
    const errorBox = form.querySelector('[role=alert]');
    errorBox.textContent='';
    if ([...form.querySelectorAll('[required]')].some(field=>!field.value.trim())) {
      errorBox.textContent='Complete all required fields before confirming.';
      return;
    }
    if (id==='create-project' && !/^[A-Za-z]:[\\/]/.test(op.body.location.trim())) {
      errorBox.textContent='Enter an absolute Windows folder path.';
      return;
    }
    if (!await confirmAction(title+'?',subtitle+'\n'+op.note,'Confirm')) return;
    if (context!==session || !active() || page!==view || scope!==project.value) return;
    writing=true;
    form.inert=true;
    announce('');
    try {
      const saved = await api(op.url,op.method,op.body);
      let reveal = saved.id;
      if (id==='register') privateResult('issued-token',saved.token,person(saved));
      else if (id==='invite-form' || id==='credential-link') {
        privateResult(id==='invite-form'?'invite-url':'credential-url',saved.url,
          (saved.method ?? 'POST')+' · Expires '+date(saved.expiresAt));
        reveal=context.selected?.id;
      } else closeEditor();
      if (id==='membership') reveal=context.revokeMember?undefined:saved.userId;
      if (id==='assign') reveal=saved.roleId;
      await afterSave(reveal,op.message);
    } catch (error) {
      const uncertain = !error.status || error.status>=500;
      form.querySelector('[role=alert]').textContent = error.message+(uncertain?' Outcome unknown. Refresh before retrying.':'');
      if (uncertain) form.querySelector('[type=submit]').disabled=true;
    } finally {
      form.inert=false;
      writing=false;
    }
  }
  for (const form of editor.querySelectorAll('form')) form.onsubmit=save;
  for (const [buttonId,formId] of Object.entries({
    'new-project':'create-project','new-role':'role','assign-role':'assign','new-user':'register',
    'new-invite':'invite-form','edit-profile':'edit-user','new-credential':'credential-link','grant-access':'membership'
  })) byId(buttonId).onclick=()=>openEditor(formId);
  byId('revoke-user').onclick=()=>revoke(page.selected).catch(report);
  byId('member-role').onclick=()=>memberShortcut('roles',project.value,page.selected.id).catch(report);
  byId('remove-member').onclick=()=>openEditor('membership',page.selected.id);
  byId('select-project').onclick=()=>{
    project.value=page.selected.id;
    project.dispatchEvent(new Event('change'));
  };
  return {enter,guard,invalidate,get locked(){return !!session || writing;},get scope(){return page?.scope;}};
}
