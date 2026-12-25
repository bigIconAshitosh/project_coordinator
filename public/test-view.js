import {splitPane, tabStrip, confirmAction} from './workspace.js';

const byId = id => document.getElementById(id);
const text = (tag,value='') => {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
};
const fields = form => Object.fromEntries(new FormData(form));
const label = value => value.replaceAll('_',' ');
const caseForm = byId('test-case-form');
const runForm = byId('test-run-form');
const dialogs = [byId('test-editor'),byId('test-run-editor')];

function testPane(kind) {
  const root = byId(kind + '-split');
  return {
    kind, root, endpoint:'/test-' + kind + 's', show:splitPane(root,'layout.tests.' + kind),
    list:byId('test-' + kind + 's'), scroll:byId(kind + '-list-scroll'), detail:byId(kind + '-scroll'),
    more:byId('more-test-' + kind + 's'), state:byId(kind + '-state'), search:byId(kind + '-search'),
    filter:byId(kind + '-filter'), restore:byId(kind + '-restore'), create:byId('new-test-' + kind),
    filters:{}, rows:[], expanded:new Set()
  };
}

export function testWorkspace({api,project,projectPath,announce,identity,on,bin}) {
  const cases = testPane('case');
  const runs = testPane('run');
  const dirty = new Set();
  let projectId, active = cases, editor, busy = false, generation = 0, detailId = 0, timer;
  let linked, picker = [];
  const editable = row => !row.finalizedAt && (identity().owner || identity().id===row.actorId);
  const current = () => projectId===project.value && location.hash==='#tests' && !!identity().id;
  const here = version => version===generation && current();
  const report = error => announce(error.message,true);
  function invalidate() {
    clearTimeout(timer);
    generation++;
    detailId++;
    for (const pane of [cases,runs]) pane.root.removeAttribute('aria-busy');
  }
  function resetDetail(pane) {
    pane.selected = pane.revision = pane.attempt = null;
    pane.expanded.clear();
    pane.show(false);
    byId('test-' + pane.kind + '-detail').hidden = true;
    byId(pane.kind + '-empty').hidden = false;
    pane.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    byId('test-'+pane.kind+'-title').textContent = '';
    if (pane===runs) {
      byId('test-executions').replaceChildren();
      dirty.clear();
    }
  }
  function resetList(pane,filters={}) {
    resetDetail(pane);
    pane.pending = null;
    pane.filters = filters;
    pane.search.value = filters.q ?? '';
    pane.filter.value = filters.required ?? filters.status ?? '';
    pane.rows = [];
    pane.list.replaceChildren();
    pane.more.hidden = true;
    pane.state.textContent = '';
    pane.restore.hidden = !pane.previous;
    if (pane===cases) {
      const source = filters.workId ?? filters.recordId;
      byId('case-context').hidden = !source;
      byId('test-filter').textContent = source ? 'Linked to ' + source : '';
    }
  }
  function showPanel(name) {
    active = name==='case-split' ? cases : runs;
    for (const pane of [cases,runs]) pane.create.hidden = pane!==active;
  }
  const switchTab = tabStrip(byId('test-tabs'),showPanel,async name => {
    if (active.root.id===name || !await guard()) return;
    invalidate();
    selectTab(name);
    load().catch(report);
  });
  function selectTab(name) {
    switchTab(name);
    announce('');
  }
  async function guard() {
    if (busy) { announce('Wait for the current test update to finish.',true); return false; }
    if (editor && !await cancelEditor()) return false;
    if (!dirty.size) return true;
    if (!await confirmAction('Discard unsaved results?', 'Changes to ' + dirty.size + ' step(s) have not been saved.', 'Discard','Keep editing')) return false;
    for (const form of dirty) {
      form.reset();
      form.querySelector('[role=status]').textContent = '';
    }
    dirty.clear();
    return true;
  }
  function needsGuard() { return !!(busy || dirty.size || editor); }
  window.addEventListener('beforeunload',event=>{
    if (identity().id && (busy || dirty.size || editor?.dirty)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  async function enter() {
    invalidate();
    if (projectId!==project.value) {
      projectId = project.value;
      picker = [];
      for (const pane of [cases,runs]) {
        pane.previous = null;
        pane.create.disabled = !projectId;
        resetList(pane);
      }
      active = cases;
    }
    const target = linked;
    linked = null;
    if (target) {
      active = target.runId ? runs : cases;
      active.previous = null;
      resetList(active, target.runId ? {} : target.filter);
    }
    selectTab(active.root.id);
    await load({reveal:target?.runId || target?.caseId,attempt:target?.executionId});
  }

  function renderRow(pane,item) {
    const button = text('button');
    const badge = text('span',pane===cases ? item.required ? 'Required':'Optional' : item.finalizedAt ? 'Finalized':'Open');
    badge.className = 'badge' + (item.finalizedAt?' approved':'');
    const meta = text('span',pane===cases ? item.workId + ' · r' + item.revision : item.environment);
    meta.className = 'row-meta';
    meta.prepend(badge);
    button.append(text('strong',item.title),meta);
    button.dataset.id = item.id;
    if (pane.selected?.id===item.id) button.setAttribute('aria-current','true');
    button.onclick = async () => {
      if (!await guard()) return;
      invalidate();
      openDetail(item.id,{reveal:true}).catch(report);
    };
    return button;
  }
  async function load({append=false,reveal,attempt}={}) {
    const pane = active;
    if (!projectId) { pane.state.textContent = 'Select a project.'; return; }
    const version = ++generation;
    const query = new URLSearchParams(pane.filters);
    const selected = reveal ?? pane.pending ?? pane.selected?.id;
    const rows = append ? [...pane.rows] : [];
    let cursor = append ? pane.cursor : 0;
    pane.state.textContent = 'Loading…';
    try {
      do {
        query.set('after',cursor);
        const page = await api(projectPath()+pane.endpoint+'?'+query);
        if (!here(version)) return;
        rows.push(...page.items);
        cursor = page.nextAfter;
      } while (!append && cursor && (rows.length<pane.rows.length || selected && !rows.some(row=>row.id===selected)));
      if (!append && selected && !rows.some(row=>row.id===selected)) {
        if ((reveal || pane.pending) && Object.keys(pane.filters).length) {
          pane.previous = pane.filters;
          resetList(pane);
          pane.pending = selected;
          return load({reveal:selected,attempt});
        }
        resetDetail(pane);
      }
      const top = pane.scroll.scrollTop;
      pane.rows = rows;
      pane.cursor = cursor;
      pane.list.replaceChildren(...rows.map(row=>renderRow(pane,row)));
      pane.more.hidden = !cursor;
      pane.scroll.scrollTop = top;
      pane.state.textContent = rows.length ? '' : Object.keys(pane.filters).length ? 'No matches.' : 'No test ' + pane.kind + 's yet.';
      if (!append && selected && rows.some(row=>row.id===selected)) {
        await openDetail(selected,{reveal:!!(reveal || pane.pending),attempt,revision:reveal ? null : pane.revision});
        if (here(version)) pane.pending = null;
      }
    } catch (error) {
      if (!here(version)) return;
      if ([403,404].includes(error.status)) resetList(pane);
      pane.state.textContent = 'Refresh tests to retry.';
      throw error;
    }
  }

  async function allCases(version) {
    const rows = [];
    let after = 0;
    do {
      const page = await api(projectPath()+'/test-cases?limit=100&after='+after);
      if (!here(version)) return [];
      rows.push(...page.items);
      after = page.nextAfter;
    } while (after);
    return rows;
  }

  async function openDetail(id,{revision,attempt,reveal=false}={}) {
    const pane = active;
    const request = ++detailId;
    const version = generation;
    const fresh = () => here(version) && request===detailId;
    const path = projectPath()+pane.endpoint+'/'+encodeURIComponent(id);
    pane.root.setAttribute('aria-busy','true');
    try {
      const item = await api(path+(revision?'?revision='+revision:''));
      if (!fresh()) return;
      const catalog = pane===runs && editable(item) ? await allCases(version) : [];
      if (!fresh() || dirty.size) return;
      const same = pane.selected?.id===id && (pane.revision || null)===(revision || null);
      const top = same && !attempt ? pane.detail.scrollTop : 0;
      if (!same) { pane.attempt=null; pane.expanded.clear(); }
      pane.selected = item;
      pane.revision = revision;
      pane.list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      const row = [...pane.list.children].find(button=>button.dataset.id===id);
      row?.setAttribute('aria-current','true');
      if (reveal) row?.scrollIntoView({block:'nearest'});
      byId(pane.kind+'-empty').hidden = true;
      byId('test-'+pane.kind+'-detail').hidden = false;
      if (!same || reveal) pane.show(true);
      if (pane===cases) renderCase(item,revision);
      else renderRun(item,catalog,attempt);
      const footer=byId(pane.kind+'-delete-actions');
      footer.hidden=!identity().owner || !!revision;
      if (!footer.hidden) void bin.check(item,pane===cases?'testCase':'testRun',footer);
      pane.detail.scrollTop = top;
      if (reveal && pane.root.querySelector('.back').offsetWidth) byId('test-'+pane.kind+'-title').focus();
    } catch (error) {
      if (fresh()) {
        if (error.status===403 || (error.status===404 && !revision)) resetDetail(pane);
        throw error;
      }
    } finally {
      if (request===detailId) pane.root.removeAttribute('aria-busy');
    }
  }

  for (const pane of [cases,runs]) {
    on(pane.more.id,'click',()=>load({append:true}));
    on(pane.restore.id,'click',async()=>{
      if (!await guard()) return;
      const prior = pane.previous;
      pane.previous = null;
      resetList(pane,prior);
      await load();
    });
    async function filter() {
      if (!await guard()) {
        pane.search.value = pane.filters.q ?? '';
        pane.filter.value = pane.filters.required ?? pane.filters.status ?? '';
        return;
      }
      invalidate();
      const filters = {...pane.filters};
      const key = pane===cases?'required':'status';
      if (pane.search.value.trim()) filters.q = pane.search.value.trim(); else delete filters.q;
      if (pane.filter.value) filters[key] = pane.filter.value; else delete filters[key];
      const typed = pane.search.value;
      pane.previous = pane.pending = null;
      resetList(pane,filters);
      pane.search.value = typed;
      timer = setTimeout(()=>load().catch(report),180);
    }
    pane.search.oninput = pane.filter.onchange = filter;
  }
  on('refresh-tests','click',async()=>{ if (await guard()) { invalidate(); await load(); } });
  on('clear-test-filter','click',()=>{
    invalidate();
    cases.previous = null;
    resetList(cases);
    return load();
  });

  function renderCase(item,revision) {
    byId('test-case-title').title = byId('test-case-title').textContent = item.title + ' · Revision ' + item.revision;
    byId('case-meta').textContent = [item.workId,item.required?'Required':'Optional',item.steps.length+' steps',revision?'Historical view':'Current'].join(' · ');
    byId('case-version').value = revision ?? '';
    byId('edit-test-case').hidden = !!revision;
    byId('latest-case').hidden = !revision;
    byId('case-overview').replaceChildren(text('small',item.id),text('p',item.description));
    const coverage = byId('test-case-links');
    coverage.replaceChildren();
    for (const link of item.criteria) coverage.append(text('p',link.text),text('small',link.recordId+' r'+link.recordRevision+' · '+link.criterionId));
    if (!item.criteria.length) coverage.textContent = 'No linked acceptance criteria.';
    byId('case-steps').replaceChildren(...item.steps.map(step=>{
      const row = text('section');
      row.append(text('h4',step.stepId+'. '+step.action),text('p',step.description),text('p','Expected: '+step.expected));
      if (step.evidenceRequired) row.append(text('strong','Evidence required'));
      return row;
    }));
  }
  on('revision-form','submit',()=>openDetail(cases.selected.id,{revision:byId('case-version').value || undefined}));
  on('latest-case','click',()=>openDetail(cases.selected.id));

  function addGroup(container,entries) {
    const group = text('section');
    for (const [key,name,value] of entries) {
      const wrapper = text('label',name);
      const box = document.createElement(['expected','description'].includes(key)?'textarea':'input');
      box.dataset.field = key;
      box.required = true;
      box.value = value ?? '';
      box.maxLength = key==='action'?1000:2000;
      wrapper.append(box);
      group.append(wrapper);
    }
    const remove = text('button','Remove');
    remove.className = 'secondary';
    remove.type = 'button';
    remove.onclick = () => { group.remove(); editor.dirty = true; };
    group.append(remove);
    byId(container).append(group);
    return group;
  }
  function addStep(step={}) {
    const group = addGroup('test-steps',[['action','Action',step.action],['description','Description',step.description],['expected','Expected result',step.expected]]);
    const wrapper = text('label','Require evidence ');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.dataset.field = 'evidenceRequired';
    check.checked = !!step.evidenceRequired;
    wrapper.append(check);
    group.insertBefore(wrapper,group.lastChild);
    return group;
  }
  function addCriterion(link={}) {
    return addGroup('test-criteria',[['recordId','Requirement ID',link.recordId],['criterionId','Criterion ID',link.criterionId]]);
  }
  function readGroups(id) {
    return [...byId(id).children].map(group => Object.fromEntries([...group.querySelectorAll('[data-field]')].map(control =>
      [control.dataset.field,control.type==='checkbox'?control.checked:control.value.trim()])));
  }
  for (const [id,add] of [['add-test-step',addStep],['add-test-criterion',addCriterion]]) {
    on(id,'click',()=>{ editor.dirty = true; add().querySelector('input').focus(); });
  }

  function begin(dialog,record) {
    const form = dialog.querySelector('form');
    form.reset();
    dialog.querySelector('small').textContent = project.selectedOptions[0].text;
    dialog.querySelector('[role=alert]').textContent = '';
    const save = form.querySelector('.action-footer button:last-child');
    save.disabled = false;
    editor = {dialog,form,record,save,dirty:false};
    dialog.showModal();
    dialog.querySelector('.form-scroll').scrollTop = 0;
    form.elements.title.focus();
  }
  function editCase(record) {
    begin(dialogs[0],record);
    const controls = caseForm.elements;
    byId('case-editor-title').textContent = record?'Edit test case · Revision '+record.revision:'Create test case';
    byId('conflict-case').hidden = true;
    controls.workId.disabled = !!record;
    controls.workId.value = record?.workId ?? cases.filters.workId ?? '';
    controls.title.value = record?.title ?? '';
    controls.description.value = record?.description ?? '';
    controls.required.checked = record?.required ?? true;
    byId('test-steps').replaceChildren();
    byId('test-criteria').replaceChildren();
    (record?.steps ?? [{}]).forEach(addStep);
    (record?.criteria ?? (cases.filters.recordId?[cases.filters]:[])).forEach(addCriterion);
  }
  function filterPicker() {
    const term = byId('run-picker-search').value.trim().toLowerCase();
    let chosen = 0;
    for (const row of byId('run-case-options').children) {
      row.hidden = !row.dataset.search.includes(term);
      if (row.firstChild.checked) chosen++;
    }
    byId('picker-count').textContent = picker.length ? chosen+' selected · '+picker.length+' available' : 'Create a test case before starting a run.';
  }
  byId('run-picker-search').oninput = filterPicker;
  byId('run-case-options').onchange = filterPicker;
  on('new-test-case','click',()=>editCase());
  on('edit-test-case','click',()=>editCase(cases.selected));
  on('new-test-run','click',async()=>{
    if (!await guard()) return;
    const version = generation;
    const catalog = await allCases(version);
    if (!here(version) || dirty.size) return;
    picker = catalog;
    byId('run-case-options').replaceChildren(...picker.map(item=>{
      const row = text('label',item.title+' · '+item.workId+' · r'+item.revision);
      row.dataset.search = (row.textContent+' '+item.id).toLowerCase();
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.name = 'caseIds';
      box.value = item.id;
      row.prepend(box);
      return row;
    }));
    begin(dialogs[1]);
    filterPicker();
  });
  async function cancelEditor() {
    if (busy) return false;
    if (editor?.dirty && !await confirmAction('Discard changes?','Unsaved test details will be lost.','Discard','Keep editing')) return false;
    editor?.dialog.close();
    editor = null;
    return true;
  }
  for (const dialog of dialogs) {
    dialog.oncancel = e=>{e.preventDefault(); void cancelEditor();};
    dialog.oninput = e=>{ if (e.target.id!=='run-picker-search') editor.dirty=true; };
    for (const button of dialog.querySelectorAll('.cancel-test')) button.onclick = cancelEditor;
    dialog.querySelector('form').onsubmit = saveEditor;
  }
  async function saveEditor(event) {
    event.preventDefault();
    if (busy || !editor || editor.save.disabled) return;
    const context = editor;
    const {dialog,form,record,save} = context;
    const errorBox = dialog.querySelector('[role=alert]');
    const body = fields(form);
    let summary;
    if (form===caseForm) {
      body.required = form.elements.required.checked;
      body.steps = readGroups('test-steps');
      body.criteria = readGroups('test-criteria');
      if (record) body.revision = record.revision;
      if (!body.steps.length || body.steps.length>30 || body.criteria.length>30) {
        errorBox.textContent = 'Use 1–30 steps and up to 30 criterion links.'; return;
      }
      summary = [record?.workId ?? body.workId,body.steps.length+' steps',body.criteria.length+' criterion links',body.required?'Required':'Optional'].join(' · ');
      if (record) summary += '\nA new revision can make previous results stale and reopen work.';
    } else {
      body.caseIds = new FormData(form).getAll('caseIds');
      if (!body.caseIds.length || body.caseIds.length>30) { errorBox.textContent='Select 1–30 test cases.'; return; }
      summary = [body.environment,body.buildRef,body.caseIds.length+' cases',...picker.filter(row=>body.caseIds.includes(row.id)).map(row=>row.workId+' · '+row.title)].join('\n');
    }
    if (!await confirmAction(record?'Save new revision?':form===caseForm?'Create test case?':'Create grouped run?',
      [project.selectedOptions[0].text,body.title,summary].join('\n'),'Confirm & save')) return;
    if (context!==editor || !current()) return;
    const url = projectPath()+active.endpoint+(record?'/'+record.id+'/revisions':'');
    busy = form.inert = true;
    let saved;
    try {
      saved = await api(url,'POST',body);
    } catch (error) {
      errorBox.textContent = error.message;
      if (error.status===409 && record) {
        save.disabled = true;
        errorBox.textContent += ' Copy your draft before closing and refreshing.';
        try {
          const latest = await api(projectPath()+cases.endpoint+'/'+record.id);
          byId('conflict-case').hidden = false;
          byId('conflict-case').querySelector('pre').textContent = JSON.stringify(latest,null,2);
          byId('conflict-case').scrollIntoView();
        } catch { errorBox.textContent += ' Latest revision unavailable.'; }
      } else if (!error.status || error.status>=500) {
        save.disabled = true;
        errorBox.textContent += ' Save outcome unknown. Refresh tests before retrying.';
      }
      return;
    } finally { busy = form.inert = false; }
    dialog.close();
    editor = null;
    active.pending = saved.id;
    active.revision = undefined;
    await reloadAfterWrite(form===caseForm?'Test case saved.':'Test run created.',{reveal:saved.id});
  }

  function progress(run) {
    const latest = new Map();
    for (const item of run.executions) {
      if ((latest.get(item.caseId)?.attempt ?? 0)<item.attempt) latest.set(item.caseId,item);
    }
    const attempts = [...latest.values()];
    const passed = attempts.filter(i=>i.verdict==='pass').length;
    const failed = attempts.filter(i=>i.verdict==='fail').length;
    byId('run-meta').textContent = [run.finalizedAt?'Finalized':'Open',latest.size+' cases',passed+' passed',failed+' failed',
      (latest.size-passed-failed)+' pending'].join(' · ');
  }
  function renderRun(run,catalog,focus) {
    byId('test-run-title').title = byId('test-run-title').textContent = run.title+' · '+label(run.verdict);
    byId('run-overview').replaceChildren(text('small',run.id),text('p',run.environment+' · '+run.buildRef));
    progress(run);
    byId('run-actions').hidden = !editable(run);
    const retry = byId('retry-test').elements.caseId;
    retry.replaceChildren(...catalog.map(row=>{
      const option = new Option(row.title,row.id);
      option.disabled = run.executions.some(i=>i.caseId===row.id && !i.finalizedAt);
      return option;
    }));
    retry.value = [...retry.options].find(o=>!o.disabled)?.value ?? '';
    byId('retry-test').hidden = !retry.value;
    const choose = byId('run-attempt');
    choose.replaceChildren(new Option('All attempts',''));
    const list = byId('test-executions');
    list.replaceChildren();
    const url = projectPath()+'/test-runs/'+run.id+'/executions/';
    for (const item of run.executions) {
      const card = document.createElement('details');
      card.dataset.attempt = item.id;
      card.open = !item.finalizedAt || runs.expanded.has(item.id) || item.id===focus;
      card.ontoggle = () => {
        if (runs.selected!==run) return;
        if (card.open) runs.expanded.add(item.id);
        else runs.expanded.delete(item.id);
      };
      const title = item.definition.title+' · Attempt '+item.attempt+' · '+(item.verdict ?? 'Draft');
      choose.add(new Option(title,item.id));
      card.append(text('summary',title),text('p',item.definition.workId+' · Case revision '+item.caseRevision+' · Work revision '+item.workRevision),
        text('p',item.definition.description));
      const count = text('small');
      const updateCount = () => { count.textContent = item.results.length+' of '+item.definition.steps.length+' steps saved'; };
      updateCount();
      card.append(count);
      for (const step of item.definition.steps) {
        const result = item.results.find(row=>row.stepId===step.stepId);
        const section = text('section');
        section.append(text('h4',step.stepId+'. '+step.action),text('p',step.description),text('p','Expected: '+step.expected));
        const evidence = text('strong',result?.evidence.length?'Evidence supplied':'Evidence required');
        if (step.evidenceRequired) section.append(evidence);
        if (!editable(item)) {
          section.append(text('p',label(result?.verdict ?? 'not_run')+' · '+(result?.actual ?? '')));
          for (const ref of result?.evidence ?? []) section.append(text('p',ref));
        } else {
          section.append(stepForm(item,step,result,url+item.id,refs=>{
            evidence.textContent = refs.length?'Evidence supplied':'Evidence required';
            updateCount();
          }));
        }
        card.append(section);
      }
      if (editable(item)) {
        const finish = text('button','Finalize execution');
        finish.onclick = () => mutateRun('Finalize execution?',title,url+item.id+'/finalize',{revision:item.revision},'Execution finalized.').catch(report);
        card.append(finish);
      }
      list.append(card);
    }
    choose.value = focus || runs.attempt || '';
    showAttempt(choose.value,false);
  }
  function showAttempt(id,scroll=true) {
    runs.attempt = id;
    for (const card of byId('test-executions').children) {
      card.hidden = !!id && card.dataset.attempt!==id;
      if (id && !card.hidden) card.open = true;
    }
    if (scroll) runs.detail.scrollTop = 0;
  }
  byId('run-attempt').onchange = event=>showAttempt(event.target.value);

  function stepForm(item,step,result,path,update) {
    const form = document.createElement('form');
    const select = document.createElement('select');
    select.name = 'verdict';
    for (const value of ['not_run','pass','partial_pass','fail','partial_fail']) {
      const initial = value===(result?.verdict ?? 'not_run');
      select.add(new Option(label(value),value,initial,initial));
    }
    const actual = document.createElement('textarea');
    actual.name = 'actual';
    actual.maxLength = 8000;
    actual.defaultValue = result?.actual ?? '';
    const refs = document.createElement('textarea');
    refs.name = 'evidence';
    refs.defaultValue = result?.evidence.join('\n') ?? '';
    for (const [name,control] of [['Verdict',select],['Actual result',actual],['Evidence references, one per line',refs]]) {
      const wrapper = text('label',name);
      wrapper.append(control);
      form.append(wrapper);
    }
    const submit = text('button','Save step result');
    const notice = text('small',result?'Saved':'');
    notice.setAttribute('role','status');
    form.append(submit,notice);
    form.oninput = ()=>{ dirty.add(form); notice.textContent='Unsaved changes'; };
    form.onsubmit = async event=>{
      event.preventDefault();
      if (!current()) return;
      if (busy) { announce('Another step is saving. Try again when it finishes.',true); return; }
      dirty.add(form);
      busy = form.inert = true;
      announce('');
      try {
        const saved = await api(path+'/steps/'+step.stepId,'PUT',{
          revision:item.revision,verdict:select.value,actual:actual.value,
          evidence:refs.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
        });
        item.revision = saved.revision;
        item.results = [...item.results.filter(r=>r.stepId!==step.stepId),saved];
        for (const option of select.options) option.defaultSelected = option.value===saved.verdict;
        actual.defaultValue = saved.actual;
        refs.defaultValue = saved.evidence.join('\n');
        dirty.delete(form);
        update(saved.evidence);
        notice.textContent = 'Saved';
        announce('Step result saved.');
      } catch (error) {
        notice.textContent = 'Unsaved · '+error.message;
        report(error);
      } finally { busy = form.inert = false; }
    };
    return form;
  }

  async function reloadAfterWrite(message,options={}) {
    try { await load(options); if (current()) announce(message); }
    catch { announce(message+' Refresh tests to reload. Do not submit again.',true); }
  }
  async function mutateRun(title,summary,path,payload,message) {
    if (busy || !current()) return;
    if (dirty.size) {
      const draft = dirty.values().next().value;
      const card = draft.closest('details');
      byId('run-attempt').value = card.dataset.attempt;
      showAttempt(card.dataset.attempt);
      draft.scrollIntoView({block:'center'});
      throw new Error('Save the unsaved steps before changing this run.');
    }
    const run = runs.selected;
    if (!await confirmAction(title,run.title+'\n'+summary,'Confirm')) return;
    if (!current() || run!==runs.selected || active!==runs) return;
    busy = true;
    runs.root.inert = true;
    announce('');
    try {
      const updated = await api(path,'POST',payload);
      const attempt = path.endsWith('/executions') ? updated.id : undefined;
      if (path.endsWith('/finalize')) runs.attempt = null;
      if (updated.finalizedAt && updated.id===run.id && runs.filters.status==='open') runs.pending = run.id;
      await reloadAfterWrite(message,{attempt});
    } finally { busy = runs.root.inert = false; }
  }
  on('retry-test','submit',form=>{
    const run = runs.selected;
    const caseId = form.elements.caseId.value;
    return mutateRun('Add attempt?',form.elements.caseId.selectedOptions[0].text,projectPath()+'/test-runs/'+run.id+'/executions',
      {caseId,revision:run.revision},'Attempt created.');
  });
  on('finalize-test-run','click',()=>{
    const run = runs.selected;
    return mutateRun('Finalize run?','This closes the run for further attempts.',projectPath()+'/test-runs/'+run.id+'/finalize',
      {revision:run.revision},'Run finalized.');
  });
  return {
    enter,guard,needsGuard,invalidate,
    selected:()=>active.selected,
    async removed() {
      resetDetail(active);
      active.pending=null;
      await load();
    },
    get projectId(){return projectId;},
    link(filter,caseId,result) { linked = {filter,caseId,runId:result?.runId,executionId:result?.executionId}; }
  };
}
