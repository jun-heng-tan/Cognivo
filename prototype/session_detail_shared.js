/* PROTOTYPE (throwaway): shared behaviour for the Phase 2 session detail variants.
   In-memory only, nothing is persisted. Variants only decide layout; this file owns:
   - the editable fields (data-field="title|project|taskTypes|task|tags|rating|note")
   - create-if-missing for project, task, task types and tags
   - one Update for every field, Discard, and the leave guard (back, sidebar, variant switch, tab close)
   Hooks for variants: [data-action="update|discard"], [data-bind="count|changes|status"], [data-show="dirty|clean"]. */
const SD = (() => {
  const LABELS = { title: 'Title', project: 'Project', taskTypes: 'Task types', task: 'Task', tags: 'Tags', rating: 'Rating', note: 'Rating note' };
  const ORDER = ['title', 'project', 'taskTypes', 'task', 'tags', 'rating', 'note'];
  const POOL_OF = { project: 'project', task: 'task', taskTypes: 'taskType', tags: 'tag' };
  const KIND = { project: 'project', task: 'task', taskTypes: 'task type', tags: 'tag' };
  const IMPORTED_TITLE = 'Login redirect loop';

  // Existing names and how many sessions use them (spec 4: unused non-built-in names disappear).
  const pools = {
    project: { 'payments-api': 24, 'docs-site': 11, 'data-pipeline': 9, 'mobile-onboarding': 7, Unknown: 3 },
    task: { 'JIRA-123': 4, 'JIRA-140': 2, 'DOC-12': 1 },
    tag: { bugfix: 12, auth: 6, refactor: 9, docs: 5, tests: 8 },
    taskType: { Development: 31, 'Bug fix': 14, Research: 6, Review: 5, Refactor: 9, Docs: 4, Ops: 2 },
  };
  const BUILTIN = new Set(['Development', 'Bug fix', 'Research', 'Review', 'Refactor', 'Docs', 'Ops']);

  let saved = { title: 'Fix login redirect', project: 'payments-api', taskTypes: ['Bug fix'], task: 'JIRA-123', tags: ['auth', 'bugfix'], rating: null, note: '' };
  let draft = clone(saved);
  let busy = false, leaving = false, lastSaved = null;
  const syncs = [], listeners = [];

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  const norm = s => s.trim().replace(/\s+/g, ' ');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const canon = (pool, name) => Object.keys(pools[pool]).find(k => k.toLowerCase() === name.toLowerCase()) || null;
  const isNew = (key, name) => !!name && !canon(POOL_OF[key], name);
  const sameList = (a, b) => a.length === b.length && a.every(x => b.some(y => y.toLowerCase() === x.toLowerCase()));

  function fieldChanged(k) {
    if (k === 'taskTypes' || k === 'tags') return !sameList(draft[k], saved[k]);
    if (typeof draft[k] === 'string') return norm(draft[k]) !== norm(saved[k]);
    return draft[k] !== saved[k];
  }
  const dirtyKeys = () => ORDER.filter(fieldChanged);
  const dirty = () => dirtyKeys().length > 0;
  function problem() { return norm(draft.project) ? null : 'Choose or type a project. Every session belongs to one.'; }

  function show(k, v) {
    if (k === 'rating') return v == null ? 'Not rated' : v + ' of 5';
    if (Array.isArray(v)) return v.length ? v.join(', ') : 'none';
    v = norm(String(v || ''));
    if (k === 'title' && !v) return 'Claude Code’s title';
    if (!v) return 'empty';
    return v.length > 48 ? v.slice(0, 48) + '…' : v;
  }
  function created() {
    const out = [];
    for (const k of ['project', 'task', 'taskTypes', 'tags']) {
      const vals = Array.isArray(draft[k]) ? draft[k] : [draft[k]];
      vals.forEach(v => { if (norm(v) && isNew(k, v)) out.push({ kind: KIND[k], name: v }); });
    }
    return out;
  }
  function changes() {
    return dirtyKeys().map(k => ({ key: k, label: LABELS[k], from: show(k, saved[k]), to: show(k, draft[k]) }));
  }
  function changesHtml() {
    const made = created();
    const rows = changes().map(c => `<li><span class="k">${c.label}:</span> <span class="from">${esc(c.from)}</span> → ${esc(c.to)}</li>`);
    if (made.length) rows.push(`<li><span class="k" style="color:var(--new)">Will be created:</span> ${made.map(m => `${esc(m.kind)} “${esc(m.name)}”`).join(', ')}</li>`);
    return rows.join('');
  }

  /* ---------- refresh: every change funnels through here ---------- */
  function refresh(force) {
    syncs.forEach(fn => fn(force));
    const n = dirtyKeys().length, bad = problem();
    document.querySelectorAll('[data-action="update"]').forEach(b => {
      b.disabled = !n || !!bad || busy;
      b.setAttribute('aria-busy', busy);
      b.textContent = busy ? 'Updating…' : (b.dataset.label || 'Update');
      b.title = bad || '';
    });
    document.querySelectorAll('[data-action="discard"]').forEach(b => { b.disabled = !n || busy; });
    document.querySelectorAll('[data-show="dirty"]').forEach(e => { e.hidden = !n; });
    document.querySelectorAll('[data-show="clean"]').forEach(e => { e.hidden = !!n; });
    document.querySelectorAll('[data-bind="count"]').forEach(e => { e.textContent = n + (n === 1 ? ' field edited' : ' fields edited'); });
    document.querySelectorAll('[data-bind="changes"]').forEach(e => { e.innerHTML = changesHtml(); });
    document.querySelectorAll('[data-bind="status"]').forEach(e => {
      e.textContent = n ? 'Not saved yet' : (lastSaved ? 'All changes saved at ' + lastSaved : 'No changes');
    });
    listeners.forEach(fn => fn({ dirty: n > 0, count: n, draft, saved }));
  }
  const onChange = fn => listeners.push(fn);
  function set(k, v) { draft[k] = v; refresh(); }

  /* ---------- field builders ---------- */
  function wrap(host, k, hint) {
    host.classList.add('fld');
    const lab = host.dataset.nolabel === undefined
      ? `<div class="fld-label"><label for="f-${k}">${LABELS[k]}</label><span class="edited-mark">Edited</span></div>` : '';
    host.innerHTML = `${lab}<div class="ctl${host.dataset.bare !== undefined ? ' bare' : ''}"></div>${host.dataset.nohint !== undefined ? '' : `<div class="hint">${hint || ''}</div>`}<div class="err" role="alert" hidden></div>`;
    return { ctl: host.querySelector('.ctl'), hint: host.querySelector('.hint'), err: host.querySelector('.err') };
  }
  function markEdited(host, k) { host.classList.toggle('edited', fieldChanged(k)); }

  function menuFor(ctl, id) {
    const m = document.createElement('div');
    m.className = 'menu'; m.id = id; m.setAttribute('role', 'listbox'); m.hidden = true;
    ctl.appendChild(m);
    return m;
  }
  // Shared dropdown logic. pick(name) is called with the chosen or created name.
  function dropdown({ ctl, input, menu, k, pool, taken, pick }) {
    let items = [], active = 0, navigated = false;
    const open = () => { render(); menu.hidden = false; input.setAttribute('aria-expanded', 'true'); };
    const close = () => { menu.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    function render() {
      const q = norm(input.value).toLowerCase();
      items = Object.entries(pools[pool])
        .filter(([n]) => !taken().some(t => t.toLowerCase() === n.toLowerCase()) && (!q || n.toLowerCase().includes(q)))
        .sort((a, b) => b[1] - a[1]).map(([n, c]) => ({ name: n, count: c }));
      const t = norm(input.value);
      const exists = t && (canon(pool, t) || taken().some(x => x.toLowerCase() === t.toLowerCase()));
      if (t && !exists) items.push({ name: t, create: true });
      active = Math.min(active, Math.max(items.length - 1, 0));
      menu.innerHTML = items.length ? items.map((it, i) =>
        `<div role="option" id="${menu.id}-${i}" data-i="${i}" aria-selected="${i === active}" class="${it.create ? 'create' : ''}">` +
        (it.create ? `<span>Create ${esc(KIND[k])} “${esc(it.name)}”</span><span class="cnt">new</span>` : `<span>${esc(it.name)}</span><span class="cnt">${it.count} ${it.count === 1 ? 'session' : 'sessions'}</span>`) + '</div>'
      ).join('') : '<div class="empty">No other names yet. Type to create one.</div>';
    }
    menu.addEventListener('mousedown', e => e.preventDefault());
    menu.addEventListener('click', e => { const o = e.target.closest('[role=option]'); if (o) { pick(items[+o.dataset.i].name); close(); } });
    input.addEventListener('focus', open);
    input.addEventListener('input', () => { active = 0; navigated = false; open(); });
    return {
      key(e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); if (menu.hidden) open(); navigated = true; active = Math.min(active + 1, items.length - 1); render(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); navigated = true; active = Math.max(active - 1, 0); render(); }
        else if (e.key === 'Escape') { close(); }
        else if (e.key === 'Enter') { e.preventDefault(); const it = items[active]; pick(navigated && it ? it.name : norm(input.value)); navigated = false; close(); }
      },
      close, rerender: render,
    };
  }

  function buildText(host, k, multiline) {
    const hint = k === 'title' ? '' : 'Optional. Saved only in Cognivo.';
    const { ctl } = wrap(host, k, hint);
    const input = document.createElement(multiline ? 'textarea' : 'input');
    input.id = 'f-' + k; input.maxLength = k === 'title' ? 200 : 1000;
    input.placeholder = k === 'title' ? IMPORTED_TITLE : 'Why this rating? (optional)';
    input.addEventListener('input', () => set(k, input.value));
    ctl.appendChild(input);
    syncs.push(force => { if (force || document.activeElement !== input) input.value = draft[k]; markEdited(host, k); });
  }

  function buildCombo(host, k, hint, placeholder) {
    const pool = POOL_OF[k], { ctl, err } = wrap(host, k, hint);
    const input = document.createElement('input');
    input.id = 'f-' + k; input.placeholder = placeholder; input.autocomplete = 'off'; input.maxLength = 120;
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'false');
    const tag = document.createElement('span'); tag.className = 'newtag'; tag.textContent = 'New'; tag.hidden = true; tag.title = 'Will be created when you update';
    ctl.append(input, tag);
    const menu = menuFor(ctl, 'm-' + k); input.setAttribute('aria-controls', menu.id);
    const commit = name => { name = norm(name); set(k, canon(pool, name) || name); input.value = draft[k]; dd.close(); };
    const dd = dropdown({ ctl, input, menu, k, pool, taken: () => [], pick: commit });
    input.addEventListener('keydown', dd.key);
    input.addEventListener('input', () => { tag.hidden = !(norm(input.value) && !canon(pool, norm(input.value))); });
    input.addEventListener('blur', () => { if (norm(input.value) !== norm(draft[k])) commit(input.value); else dd.close(); });
    syncs.push(force => {
      if (force || document.activeElement !== input) input.value = draft[k];
      tag.hidden = !(norm(input.value) && !canon(pool, norm(input.value)));
      const bad = k === 'project' && problem(); err.hidden = !bad; err.textContent = bad || '';
      markEdited(host, k);
    });
  }

  function buildTokens(host, k, hint, placeholder) {
    const pool = POOL_OF[k], { ctl } = wrap(host, k, hint);
    const pills = document.createElement('span'); pills.style.display = 'contents';
    const input = document.createElement('input');
    input.id = 'f-' + k; input.placeholder = placeholder; input.autocomplete = 'off'; input.maxLength = 120;
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'false');
    ctl.append(pills, input);
    const menu = menuFor(ctl, 'm-' + k); input.setAttribute('aria-controls', menu.id);
    const add = text => {
      let list = draft[k].slice();
      text.split(',').map(norm).filter(Boolean).forEach(n => { const c = canon(pool, n) || n; if (!list.some(x => x.toLowerCase() === c.toLowerCase())) list.push(c); });
      input.value = ''; set(k, list); dd.rerender();
    };
    const dd = dropdown({ ctl, input, menu, k, pool, taken: () => draft[k], pick: add });
    input.addEventListener('keydown', e => {
      if (e.key === ',') { e.preventDefault(); add(input.value); }
      else if (e.key === 'Backspace' && !input.value && draft[k].length) { set(k, draft[k].slice(0, -1)); }
      else dd.key(e);
    });
    input.addEventListener('blur', () => { if (norm(input.value)) add(input.value); dd.close(); });
    ctl.addEventListener('click', e => { if (e.target === ctl) input.focus(); });
    syncs.push(() => {
      pills.innerHTML = draft[k].map((n, i) =>
        `<span class="pill${isNew(k, n) ? ' new' : ''}">${isNew(k, n) ? '<span class="newtag">New</span>' : ''}${esc(n)}<button type="button" data-i="${i}" aria-label="Remove ${esc(n)}">×</button></span>`).join('');
      markEdited(host, k);
    });
    pills.addEventListener('click', e => {
      const b = e.target.closest('button[data-i]'); if (!b) return;
      set(k, draft[k].filter((_, i) => i !== +b.dataset.i)); input.focus();
    });
  }

  function buildRating(host) {
    const { ctl, hint } = wrap(host, 'rating', '');
    ctl.className = ''; ctl.style.display = 'contents';
    const r = document.createElement('div'); r.className = 'rating'; r.setAttribute('role', 'group'); r.setAttribute('aria-label', 'Rating');
    r.innerHTML = '<span class="end">1 = Poor</span>' + [1, 2, 3, 4, 5].map(n => `<button type="button" class="rbtn" data-n="${n}" aria-pressed="false">${n}</button>`).join('') +
      '<span class="end">5 = Excellent</span><button type="button" class="btn link" data-clear style="font-size:12px">Clear</button>';
    host.insertBefore(r, hint);
    r.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      set('rating', b.hasAttribute('data-clear') ? null : (draft.rating === +b.dataset.n ? null : +b.dataset.n));
    });
    syncs.push(() => {
      r.querySelectorAll('.rbtn').forEach(b => b.setAttribute('aria-pressed', draft.rating === +b.dataset.n));
      r.querySelector('[data-clear]').hidden = draft.rating == null;
      hint.textContent = draft.rating == null ? 'Not rated. A session is never shown as 0.' : 'Rated ' + draft.rating + ' of 5.';
      markEdited(host, 'rating');
    });
  }

  function mountFields() {
    document.querySelectorAll('[data-field]').forEach(h => {
      const k = h.dataset.field;
      if (k === 'title') buildText(h, k, false);
      else if (k === 'note') buildText(h, k, true);
      else if (k === 'rating') buildRating(h);
      else if (k === 'project') buildCombo(h, k, 'Default is the folder name <code>payments-api</code>. Changing it affects this session only. Type a new name to create a project.', 'Choose or create a project');
      else if (k === 'task') buildCombo(h, k, 'One per session, for example a ticket ID. Type a new one to create it.', 'None. Type to add a task');
      else if (k === 'taskTypes') buildTokens(h, k, 'Never auto-classified. Type a new type and press Enter to create it.', 'Add task type');
      else if (k === 'tags') buildTokens(h, k, 'Free-form. Press Enter or comma to add; new tags are created automatically.', 'Add tag');
    });
    document.querySelectorAll('[data-action="update"]').forEach(b => b.addEventListener('click', update));
    document.querySelectorAll('[data-action="discard"]').forEach(b => b.addEventListener('click', discard));
    refresh(true);
  }

  /* ---------- update / discard ---------- */
  function adjustCounts() {
    for (const k of ['project', 'task', 'taskTypes', 'tags']) {
      const pool = pools[POOL_OF[k]];
      const was = Array.isArray(saved[k]) ? saved[k] : [saved[k]], now = Array.isArray(draft[k]) ? draft[k] : [draft[k]];
      now.filter(v => norm(v) && !was.some(w => w.toLowerCase() === v.toLowerCase())).forEach(v => { const c = canon(POOL_OF[k], v); pool[c || v] = (c ? pool[c] : 0) + 1; });
      was.filter(v => norm(v) && !now.some(w => w.toLowerCase() === v.toLowerCase())).forEach(v => {
        const c = canon(POOL_OF[k], v); if (!c) return;
        pool[c]--; if (pool[c] <= 0 && !BUILTIN.has(c)) delete pool[c];   // unused names are pruned
      });
    }
  }
  function update() {
    if (busy || !dirty() || problem()) return Promise.resolve(false);
    busy = true; refresh();
    const made = created();
    return new Promise(res => setTimeout(() => {
      adjustCounts();
      saved = clone(draft); busy = false;
      lastSaved = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      refresh(true);
      toast('Session updated', made.length ? 'Created ' + made.map(m => m.kind + ' “' + m.name + '”').join(', ') : '');
      res(true);
    }, 650));
  }
  function discard() { draft = clone(saved); refresh(true); }

  let toastTimer;
  function toast(msg, sub) {
    let t = document.getElementById('sd-toast');
    if (!t) { t = document.createElement('div'); t.id = 'sd-toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.innerHTML = esc(msg) + (sub ? `<small>${esc(sub)}</small>` : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3800);
  }

  /* ---------- leave guard ---------- */
  function go(href) { leaving = true; location.href = href; }
  function guard(proceed) {
    if (!dirty()) return proceed();
    const d = document.createElement('dialog');
    d.setAttribute('aria-labelledby', 'sd-gt');
    d.innerHTML = `<h2 id="sd-gt">Leave without updating?</h2>
      <p class="muted" style="margin:0">You have unsaved edits on this session. Leaving now loses them.</p>
      <div class="acts"><button class="btn danger" data-d="discard" type="button">Discard and leave</button><button class="btn" data-d="stay" type="button">Keep editing</button></div>`;
    document.body.appendChild(d);
    const end = () => { d.close(); d.remove(); };
    d.addEventListener('click', e => {
      const a = e.target.closest('[data-d]'); if (!a) return;
      if (a.dataset.d === 'stay') end();
      else if (a.dataset.d === 'discard') { discard(); end(); proceed(); }
    });
    d.addEventListener('cancel', () => d.remove());
    d.showModal();
    d.querySelector('[data-d="stay"]').focus();
  }
  function wireNav() {
    document.querySelectorAll('[data-href]').forEach(el => el.addEventListener('click', () => guard(() => go(el.dataset.href))));
    window.addEventListener('beforeunload', e => { if (dirty() && !leaving) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); update(); } });
  }

  return { mountFields, wireNav, onChange, guard, update, discard, dirty };
})();
