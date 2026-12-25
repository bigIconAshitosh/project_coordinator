// Shared controls keep navigation state separate from application data.
export function splitPane(root, preference) {
  const divider = root.querySelector('.divider');
  const expand = root.querySelector('.expand');
  let width = 32;
  function resize(value, persist = true) {
    width = Math.max(24, Math.min(56, Math.round(value)));
    root.style.setProperty('--list-width', width + '%');
    divider.setAttribute('aria-valuenow', width);
    if (persist) {
      try { localStorage.setItem(preference, String(width)); } catch { /* Session only */ }
    }
  }
  divider.setAttribute('aria-valuemin',24);
  divider.setAttribute('aria-valuemax',56);
  try { width = Number(localStorage.getItem(preference)) || width; } catch { /* Default */ }
  resize(width,false);
  divider.onpointerdown = e => divider.setPointerCapture(e.pointerId);
  divider.onpointermove = e => {
    if (!divider.hasPointerCapture(e.pointerId)) return;
    resize((e.clientX - root.getBoundingClientRect().left) * 100 / root.clientWidth);
  };
  divider.ondblclick = () => resize(32);
  divider.onkeydown = e => {
    const size = { ArrowLeft:width-2, ArrowRight:width+2, Home:24, End:56, Enter:32 }[e.key];
    if (size !== undefined) { e.preventDefault(); resize(size); }
  };
  function expanded(active) {
    root.classList.toggle('expanded',active);
    expand.textContent = active ? 'Restore split' : 'Expand';
    expand.setAttribute('aria-pressed',active);
  }
  expand.onclick = () => expanded(!root.classList.contains('expanded'));
  function showDetail(active) {
    root.classList.toggle('selected',active);
    if (!active) expanded(false);
  }
  root.querySelector('.back').onclick = () => {
    showDetail(false);
    root.querySelector('[aria-current=true]')?.focus({preventScroll:true});
  };
  return showDetail;
}

export function tabStrip(root, changed, activate) {
  const tabs = [...root.querySelectorAll('[data-panel]')];
  function select(name) {
    const current = tabs.find(t => !t.hidden && t.dataset.panel === name) ?? tabs[0];
    for (const tab of tabs) {
      tab.tabIndex = tab === current ? 0 : -1;
      tab.setAttribute('aria-selected',tab === current);
      document.getElementById(tab.dataset.panel).hidden = tab !== current;
    }
    changed(current.dataset.panel);
  }
  for (const tab of tabs) {
    const panel = document.getElementById(tab.dataset.panel);
    tab.id = 'tab-' + panel.id;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',panel.id);
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby',tab.id);
    tab.onclick = () => activate ? activate(panel.id) : select(panel.id);
    tab.onkeydown = e => {
      const visible = tabs.filter(t => !t.hidden);
      const i = visible.indexOf(tab);
      const next = { ArrowRight:i+1, ArrowLeft:i-1, Home:0, End:visible.length-1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const target = visible[(next+visible.length)%visible.length];
      target.focus();
      target.click();
    };
  }
  return select;
}

export function confirmAction(title, summary, action, back = 'Go back') {
  const box = document.getElementById('confirm-action');
  if (box.open) return Promise.resolve(false);
  box.querySelector('h3').textContent = title;
  box.querySelector('p').textContent = summary;
  const cancel = box.querySelector('#confirm-back');
  const yes = box.querySelector('#confirm-yes');
  cancel.textContent = back;
  yes.textContent = action;
  return new Promise(resolve => {
    function finish(confirmed) {
      box.close();
      resolve(confirmed);
    }
    cancel.onclick = () => finish(false);
    yes.onclick = () => finish(true);
    box.oncancel = event => { event.preventDefault(); finish(false); };
    box.showModal();
  });
}
