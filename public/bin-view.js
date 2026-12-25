import {splitPane,confirmAction} from './workspace.js';

const $ = id => document.getElementById(id);
const date = value => new Date(value).toLocaleString();

export function binWorkspace({api,project,kindNames,element,announce,owner,selected,removed,dirty}) {
  kindNames=new Map([...kindNames,...Object.entries({package:'Work Package',feature:'Feature',part:'Part',
    task:'Task',issue:'Issue',bug:'Bug',testCase:'Test Case',testRun:'Test Run'})]);
  let bound;
  const del = $('delete-record'), dialog = $('delete-dialog'), reason = $('delete-reason');
  const dependencies = $('record-dependencies'), view = $('view-dependencies');
  const show = splitPane($('bin-split'),'layout.bin.width');
  const list = $('bin-list'), state = $('bin-state'), body = $('bin-body');
  const scope = $('bin-project'), type = $('bin-type'), search = $('bin-search');
  for (const [value,name] of kindNames) type.add(new Option(name,value));
  let generation=0, detailVersion=0, checkVersion=0, cursor, current, target, retry, busy=false;
  const active = () => owner() && location.hash==='#bin';
  function invalidate() {
    generation++;
    detailVersion++;
    checkVersion++;
  }
  function allowed(record) {
    return owner() && bound?.route===location.hash && bound.item===record && selected()===record &&
      record?.projectId===project.value && record;
  }
  function disable(message,blockers=[]) {
    del.setAttribute('aria-disabled','true');
    $('delete-hint').textContent=message;
    view.hidden=!blockers.length;
    $('dependency-list').replaceChildren(...blockers.map(b=>element('li',b.message || b.id+' · '+b.title)));
  }
  function blocked(record,links) {
    const title='Cannot delete this '+kindNames.get(record.kind).toLowerCase();
    $('dependencies-title').textContent=title;
    disable([title,...links.slice(0,3).map(b=>b.id+' · '+b.title),'View dependencies for the full list.'].join('\n'),links);
  }
  async function check(record,kind=record.kind,footer=$('record-decisions')) {
    const resource=record.kind?'records':kind==='testCase'?'test-cases':kind==='testRun'?'test-runs':'work-items';
    bound={item:record,kind,route:location.hash,resource};
    footer.prepend(del,$('delete-hint'),view);
    const version=++checkVersion;
    disable('Checking dependencies…');
    try {
      const result=await api('/projects/'+record.projectId+'/'+resource+'/'+record.id+'/deletion-check');
      if (version!==checkVersion || !allowed(record)) return;
      if (result.revision!==record.revision) return disable('Record changed. Refresh this view.');
      if (result.blocked) return blocked({kind},result.blockers);
      $('delete-hint').textContent='';
      del.setAttribute('aria-disabled','false');
    } catch {
      if (version===checkVersion) disable('Could not check dependencies. Refresh this view to retry.');
    }
  }
  view.onclick=()=>{if(allowed(selected()) && !view.hidden) dependencies.showModal();};
  $('close-dependencies').onclick=()=>dependencies.close();
  del.onclick=()=>{
    let record=selected();
    if (!allowed(record) || busy || del.getAttribute('aria-disabled')==='true' ||
        del.closest('[aria-busy=true]')) return;
    if (dirty()) return announce('Save or discard test edits before deleting.',true);
    target={...record,kind:bound.kind,source:record,resource:bound.resource};
    record=target;
    $('delete-title').textContent='Delete '+kindNames.get(record.kind).toLowerCase();
    $('delete-summary').textContent=[project.selectedOptions[0].text,kindNames.get(record.kind)+' · '+record.title,
      record.id+' · Revision '+record.revision].join('\n');
    $('delete-error').textContent='';
    reason.value='';
    dialog.showModal();
    reason.focus();
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  $('cancel-delete').onclick=()=>{if(!busy)dialog.close();};
  $('delete-form').onsubmit=async event=>{
    event.preventDefault();
    const record=target, text=reason.value.trim(), error=$('delete-error');
    if (busy) return;
    if (!text) { error.textContent='Enter a reason for deletion.'; reason.focus(); return; }
    if (!allowed(record.source)) { error.textContent='Selection changed. Cancel and refresh.'; return; }
    busy=true;
    try {
      const ok=await confirmAction('Confirm deletion',$('delete-summary').textContent+'\n\nReason for deletion\n'+text,
        'Confirm deletion','Cancel');
      if (!ok) return;
      if (!allowed(record.source)) { error.textContent='Selection changed. Cancel and refresh.'; return; }
      const payload={objectType:record.kind,objectId:record.id,expectedRevision:record.revision,reason:text};
      if (record.kind==='testRun') payload.expectedAttemptVersion=record.executions.reduce((sum,e)=>sum+e.revision,0);
      const signature=JSON.stringify(payload);
      if (retry?.signature!==signature) retry={signature,key:crypto.randomUUID()};
      $('delete-form').inert=true;
      error.textContent='Moving to Bin…';
      try {
        await api('/projects/'+record.projectId+'/bin','POST',payload,retry.key);
      } catch (err) {
        if (err.blockers?.length) blocked(record,err.blockers);
        if (err.status===409 || err.status===404) {
          if (!err.blockers?.length) disable('Record changed. Refresh this view.');
          $('delete-form').querySelector('.bin-danger').disabled=true;
        }
        error.textContent=err.status ? err.message+' Cancel and refresh this view.' :
          'Response unavailable. Retry with the same reason or check the Bin.';
        return;
      }
      retry=null;
      dialog.close();
      try {
        await removed(record);
        announce(kindNames.get(record.kind)+' moved to Bin.');
        $(record.resource==='records'?'refresh-records':record.resource==='work-items'?'refresh-work':'refresh-tests').focus();
      } catch { announce('Moved to Bin. Refresh to update the list.',true); }
    } finally {
      $('delete-form').inert=false;
      busy=false;
    }
  };
  dialog.onclose=()=>{
    $('delete-form').querySelector('.bin-danger').disabled=false;
    reason.value='';
    target=null;
  };

  function resetDetail() {
    detailVersion++;
    current=null;
    $('bin-detail').hidden=true;
    $('bin-empty').hidden=false;
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    body.replaceChildren();
    show(false);
  }
  function appendHistory(history,version,id) {
    for (const item of history.items) {
      const node=element('details','');
      node.append(element('summary','Revision '+item.revision+' · '+item.title),
        element('small',(item.createdAt?date(item.createdAt):'Open')+' · '+item.actorId+(item.decision?' · '+item.decision:'')),
        element('p',item.body));
      if (item.criteria.length) {
        const criteria=element('ol','');
        for (const c of item.criteria) criteria.append(element('li',c.text));
        node.append(criteria);
      }
      for (const s of item.steps || []) node.append(element('p',s.stepId+'. '+s.action+' · '+s.description+' → '+s.expected));
      for (const r of item.results || []) node.append(element('p','Step '+r.stepId+' · '+r.verdict+' · '+r.actual+'\n'+r.evidence.join('\n')));
      if (item.snapshot) node.append(element('p',[item.snapshot.state,item.snapshot.event,item.snapshot.assigneeId].filter(Boolean).join(' · ')));
      if (item.caseId) node.querySelector('summary').textContent=item.title;
      body.append(node);
    }
    if (history.nextAfter===null) return;
    const more=element('button','Load more revisions');
    more.onclick=async()=>{
      more.disabled=true;
      try {
        const page=await api('/bin/'+id+'?after='+history.nextAfter);
        if (version!==detailVersion || !active()) return;
        more.remove();
        appendHistory(page.history,version,id);
      } catch(err) { more.disabled=false; if(version===detailVersion) announce(err.message,true); }
    };
    body.append(more);
  }
  async function inspect(row,id) {
    resetDetail();
    const version=detailVersion;
    state.textContent='Loading details…';
    try {
      const data=await api('/bin/'+id);
      if (version!==detailVersion || !active()) return;
      current=data;
      state.textContent='';
      row.setAttribute('aria-current','true');
      $('bin-title').textContent=data.title;
      body.append(element('strong',kindNames.get(data.objectType)+' · '+data.previousStatus+' · Revision '+data.revision),
        element('p',data.objectId),element('h4','Project'),element('p',data.projectName),
        element('h4','Deleted by'),element('p',data.deletedBy+' · '+date(data.deletedAt)),
        element('h4','Reason for deletion'),element('p',data.reason),element('h4','Revision history'));
      appendHistory(data.history,version,id);
      $('bin-empty').hidden=true;
      $('bin-detail').hidden=false;
      show(true);
      body.scrollTop=0;
      if ($('bin-split').querySelector('.back').offsetWidth) $('bin-title').focus();
    } catch(err) { if(version===detailVersion) state.textContent=err.message+' Refresh Bin.'; }
  }
  async function load(append=false) {
    if (!active()) return;
    const version=++generation;
    if (!append) {
      resetDetail();
      list.replaceChildren();
      cursor=null;
    }
    const query=new URLSearchParams();
    if (scope.value) query.set('projectId',scope.value);
    if (type.value) query.set('objectType',type.value);
    if (search.value.trim()) query.set('q',search.value.trim());
    if (append && cursor) query.set('after',cursor);
    $('bin-more').hidden=true;
    state.textContent='Loading…';
    try {
      const page=await api('/bin?'+query);
      if (version!==generation || !active()) return;
      for (const item of page.items) {
        const row=element('button','');
        row.append(element('small',kindNames.get(item.objectType)+' · '+item.projectName),
          element('strong',item.title),element('small',date(item.deletedAt)));
        row.onclick=()=>inspect(row,item.id);
        list.append(row);
      }
      cursor=page.nextAfter;
      $('bin-more').hidden=cursor===null;
      state.textContent=list.children.length ? '' : 'No deleted objects match this view.';
    } catch(err) {
      if (version===generation) state.textContent=err.message+' Refresh Bin to retry.';
    }
  }
  function enter() {
    scope.replaceChildren(new Option('All projects',''),...[...project.options].filter(o=>o.value).map(o=>new Option(o.text,o.value)));
    scope.value=project.value;
    type.value=search.value='';
    return load();
  }
  for (const field of [scope,type,search]) field.oninput=()=>load();
  $('refresh-bin').onclick=()=>load();
  $('bin-more').onclick=()=>load(true);
  $('restore-entry').onclick=async()=>{
    const item=current;
    if (busy || !item || !active()) return;
    busy=true;
    try {
      const ok=await confirmAction('Restore to original project?',
        [item.projectName,kindNames.get(item.objectType)+' · '+item.title,item.objectId,
          'Revision '+item.revision+' · '+item.previousStatus].join('\n'),'Restore','Cancel');
      if (!ok || current!==item || !active()) return;
      $('restore-entry').disabled=true;
      await api('/bin/'+item.id+'/restore','POST');
      if (active()) {
        await load();
        announce(item.title+' restored to '+item.projectName+'.');
        $('refresh-bin').focus();
      }
    } catch(err) { announce(err.message+' Refresh Bin before retrying.',true); }
    finally { busy=false; $('restore-entry').disabled=false; }
  };
  return {enter,check,invalidate,get locked(){return busy || dialog.open || dependencies.open;}};
}
