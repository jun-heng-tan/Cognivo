/* PROTOTYPE (throwaway): shared data and behaviour for the Phase 3 variants (bulk edit + Settings → Labels).
   In-memory only, nothing is persisted. Variants decide layout; this file owns:
   - the sample sessions, the label names and how many sessions use each
   - selection, the STAGED bulk edit (nothing changes until apply()), its review text, and the all-or-nothing apply
   - label management: add, rename, delete in one all-or-nothing batch (no merge)
   - name input (suggestions, "create" option), dialogs, toast */
const P3 = (() => {
  const KINDS = {
    project: { one: 'project', sing: 'Project', plural: 'Projects', field: 'project' },
    taskType: { one: 'task type', sing: 'Task type', plural: 'Task types', field: 'taskTypes' },
    task: { one: 'task', sing: 'Task', plural: 'Tasks', field: 'task' },
    tag: { one: 'tag', sing: 'Tag', plural: 'Tags', field: 'tags' },
  };
  const ORDER = ['tag', 'taskType', 'task', 'project'];
  const MAXLEN = 120;

  /* ---------- sample data. `off` = sessions on other pages that use the name ---------- */
  const names = {
    project: [['payments-api', 20], ['docs-site', 9], ['data-pipeline', 7], ['mobile-onboarding', 6], ['Unknown', 2]],
    taskType: [['Development', 28], ['Bug fix', 12], ['Research', 4], ['Review', 4], ['Refactor', 8], ['Docs', 2], ['Ops', 2]],
    task: [['JIRA-123', 3], ['JIRA-140', 1], ['DOC-12', 0], ['JIRA-155', 0]],
    tag: [['bugfix', 10], ['auth', 5], ['refactor', 7], ['docs', 3], ['tests', 5], ['perf', 2]],
  };
  for (const k in names) names[k] = names[k].map(([name, off]) => ({ name, off, manual: false }));

  const sessions = [
    { id: 's1', title: 'Fix login redirect', start: '24 Nov, 16:40', cost: 4.82, project: 'payments-api', taskTypes: ['Bug fix'], task: 'JIRA-123', tags: ['auth', 'bugfix'], rating: 4 },
    { id: 's2', title: 'Add retry to webhook sender', start: '24 Nov, 11:05', cost: 7.31, project: 'payments-api', taskTypes: ['Development'], task: 'JIRA-140', tags: ['perf'], rating: 5 },
    { id: 's3', title: 'Untitled session · 23 Nov, 09:14', start: '23 Nov, 09:14', cost: 0.64, project: 'data-pipeline', taskTypes: [], task: '', tags: [], rating: null },
    { id: 's4', title: 'Docs: onboarding guide', start: '22 Nov, 15:22', cost: 2.10, project: 'docs-site', taskTypes: ['Docs'], task: 'DOC-12', tags: ['docs'], rating: 3 },
    { id: 's5', title: 'Refactor invoice totals', start: '22 Nov, 10:01', cost: 9.47, project: 'payments-api', taskTypes: ['Refactor'], task: '', tags: ['refactor', 'tests'], rating: 4 },
    { id: 's6', title: 'Investigate flaky nightly job', start: '21 Nov, 17:48', cost: 5.90, project: 'data-pipeline', taskTypes: ['Research', 'Bug fix'], task: 'JIRA-155', tags: ['tests'], rating: 2 },
    { id: 's7', title: 'Mobile signup screens', start: '21 Nov, 09:30', cost: 12.08, project: 'mobile-onboarding', taskTypes: ['Development'], task: '', tags: [], rating: null },
    { id: 's8', title: 'Review PR 482 comments', start: '20 Nov, 14:12', cost: 1.35, project: 'payments-api', taskTypes: ['Review'], task: '', tags: [], rating: 5 },
    { id: 's9', title: 'Untitled session · 20 Nov, 08:03', start: '20 Nov, 08:03', cost: 0.21, project: 'Unknown', taskTypes: [], task: '', tags: [], rating: null },
    { id: 's10', title: 'Update README badges', start: '19 Nov, 16:55', cost: 0.88, project: 'docs-site', taskTypes: ['Docs'], task: '', tags: ['docs'], rating: 3 },
  ];

  const norm = s => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const eq = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const listeners = [];
  const emit = () => listeners.forEach(fn => fn());
  const onChange = fn => listeners.push(fn);

  /* ---------- names ---------- */
  const find = (kind, name) => names[kind].find(e => eq(e.name, name)) || null;
  const canon = (kind, name) => (find(kind, name) || { name: norm(name) }).name;
  function has(s, kind, name) {
    const v = s[KINDS[kind].field];
    return Array.isArray(v) ? v.some(x => eq(x, name)) : eq(v, name);
  }
  const usedOnPage = (kind, name) => sessions.filter(s => has(s, kind, name)).length;
  const count = (kind, name) => { const e = find(kind, name); return e ? e.off + usedOnPage(kind, name) : 0; };
  const list = kind => names[kind].map(e => ({ name: e.name, count: count(kind, e.name), manual: e.manual }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  /* ---------- selection ---------- */
  const selected = new Set();
  const selSessions = () => sessions.filter(s => selected.has(s.id));
  function toggle(id, on) { (on === undefined ? !selected.has(id) : on) ? selected.add(id) : selected.delete(id); emit(); }
  function selectAll(on) { sessions.forEach(s => on ? selected.add(s.id) : selected.delete(s.id)); emit(); }
  function clearSel() { selected.clear(); emit(); }

  /* ---------- staged bulk edit: choosing a value only STAGES it. Only apply() changes sessions. ---------- */
  const fresh = () => ({ tag: { add: [], remove: [] }, taskType: { add: [], remove: [] }, task: null, project: null });
  let stage = fresh();
  const isMulti = k => k === 'tag' || k === 'taskType';
  const getStage = () => stage;
  const isStaged = k => isMulti(k) ? stage[k].add.length + stage[k].remove.length > 0 : stage[k] !== null;
  const stagedKinds = () => ORDER.filter(isStaged);
  const stagedCount = () => stagedKinds().length;
  const without = (arr, name) => arr.filter(x => !eq(x, name));
  function stageAdd(kind, mode, name) {
    name = norm(name); if (!name || name.length > MAXLEN) return;
    name = canon(kind, name);
    if (mode === 'remove' && !find(kind, name)) return;
    const other = mode === 'add' ? 'remove' : 'add';
    stage[kind][other] = without(stage[kind][other], name);
    if (!stage[kind][mode].some(x => eq(x, name))) stage[kind][mode].push(name);
    emit();
  }
  function unstage(kind, mode, name) { stage[kind][mode] = without(stage[kind][mode], name); emit(); }
  function stageSingle(kind, name) { name = norm(name); stage[kind] = name ? canon(kind, name.slice(0, MAXLEN)) : null; emit(); }
  function discardStage() { stage = fresh(); emit(); }
  const dirty = () => stagedCount() > 0;

  /* what a staged edit would do, for the review step and the confirmation */
  function review() {
    const S = selSessions(), n = S.length, out = [];
    for (const kind of ORDER) {
      if (!isStaged(kind)) continue;
      const K = KINDS[kind], lines = [];
      if (isMulti(kind)) {
        stage[kind].add.forEach(name => {
          const hit = S.filter(s => !has(s, kind, name)).length;
          lines.push({ text: `Add ${K.one} “${name}”`, eff: hit ? `${plural(hit, 'session')} gain it${hit < n ? `, ${n - hit} already have it` : ''}` : 'No change. All already have it', made: !find(kind, name) });
        });
        stage[kind].remove.forEach(name => {
          const hit = S.filter(s => has(s, kind, name)).length;
          lines.push({ text: `Remove ${K.one} “${name}”`, eff: hit ? `${plural(hit, 'session')} lose it` : 'No change. None of them have it' });
        });
      } else {
        const name = stage[kind], hit = S.filter(s => !has(s, kind, name)).length;
        const had = kind === 'task' ? S.filter(s => s.task && !eq(s.task, name)).length : 0;
        lines.push({ text: `Set ${K.one} to “${name}”`, eff: hit ? `${plural(hit, 'session')} change${had ? ` (replaces the task on ${had})` : ''}${hit < n ? `, ${n - hit} already match` : ''}` : 'No change. All already match', made: !find(kind, name) });
      }
      out.push({ kind, label: isMulti(kind) ? K.plural : K.sing, lines });
    }
    return out;
  }

  /* one transaction: every selected session changes, or none do */
  function apply() {
    const S = selSessions(), n = S.length, rv = review();
    const made = [], before = {};
    ORDER.forEach(k => { before[k] = names[k].filter(e => count(k, e.name) > 0).map(e => e.name); });
    return new Promise(res => setTimeout(() => {
      const ensure = (kind, name) => { if (!find(kind, name)) { names[kind].push({ name, off: 0, manual: false }); made.push({ kind, name }); } };
      for (const kind of ORDER) {
        if (!isStaged(kind)) continue;
        const f = KINDS[kind].field;
        if (isMulti(kind)) {
          stage[kind].add.forEach(name => { ensure(kind, name); S.forEach(s => { if (!has(s, kind, name)) s[f].push(canon(kind, name)); }); });
          stage[kind].remove.forEach(name => S.forEach(s => { s[f] = without(s[f], name); }));
        } else { ensure(kind, stage[kind]); S.forEach(s => { s[f] = canon(kind, stage[kind]); }); }
      }
      const pruned = [];
      ORDER.forEach(k => { names[k] = names[k].filter(e => {
        const drop = !e.manual && before[k].some(b => eq(b, e.name)) && count(k, e.name) === 0;
        if (drop) pruned.push({ kind: k, name: e.name }); return !drop; }); });
      stage = fresh(); selected.clear(); emit();
      res({ sessions: n, review: rv, made, pruned, ids: S.map(s => s.id) });
    }, 700));
  }

  /* ---------- label management: all-or-nothing batch. changes: {op:'add'|'rename'|'delete', kind, name, to} ---------- */
  function validateName(kind, name, self) {
    name = norm(name);
    if (!name) return 'Enter a name.';
    if (name.length > MAXLEN) return `Keep names to ${MAXLEN} characters.`;
    const hit = find(kind, name);
    if (hit && !(self && eq(self, name) && eq(hit.name, self))) return `A ${KINDS[kind].one} named “${hit.name}” already exists. Merging is not supported.`;
    return '';
  }
  function labelBatch(changes) {
    const sim = {}; ORDER.forEach(k => { sim[k] = names[k].map(e => e.name.toLowerCase()); });
    for (const c of changes) {
      const K = KINDS[c.kind], set = sim[c.kind], low = norm(c.name).toLowerCase(), to = norm(c.to || '');
      if (c.op === 'add') {
        if (!norm(c.name)) return { ok: false, error: 'A new name is empty.' };
        if (set.includes(low)) return { ok: false, error: `A ${K.one} named “${norm(c.name)}” already exists.` };
        set.push(low);
      } else if (c.op === 'rename') {
        if (!to) return { ok: false, error: `The new name for “${c.name}” is empty.` };
        const i = set.indexOf(low); if (i < 0) return { ok: false, error: `“${c.name}” no longer exists.` };
        set.splice(i, 1);
        if (set.includes(to.toLowerCase())) return { ok: false, error: `A ${K.one} named “${to}” already exists. Merging is not supported.` };
        set.push(to.toLowerCase());
      } else if (c.op === 'delete') {
        const i = set.indexOf(low); if (i < 0) return { ok: false, error: `“${c.name}” no longer exists.` };
        if (c.kind === 'project' && count('project', c.name) > 0) return { ok: false, error: `Project “${c.name}” is in use by ${plural(count('project', c.name), 'session')}. Move its sessions first.` };
        set.splice(i, 1);
      }
    }
    const sum = { ok: true, added: 0, renamed: 0, deleted: 0, sessions: 0 };
    for (const c of changes) {
      const f = KINDS[c.kind].field, e = find(c.kind, c.name);
      if (c.op === 'add') { names[c.kind].push({ name: norm(c.name), off: 0, manual: true }); sum.added++; }
      else if (c.op === 'rename') {
        const to = norm(c.to); sum.sessions += count(c.kind, c.name); sum.renamed++;
        sessions.forEach(s => { if (Array.isArray(s[f])) s[f] = s[f].map(x => eq(x, c.name) ? to : x); else if (eq(s[f], c.name)) s[f] = to; });
        e.name = to;
      } else {
        sum.sessions += count(c.kind, c.name); sum.deleted++;
        sessions.forEach(s => { if (Array.isArray(s[f])) s[f] = without(s[f], c.name); else if (eq(s[f], c.name)) s[f] = ''; });
        names[c.kind] = names[c.kind].filter(x => x !== e);
      }
    }
    emit(); return sum;
  }

  /* ---------- UI helpers ---------- */
  let toastTimer;
  function toast(msg, sub) {
    let t = document.getElementById('p3-toast');
    if (!t) { t = document.createElement('div'); t.id = 'p3-toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.innerHTML = esc(msg) + (sub ? `<small>${esc(sub)}</small>` : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
  }
  // Small confirm dialog. buttons: [{label, cls, value}], resolves with the clicked value (null on Esc).
  function ask({ title, body, buttons }) {
    return new Promise(res => {
      const d = document.createElement('dialog'); d.setAttribute('aria-labelledby', 'p3-ct');
      d.innerHTML = `<h2 id="p3-ct">${esc(title)}</h2><div>${body}</div><div class="acts">${buttons.map((b, i) => `<button type="button" class="btn ${b.cls === undefined ? 'ghost' : b.cls}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>`;
      document.body.appendChild(d);
      const end = v => { d.close(); d.remove(); res(v); };
      d.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) end(buttons[+b.dataset.i].value); });
      d.addEventListener('cancel', e => { e.preventDefault(); end(null); });
      d.showModal();
      (d.querySelector('.btn:not(.ghost):not(.danger)') || d.querySelector('.btn')).focus();
    });
  }
  const leaveDialog = what => ask({
    title: 'Leave without updating?', body: `<p class="muted" style="margin:0">${what} Leaving now loses them.</p>`,
    buttons: [{ label: 'Discard and leave', cls: 'danger', value: 'leave' }, { label: 'Keep editing', cls: '', value: 'stay' }],
  }).then(v => v === 'leave');
  const reviewHtml = rv => '<ul class="review">' + rv.map(g => g.lines.map(l =>
    `<li><span class="k">${esc(g.label)}: ${esc(l.text)}</span><span class="eff">${esc(l.eff)}</span>${l.made ? `<span class="made">New ${KINDS[g.kind].one}, created on Update</span>` : ''}</li>`).join('')).join('') + '</ul>';

  /* Name input with suggestions. The host gets a .ctl. Choosing or typing a name calls onAdd(name) and nothing else:
     the caller only stages it. opts: kind, multi, values(), exclude(), source(), allowCreate, onAdd, onRemove, placeholder, pillClass */
  function nameInput(host, o) {
    const id = 'ni' + Math.random().toString(36).slice(2, 8);
    host.innerHTML = '';
    const ctl = document.createElement('div'); ctl.className = 'ctl';
    const pills = document.createElement('span'); pills.style.display = 'contents';
    const input = document.createElement('input');
    input.placeholder = o.placeholder || ''; input.autocomplete = 'off'; input.maxLength = MAXLEN;
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-controls', id);
    if (o.label) input.setAttribute('aria-label', o.label);
    const menu = document.createElement('div'); menu.className = 'menu'; menu.id = id; menu.setAttribute('role', 'listbox'); menu.hidden = true;
    ctl.append(pills, input, menu); host.appendChild(ctl);
    let items = [], active = 0, nav = false;
    const K = KINDS[o.kind];
    const taken = () => (o.exclude ? o.exclude() : []).concat(o.values());
    function render() {
      const q = norm(input.value).toLowerCase();
      items = o.source().filter(it => !taken().some(t => eq(t, it.name)) && (!q || it.name.toLowerCase().includes(q)));
      const t = norm(input.value);
      if (o.allowCreate && t && !find(o.kind, t) && !taken().some(x => eq(x, t))) items.push({ name: t, create: true });
      active = Math.min(active, Math.max(items.length - 1, 0));
      menu.innerHTML = items.length ? items.map((it, i) => `<div role="option" data-i="${i}" aria-selected="${i === active}" class="${it.create ? 'create' : ''}">` +
        (it.create ? `<span>Create ${K.one} “${esc(it.name)}”</span><span class="cnt">new</span>` : `<span>${esc(it.name)}</span><span class="cnt">${esc(it.hint || '')}</span>`) + '</div>').join('')
        : `<div class="empty">${o.allowCreate ? 'Type a name to create it.' : 'Nothing to choose.'}</div>`;
    }
    const open = () => { render(); menu.hidden = false; input.setAttribute('aria-expanded', 'true'); };
    const close = () => { menu.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    const add = name => { name = norm(name); if (!name) return; if (!o.allowCreate && !find(o.kind, name)) { input.value = ''; return; } o.onAdd(name); input.value = ''; close(); };
    menu.addEventListener('mousedown', e => e.preventDefault());
    menu.addEventListener('click', e => { const el = e.target.closest('[role=option]'); if (el) add(items[+el.dataset.i].name); });
    input.addEventListener('focus', open);
    input.addEventListener('input', () => { active = 0; nav = false; open(); });
    input.addEventListener('blur', () => { if (norm(input.value)) add(input.value); else close(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (menu.hidden) open(); nav = true; active = Math.min(active + 1, items.length - 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); nav = true; active = Math.max(active - 1, 0); render(); }
      else if (e.key === 'Escape') { if (!menu.hidden) { e.stopPropagation(); close(); } }
      else if (e.key === 'Enter') { e.preventDefault(); const it = items[active]; add(nav && it ? it.name : (norm(input.value) || (it ? it.name : ''))); nav = false; }
      else if (e.key === ',' && o.multi) { e.preventDefault(); add(input.value); }
      else if (e.key === 'Backspace' && !input.value && o.values().length) o.onRemove(o.values()[o.values().length - 1]);
    });
    pills.addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (b) { o.onRemove(b.dataset.n); input.focus(); } });
    ctl.addEventListener('click', e => { if (e.target === ctl) input.focus(); });
    function refresh() {
      const vals = o.values();
      pills.innerHTML = vals.map(n => `<span class="pill ${o.pillClass || ''}${!find(o.kind, n) ? ' new' : ''}">${!find(o.kind, n) ? '<span class="newtag">New</span>' : ''}${esc(n)}<button type="button" data-n="${esc(n)}" aria-label="Unstage ${esc(n)}">×</button></span>`).join('');
      input.hidden = !o.multi && vals.length > 0;
      if (!menu.hidden) render();
    }
    refresh();
    return { refresh, focus: () => input.focus() };
  }

  const sessionPills = s => [
    `<span class="projp">${esc(s.project)}</span>`,
    s.task ? `<span class="taskp">${esc(s.task)}</span>` : '',
    s.taskTypes.map(t => `<span class="typep">${esc(t)}</span>`).join(''),
    s.tags.map(t => `<span class="tagp">${esc(t)}</span>`).join(''),
  ].join('');
  const rating = s => s.rating == null ? '<span class="muted">Not rated</span>' : `${s.rating} of 5`;

  return { KINDS, ORDER, names, sessions, esc, norm, eq, plural, onChange, emit, find, count, list, has,
    selected, selSessions, toggle, selectAll, clearSel,
    getStage, isStaged, stagedKinds, stagedCount, stageAdd, unstage, stageSingle, discardStage, dirty, review, apply,
    validateName, labelBatch, toast, ask, leaveDialog, reviewHtml, nameInput, sessionPills, rating, isMulti };
})();
