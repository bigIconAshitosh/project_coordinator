// The server supplies completion counts even when only a subset of work is visible.
export function renderWorkList(list, view, items, names, summary, open) {
  const node = (tag,text='') => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const byId = new Map(items.map(item => [item.id,item]));
  const children = new Map();
  for (const item of items) {
    if (!children.has(item.parentId)) children.set(item.parentId,[]);
    children.get(item.parentId).push(item);
  }
  function card(item) {
    const row = node('article');
    row.className = 'work-card type-' + item.type;
    const parent = byId.get(item.parentId);
    const meta = [item.type, item.state.replaceAll('_',' '), names.get(item.assigneeId) || 'Inactive assignee'];
    if (item.parentId && view.route !== 'backlog') meta.push('Parent ' + (parent ? parent.id + ' ' + parent.title : item.parentId));
    const button = node('button','Open ' + item.id);
    button.dataset.workId = item.id;
    button.setAttribute('aria-label','Open ' + item.id + ' ' + item.title);
    if (view.selected === item.id) button.setAttribute('aria-current','true');
    button.onclick = () => open(item.id);
    row.onclick = event => {
      if (!event.target.closest('button') && !window.getSelection()?.toString()) button.click();
    };
    row.append(node('small',meta.join(' · ')),node('p',item.id + ' · ' + item.title),node('small',summary(item)));
    if (view.route !== 'backlog' && item.completion.blockers.length) row.append(node('div',item.completion.blockers[0].message));
    row.append(button);
    return row;
  }
  list.replaceChildren();
  if (view.route === 'board') {
    const columns = node('div');
    columns.className = 'kanban-columns';
    for (const state of ['backlog','ready','in_progress','in_review','done']) {
      const column = node('section');
      const rows = items.filter(item => item.type === view.type && item.state === state);
      column.dataset.column = state;
      column.append(node('h4',state.replaceAll('_',' ') + ' (' + rows.length + ')'), ...rows.map(card));
      if (!rows.length) column.append(node('p','No items'));
      columns.append(column);
    }
    list.append(columns);
    columns.scrollLeft = view.left;
    for (const column of columns.children) column.scrollTop = view.columns[column.dataset.column] || 0;
    return;
  }
  if (view.route === 'backlog') {
    const q = view.q.toLowerCase();
    const visible = new Set();
    for (const item of items) {
      if (!item.title.toLowerCase().includes(q) && !item.id.toLowerCase().includes(q)) continue;
      for (let ancestor = item; ancestor; ancestor = byId.get(ancestor.parentId)) visible.add(ancestor.id);
    }
    function tree(parent) {
      const branch = node('ul');
      for (const item of children.get(parent) ?? []) {
        if (!visible.has(item.id)) continue;
        const entry = node('li');
        const sub = children.has(item.id) ? tree(item.id) : null;
        if (sub?.childElementCount) {
          const toggle = node('button');
          toggle.className = 'secondary branch-toggle';
          function update() {
            sub.hidden = view.folded.has(item.id);
            toggle.textContent = sub.hidden ? '▸' : '▾';
            toggle.setAttribute('aria-expanded',!sub.hidden);
            toggle.setAttribute('aria-label',(sub.hidden ? 'Expand ' : 'Collapse ') + item.id);
          }
          toggle.onclick = () => {
            if (sub.hidden) view.folded.delete(item.id);
            else view.folded.add(item.id);
            update();
          };
          update();
          entry.append(toggle,card(item),sub);
        } else entry.append(card(item));
        branch.append(entry);
      }
      return branch;
    }
    if (visible.size) list.append(tree(null));
  } else list.append(...items.map(card));
  if (!list.childElementCount) list.textContent = view.q || view.type || view.state || view.person ? 'No matching work items.' : 'No work items yet.';
}
