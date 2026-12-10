/* PROTOTYPE (throwaway): Phase 5 Turns tab behaviour and stub data. Nothing is read from disk.
   Spec: Sessions_Spec.md 3.2, 7.2, 7.3. Plan: Sessions_Plan.md Phase 5. */
(function () {
  // ---------- stub data builders ----------
  const P = x => ({ t: 'p', x });
  const C = x => ({ t: 'c', x });
  const TH = (x, n) => ({ t: 'th', x, n });
  const SL = (x, o) => ({ t: 'sl', x, o });
  const R = (s, o) => ({ t: 'tool', n: 'Read', s, o });
  const G = (s, o) => ({ t: 'tool', n: 'Grep', s, o });
  const B = (s, o, err) => ({ t: 'tool', n: 'Bash', s, o, err });
  const E = (s, old, nw) => ({ t: 'tool', n: 'Edit', s, o: 'The file ' + s + ' has been updated.', ed: { old, nw } });
  const SK = s => ({ t: 'tool', n: 'Skill', s, o: 'Launching skill: ' + s });
  const CMP = (trigger, a, b) => ({ t: 'cmp', trigger, a, b });
  const SUB = (o) => Object.assign({ t: 'sub' }, o);

  const CB = `export function buildReturnUrl(req) {
  const raw = req.query.returnTo;
  const url = new URL(String(raw), req.origin);
  return url.pathname + url.search;
}

export function readReturnTo(req) {
  return req.session.returnTo;
}

// called from the SSO callback after the IdP redirects back
export function finishLogin(req, res) {
  const target = buildReturnUrl(req);
  res.cookie('sid', req.session.id, { httpOnly: true, sameSite: 'lax' });
  res.redirect(target);
}

export function isExternal(url) {
  return /^https?:\\/\\//.test(url);
}
`;

  const normal = [
    { id: 0, group: true, n: '•', start: '14:05', items: [
      SL('/model opus', 'Set model to Opus.'),
      { t: 'inj', x: 'Project instructions loaded: CLAUDE.md (2.1K tokens), 3 memory files.' },
      { t: 'inj', x: 'Task notification: background index of node_modules finished.' }
    ] },
    { id: 1, n: 1, start: '14:05', dur: '6 min', tok: '420K', cost: '≈ $0.88', skills: ['debugging'], items: [
      P('After the SSO callback users get sent to /undefined and then bounce back to /login. Can you find out why?'),
      C("I'll start with how the callback builds the return URL, since a literal \"undefined\" in the path usually means a missing value was turned into a string."),
      TH('The symptom is the string "undefined" in the path. That comes from String(undefined). Find where returnTo is read in the callback and what sets it before the redirect to the identity provider.', 310),
      SK('debugging'),
      G('returnTo  src/', 'src/auth/callback.ts:12:  const raw = req.query.returnTo;\nsrc/auth/session.ts:31:  req.session.returnTo = req.query.returnTo;\nsrc/routes/login.ts:9:  startLogin(req, res, { returnTo });\nsrc/auth/returnUrl.ts:4:export function readReturnTo(req) {'),
      G('redirect\\(  src/auth', 'src/auth/callback.ts:18:  res.redirect(target);\nsrc/routes/login.ts:14:  res.redirect(idpUrl);'),
      R('src/auth/callback.ts', CB),
      R('src/auth/session.ts', "export function startLogin(req, res, opts) {\n  req.session.returnTo = opts.returnTo;\n  req.session.save();\n}"),
      R('src/routes/login.ts', "router.get('/login', (req, res) => {\n  const returnTo = req.query.next;\n  startLogin(req, res, { returnTo });\n});"),
      R('src/auth/returnUrl.ts', CB),
      C("Found it. `/login` reads `req.query.next` but the callback reads `req.query.returnTo`, which the identity provider never sends back. `String(undefined)` becomes the path `/undefined`, which fails auth and redirects to `/login` again.")
    ] },
    { id: 2, n: 2, start: '14:14', dur: '5 min', tok: '380K', cost: '≈ $0.71', skills: ['debugging'], items: [
      P('ok, where does returnTo get set before the callback? I want to know who calls buildReturnUrl'),
      C("I'll hand the caller search to a subagent and read the middleware myself in the meantime."),
      SUB({ type: 'Explore', desc: 'Find every caller of buildReturnUrl and readReturnTo', model: 'Haiku', cost: '≈ $0.18', tok: '94K', calls: 6, errs: 0, entries: [
        G('buildReturnUrl  .', 'src/auth/callback.ts:15\nsrc/routes/sso.ts:22'),
        G('readReturnTo  .', 'src/middleware/requireAuth.ts:19'),
        R('src/routes/sso.ts', "router.get('/sso/callback', finishLogin);"),
        { t: 'c', x: 'buildReturnUrl is called from callback.ts and sso.ts. readReturnTo is only used in requireAuth.' }
      ] }),
      G('returnTo  src/middleware', 'src/middleware/requireAuth.ts:19:  req.session.returnTo = readReturnTo(req);'),
      R('src/routes/sso.ts', "router.get('/sso/callback', finishLogin);\nrouter.post('/sso/logout', logout);"),
      R('src/middleware/requireAuth.ts', "export function requireAuth(req, res, next) {\n  if (req.session.user) return next();\n  req.session.returnTo = req.originalUrl;\n  res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));\n}"),
      R('test/auth.test.ts', "describe('auth', () => {\n  it('redirects anonymous users to login', ...)\n});"),
      C("`requireAuth` sends `?next=`, `/login` stores it in the session, but the callback reads the query instead of the session. Only the session value survives the round trip to the identity provider.")
    ] },
    { id: 3, n: 3, start: '14:22', dur: '7 min', tok: '310K', cost: '≈ $0.74', skills: ['test-driven-development'], items: [
      P('Before changing anything, reproduce it with a failing test.'),
      SK('test-driven-development'),
      R('test/helpers/sso.ts', "export function fakeCallback(query = {}) {\n  return request(app).get('/sso/callback').query(query);\n}"),
      E('test/auth/callback.test.ts', "describe('callback', () => {", "describe('callback', () => {\n  it('returns the user to the page they asked for', async () => {\n    const res = await fakeCallback({ code: 'abc' }).set('Cookie', sessionWith({ returnTo: '/billing' }));\n    expect(res.headers.location).toBe('/billing');\n  });\n"),
      B('npm test -- callback', 'FAIL test/auth/callback.test.ts\n  ✕ returns the user to the page they asked for (14 ms)\n\n    Expected: "/billing"\n    Received: "/undefined"\n\nTests: 1 failed, 4 passed, 5 total\nnpm ERR! Test failed.  Exit code 1', true),
      B('npx tsc --noEmit', 'No type errors.'),
      C('The new test fails with `/undefined`, which matches the bug report.')
    ] },
    { id: 4, n: 4, start: '14:33', dur: '9 min', tok: '450K', cost: '≈ $1.12', skills: [], items: [
      P('Now fix it. Keep the existing cookie behaviour.'),
      R('src/auth/callback.ts', CB),
      R('src/auth/returnUrl.ts', CB),
      E('src/auth/returnUrl.ts', "const raw = req.query.returnTo;\n  const url = new URL(String(raw), req.origin);", "const raw = req.session.returnTo ?? '/';\n  const url = new URL(raw, req.origin);"),
      E('src/auth/returnUrl.ts', "return url.pathname + url.search;", "return url.pathname + url.search + url.hash;"),
      E('src/auth/callback.ts', "const target = buildReturnUrl(req);", "const target = buildReturnUrl(req);\n  delete req.session.returnTo;"),
      B('npm test -- callback', 'PASS test/auth/callback.test.ts\n  ✓ returns the user to the page they asked for (11 ms)\n\nTests: 5 passed, 5 total'),
      B('npx tsc --noEmit', 'No type errors.'),
      C('The callback now reads `returnTo` from the session and clears it after use. The cookie options are unchanged.')
    ] },
    { id: 5, n: 5, start: '14:46', dur: '8 min', tok: '520K', cost: '≈ $1.31', skills: [], comp: true, items: [
      P('tests still fail on the staging redirect case'),
      G('STAGING_ORIGIN  .', 'config/env.ts:8:  export const STAGING_ORIGIN = process.env.STAGING_ORIGIN;'),
      R('config/env.ts', "export const STAGING_ORIGIN = process.env.STAGING_ORIGIN;\nexport const APP_ORIGIN = process.env.APP_ORIGIN ?? 'http://localhost:3000';"),
      CMP('auto', '168K', '22K'),
      R('src/auth/returnUrl.ts', "export function buildReturnUrl(req) {\n  const raw = req.session.returnTo ?? '/';\n  const url = new URL(raw, req.origin);\n  return url.pathname + url.search + url.hash;\n}"),
      E('src/auth/returnUrl.ts', "const url = new URL(raw, req.origin);", "const url = new URL(raw, STAGING_ORIGIN ?? req.origin);"),
      E('src/auth/returnUrl.ts', "const url = new URL(raw, STAGING_ORIGIN ?? req.origin);", "const url = new URL(raw, req.origin);\n  if (isExternal(raw)) return '/';"),
      B('npm test', 'FAIL test/auth/staging.test.ts\n  ✕ keeps the staging path (9 ms)\n\n    Expected: "/billing/invoices"\n    Received: "/"\n\nTests: 1 failed, 11 passed, 12 total', true),
      B('npm test -- staging', 'PASS test/auth/staging.test.ts\n  ✓ keeps the staging path (8 ms)'),
      TH('Rewriting to "/" for every external-looking URL also drops staging absolute URLs. The check has to compare against our own origins.', 240),
      C('The staging case still fails because my guard treats our own staging origin as external. I will look at that guard again.')
    ] },
    { id: 6, n: 6, start: '15:00', dur: '5 min', tok: '260K', cost: '≈ $0.62', skills: [], items: [
      P("No, that's not what I meant. Only strip the origin when it's external."),
      R('src/auth/returnUrl.ts', "export function buildReturnUrl(req) {\n  const raw = req.session.returnTo ?? '/';\n  const url = new URL(raw, req.origin);\n  if (isExternal(raw)) return '/';\n  return url.pathname + url.search + url.hash;\n}"),
      E('src/auth/returnUrl.ts', "if (isExternal(raw)) return '/';", "if (!isOwnOrigin(url.origin)) return '/';"),
      E('src/auth/returnUrl.ts', "export function buildReturnUrl", "const OWN = new Set([APP_ORIGIN, STAGING_ORIGIN]);\nconst isOwnOrigin = o => OWN.has(o);\n\nexport function buildReturnUrl"),
      B('npm test -- auth', 'PASS test/auth/callback.test.ts\nPASS test/auth/staging.test.ts\n\nTests: 12 passed, 12 total'),
      C('Understood. External origins now go to `/`, while our own app and staging origins keep their path.')
    ] },
    { id: 7, n: 7, start: '15:08', dur: '4 min', tok: '170K', cost: '≈ $0.48', skills: [], items: [
      P('Run the whole suite and lint too.'),
      SL('/context', 'Context: 61K of 200K tokens used (30%).'),
      SUB({ type: 'general-purpose', desc: 'Run the full test suite and summarise any failures', model: 'Haiku', cost: '≈ $0.09', tok: '41K', calls: 3, errs: 0, entries: [
        B('npm test', 'Test Suites: 14 passed, 14 total\nTests: 96 passed, 96 total'),
        { t: 'c', x: 'All 96 tests pass. No flaky tests seen.' }
      ] }),
      B('npm test', 'Test Suites: 14 passed, 14 total\nTests: 96 passed, 96 total'),
      B('npm run lint', 'Checked 212 files. No problems found.'),
      B('npx tsc --noEmit', 'No type errors.'),
      C('Tests, lint and type-check all pass.')
    ] },
    { id: 8, n: 8, start: '15:13', dur: '4 min', tok: '120K', cost: '≈ $0.34', skills: [], items: [
      P('Looks good. Commit this with a changelog entry.'),
      R('CHANGELOG.md', '## Unreleased\n\n- Add dark mode to settings'),
      E('CHANGELOG.md', '## Unreleased\n', '## Unreleased\n\n- Fix SSO callback redirecting to /undefined by reading the return path from the session'),
      B('git commit -am "Fix SSO callback return path"', '[fix/login-redirect 4be91c2] Fix SSO callback return path\n 4 files changed, 31 insertions(+), 9 deletions(-)'),
      C('Committed as 4be91c2.')
    ] }
  ];

  // ---------- long-session synthetic data ----------
  const PROMPTS = ['Add a loading state to the invoice table', 'why is this test flaky?', 'rename getUser to loadUser everywhere', 'No, keep the old name for the public API', 'Now update the docs for the new flag', 'Check the migration is reversible', 'stop, revert that last change', 'Summarise what changed since the last commit', 'Add retries with backoff to the webhook sender', 'Can you split this file in two?'];
  const TOOLS = ['Read', 'Bash', 'Edit', 'Grep'];
  function longTurns() {
    let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const out = [{ id: 0, group: true, n: '•', start: '09:00', items: [SL('/model opus', 'Set model to Opus.'), { t: 'inj', x: 'Project instructions loaded: CLAUDE.md.' }] }];
    let min = 9 * 60;
    for (let i = 1; i <= 620; i++) {
      const tools = {}; let calls = 0;
      const k = 1 + Math.floor(rnd() * 6);
      for (let j = 0; j < k; j++) { const t = TOOLS[Math.floor(rnd() * 4)]; tools[t] = (tools[t] || 0) + 1; calls++; }
      const errs = rnd() < .12 ? 1 : 0;
      const d = 1 + Math.floor(rnd() * 8);
      const t = { id: i, n: i, start: String(Math.floor(min / 60) % 24).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'), dur: d + ' min', tok: (40 + Math.floor(rnd() * 400)) + 'K', cost: '≈ $' + (0.1 + rnd() * 1.1).toFixed(2), skills: rnd() < .12 ? ['debugging'] : [], sub: rnd() < .09, comp: i % 97 === 0, gen: { tools, errs, i, p: PROMPTS[Math.floor(rnd() * PROMPTS.length)] + ' (step ' + i + ')' } };
      min += d + 1 + Math.floor(rnd() * 3);
      out.push(t);
    }
    return out;
  }
  function genItems(t) {
    const g = t.gen, items = [P(g.p), C('Working on step ' + g.i + '. I will read the relevant files first.')];
    let errLeft = g.errs;
    Object.keys(g.tools).forEach(n => { for (let j = 0; j < g.tools[n]; j++) {
      if (n === 'Edit') items.push(E('src/module' + (g.i % 40) + '.ts', 'const a = 1;', 'const a = 2;'));
      else if (n === 'Bash') { const e = errLeft-- > 0; items.push(B('npm test -- module' + (g.i % 40), e ? 'FAIL 1 test failed\nExit code 1' : 'PASS all tests', e)); }
      else if (n === 'Grep') items.push(G('handler  src/', 'src/module' + (g.i % 40) + '.ts:12'));
      else items.push(R('src/module' + (g.i % 40) + '.ts', 'export const a = 1;'));
    } });
    if (t.sub) items.splice(2, 0, SUB({ type: 'Explore', desc: 'Locate usages for step ' + g.i, model: 'Haiku', cost: '≈ $0.07', tok: '30K', calls: 3, errs: 0, entries: [G('usage  .', 'src/a.ts:3'), C('Three usages found.')] }));
    if (t.comp) items.splice(2, 0, CMP('auto', '171K', '24K'));
    items.push(C('Done with step ' + g.i + '.'));
    return items;
  }
  function prep(list) {
    list.forEach(t => {
      if (t.group) { t.tools = {}; t.calls = 0; t.errs = 0; t.sub = false; t.comp = false; t.slash = true; return; }
      const items = t.items || (t.items = genItems(t));
      t.tools = {}; t.calls = 0; t.errs = 0;
      items.forEach(it => { if (it.t === 'tool') { t.tools[it.n] = (t.tools[it.n] || 0) + 1; t.calls++; if (it.err) t.errs++; } if (it.t === 'sub') t.sub = true; if (it.t === 'cmp') t.comp = true; if (it.t === 'sl') t.slash = true; });
      t.gen && delete t.gen;
    });
    return list;
  }
  // long turns build their items lazily to keep load fast; here they are tiny, so build eagerly.
  const DATA = { normal: prep(normal), long: prep(longTurns()) };

  // ---------- state ----------
  const S = { mode: 'normal', missing: false, start: true, f: { prompts: false, slash: false, tools: false, errors: false, sub: false, comp: false }, picked: new Set(), q: '', cur: 0, open: new Set(), loaded: 100, loading: false };
  const H = {}; // measured heights by turn id
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rx = () => S.q.trim().length ? new RegExp(S.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null;
  let curMarked = false;
  function hl(s, turnId) {
    const e = esc(s), r = rx();
    if (!r || S.missing) return e;
    return e.replace(new RegExp(esc(S.q.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => {
      const isCur = !curMarked && matches()[S.cur] === turnId; if (isCur) curMarked = true;
      return '<mark' + (isCur ? ' class="cur"' : '') + '>' + m + '</mark>';
    });
  }

  // ---------- filtering ----------
  function all() { const l = DATA[S.mode]; const lim = S.mode === 'long' ? S.loaded + 1 : l.length; return l.slice(0, lim).filter(t => !(t.group && (!S.start || S.missing))); }
  function keep(t) {
    const f = S.f;
    if (f.prompts && t.group) return false;
    if (f.slash && !t.slash) return false;
    if (f.tools && (S.picked.size ? ![...S.picked].some(n => t.tools[n]) : !t.calls)) return false;
    if (f.errors && !t.errs) return false;
    if (f.sub && !t.sub) return false;
    if (f.comp && !t.comp) return false;
    return true;
  }
  const rows = () => all().filter(keep);
  function textOf(t) { return t.items.map(it => [it.x, it.s, it.o, it.desc, it.ed && it.ed.old, it.ed && it.ed.nw, it.entries && it.entries.map(e => [e.x, e.s, e.o].join(' ')).join(' ')].filter(Boolean).join(' ')).join(' '); }
  let mcache = null;
  function matches() {
    const key = S.q + '|' + S.mode + '|' + S.loaded + '|' + S.missing + '|' + JSON.stringify(S.f) + [...S.picked] + S.start;
    if (mcache && mcache.key === key) return mcache.ids;
    const q = S.q.trim().toLowerCase();
    const ids = (!q || S.missing) ? [] : rows().filter(t => textOf(t).toLowerCase().includes(q)).map(t => t.id);
    mcache = { key, ids }; return ids;
  }
  function occurrences(t) { const q = S.q.trim().toLowerCase(); return textOf(t).toLowerCase().split(q).length - 1; }

  // ---------- rendering ----------
  function toolHtml(it, id, nested) {
    const lines = String(it.o || '').split('\n'); const key = id + ':' + it.s + (nested ? 'n' : '');
    const long = lines.length > 6 && !S.expTool[key];
    const outTxt = long ? lines.slice(0, 6).join('\n') : lines.join('\n');
    let body = '';
    if (it.ed) body += '<div class="code-l">old_string</div><pre class="code old">' + hl(it.ed.old, id) + '</pre><div class="code-l">new_string</div><pre class="code new">' + hl(it.ed.nw, id) + '</pre>';
    body += '<div class="code-l">' + (it.err ? 'Result (error)' : 'Result') + '</div><pre class="code">' + hl(outTxt, id) + '</pre>';
    if (long) body += '<button class="more" type="button" data-more="' + esc(key) + '">Show ' + (lines.length - 6) + ' more lines</button>';
    return '<div class="tool' + (it.err ? ' err' : '') + '"><div class="tool-h"><span class="nm">' + it.n + '</span><span class="sm">' + hl(it.s, id) + '</span><span class="st">' + (it.err ? '✕ Error' : '✓ OK') + '</span></div>' + body + '</div>';
  }
  function entryHtml(it, id, nested) {
    switch (it.t) {
      case 'p': return '<div class="en user"><div class="who">You</div>' + hl(it.x, id) + '</div>';
      case 'c': return '<div class="en claude"><div class="who">Claude</div><p>' + hl(it.x, id) + '</p></div>';
      case 'th': return '<details class="en think"><summary>Thinking · ' + it.n + ' tokens</summary><p>' + hl(it.x, id) + '</p></details>';
      case 'sl': return '<div class="en slash"><span class="cmd">' + hl(it.x, id) + '</span> <span class="small muted">slash command · not a prompt</span><div class="out">' + hl(it.o, id) + '</div></div>';
      case 'inj': return '<div class="en inj"><div class="who">Injected context · not a prompt</div>' + hl(it.x, id) + '</div>';
      case 'cmp': return '<div class="en cmp">⟲ Context compacted <span>(' + it.trigger + ') · ' + it.a + ' → ' + it.b + ' tokens</span></div>';
      case 'tool': return toolHtml(it, id, nested);
      case 'sub': {
        const k = 'sub:' + id + ':' + it.desc, open = S.expTool[k];
        return '<div class="subrun"><div class="h"><span class="ty">Subagent · ' + esc(it.type) + '</span><span>' + hl(it.desc, id) + '</span></div>' +
          '<div class="st"><span>' + it.model + '</span><span>' + it.cost + ' <span class="cert estimated">Estimated</span></span><span>' + it.tok + ' tokens</span><span>' + it.calls + ' tool calls</span><span' + (it.errs ? ' class="err" style="color:var(--rough);font-weight:600"' : '') + '>' + it.errs + ' errors</span></div>' +
          '<button class="btn link" type="button" data-more="' + esc(k) + '" style="padding-left:0">' + (open ? 'Hide' : 'View') + ' entries (' + it.entries.length + ')</button>' +
          '<div class="ent"' + (open ? '' : ' hidden') + '>' + it.entries.map(e => entryHtml(e, id, true)).join('') + '</div></div>';
      }
    }
    return '';
  }
  function metaHtml(t) {
    const m = [];
    m.push('<span>' + t.start + (t.dur ? ' · ' + t.dur : '') + '</span>');
    if (!t.group) {
      m.push('<span>' + t.tok + ' tokens</span>');
      m.push('<span>' + t.cost + ' <span class="cert estimated">Estimated</span></span>');
      m.push('<span>' + t.calls + ' tool call' + (t.calls === 1 ? '' : 's') + '</span>');
      if (t.errs) m.push('<span class="err">' + t.errs + ' errored</span>');
      (t.skills || []).forEach(s => m.push('<span class="skill">' + s + '</span>'));
      if (t.comp) m.push('<span class="mk comp">⟲ Compaction</span>');
      if (t.sub) m.push('<span class="mk sub">⑂ Subagent</span>');
    } else m.push('<span>' + t.items.length + ' entries before your first prompt</span>');
    return m.join('');
  }
  function bodyHtml(t) {
    if (S.missing) {
      const tl = Object.keys(t.tools).map(n => '<span><b>' + t.tools[n] + '</b> ' + n + '</span>').join('');
      return '<div class="note">Message text is unavailable for this turn: Claude’s file for this session was not found.</div>' +
        '<div class="fact"><span><b>Stored figures</b></span><span>' + t.tok + ' tokens</span><span>' + t.cost + '</span><span>' + t.calls + ' tool calls</span><span>' + t.errs + ' errored</span>' + (t.sub ? '<span>1+ subagent run</span>' : '') + (t.comp ? '<span>compaction</span>' : '') + '</div>' +
        (tl ? '<div class="fact"><span><b>Tools</b></span>' + tl + '</div>' : '');
    }
    return t.items.map(it => entryHtml(it, t.id, false)).join('');
  }
  function rowHtml(t) {
    const open = S.open.has(t.id), prev = t.items && t.items.find(i => i.t === 'p');
    const pv = S.missing ? '<span class="tn-prev na">Prompt text unavailable</span>' : t.group ? '<span class="tn-prev">Session start</span>' : '<span class="tn-prev">' + hl(prev ? prev.x : '', t.id) + '</span>';
    return '<div class="tn-item" data-id="' + t.id + '"><article class="tn-turn' + (open ? ' open' : '') + (t.errs ? ' has-err' : '') + (t.group ? ' group' : '') + '">' +
      '<button class="tn-head" type="button" aria-expanded="' + open + '" data-toggle="' + t.id + '"><span class="tn-num">' + (t.group ? '•' : '#' + t.n) + '</span><span>' + pv + '<span class="tn-meta">' + metaHtml(t) + '</span></span><span class="tn-chev" aria-hidden="true">▸</span></button>' +
      (open ? '<div class="tn-body">' + bodyHtml(t) + '</div>' : '') + '</article></div>';
  }

  // ---------- virtual list (variable heights, measured) ----------
  const DEF = 72;
  let list = [], offs = [], total = 0, lastRange = '';
  function layout() { list = rows(); offs = []; let y = 0; list.forEach(t => { offs.push(y); y += (H[t.id] || DEF); }); total = y; $('tn-spacer').style.height = total + 'px'; }
  function paint(force) {
    const sc = $('tn-scroll'), top = sc.scrollTop, bot = top + sc.clientHeight;
    let a = 0; while (a < list.length - 1 && offs[a + 1] < top) a++;
    let b = a; while (b < list.length && offs[b] < bot) b++;
    a = Math.max(0, a - 3); b = Math.min(list.length, b + 3);
    const key = a + '-' + b + '|' + force;
    $('tn-empty').hidden = list.length > 0;
    if (!force && key === lastRange) return;
    lastRange = key; curMarked = false;
    const win = $('tn-win'); win.style.top = (offs[a] || 0) + 'px';
    win.innerHTML = list.slice(a, b).map(rowHtml).join('');
    let changed = false;
    win.querySelectorAll('.tn-item').forEach(el => { const id = +el.dataset.id, h = el.offsetHeight; if (H[id] !== h) { H[id] = h; changed = true; } });
    if (changed) { layout(); win.style.top = (offs[a] || 0) + 'px'; }
    $('tn-rendered').textContent = (b - a) + ' rows in the DOM';
  }
  function render(keepScroll) {
    layout(); lastRange = ''; paint(Math.random());
    status(); updateFind();
    const sc = $('tn-scroll'); if (!keepScroll) sc.scrollTop = sc.scrollTop;
  }
  function status() {
    const n = list.length, m = all().length;
    const filtered = Object.values(S.f).some(Boolean);
    $('tn-count').textContent = filtered ? 'Showing ' + n + ' of ' + m : m + ' ' + (m === 1 ? 'turn' : 'turns');
    const more = S.mode === 'long' && S.loaded < 620;
    $('tn-load').innerHTML = S.mode === 'long' ? (S.loading ? 'Loading more turns…' : 'Loaded ' + Math.min(S.loaded, 620) + ' of 620 turns' + (more ? ' · <button class="btn link" type="button" id="tn-loadmore">Load more</button>' : '')) : '';
  }
  function updateFind() {
    const ids = matches(), q = S.q.trim();
    $('tn-fcount').textContent = !q ? '' : S.missing ? '' : ids.length ? (S.cur + 1) + ' of ' + ids.length + ' turns' : 'No matches';
  }
  function goto(i) {
    const ids = matches(); if (!ids.length) return;
    S.cur = (i + ids.length) % ids.length; S.open.add(ids[S.cur]);
    layout(); lastRange = ''; paint(Math.random());
    const idx = list.findIndex(t => t.id === ids[S.cur]);
    if (idx >= 0) $('tn-scroll').scrollTop = Math.max(0, offs[idx] - 8);
    lastRange = ''; paint(Math.random()); updateFind();
  }

  // ---------- wiring ----------
  S.expTool = {};
  function setNotice() {
    $('tn-notice').innerHTML = S.missing ? '<div class="note"><b>Message text is unavailable.</b> Claude Code’s file for this session was not found at its stored location. It may have been deleted or moved, for example by Claude Code’s own cleanup. Turn rows are built from figures Cognivo stored, and the labels above are unaffected.</div>' : '';
    const dis = S.missing;
    $('f-slash').disabled = dis; $('f-slash').title = dis ? 'Needs message text, which is unavailable' : '';
    $('tn-q').disabled = dis; $('tn-q').placeholder = dis ? 'Find unavailable' : 'Find in this session';
    $('tn-prev-btn').disabled = $('tn-next-btn').disabled = dis;
    if (dis) { S.q = ''; $('tn-q').value = ''; }
    if (dis && S.f.slash) { S.f.slash = false; syncChips(); }
  }
  function syncChips() {
    const f = S.f;
    [['prompts', 'f-prompts'], ['slash', 'f-slash'], ['tools', 'f-tools'], ['errors', 'f-errors'], ['sub', 'f-sub'], ['comp', 'f-comp']].forEach(([k, id]) => $(id).setAttribute('aria-pressed', f[k]));
    $('f-all').setAttribute('aria-pressed', !Object.values(f).some(Boolean));
  }
  function setScroll(top) { $('tn-scroll').scrollTop = top; }
  function onScroll() {
    paint(false);
    const sc = $('tn-scroll');
    if (S.mode === 'long' && S.loaded < 620 && !S.loading && sc.scrollTop + sc.clientHeight > total - 300) loadMore();
  }
  function loadMore() {
    if (S.loading || S.loaded >= 620) return;
    S.loading = true; status();
    setTimeout(() => { S.loaded = Math.min(620, S.loaded + 100); S.loading = false; render(true); }, 450);
  }
  function init() {
    $('tn-scroll').addEventListener('scroll', onScroll);
    $('tn-scroll').addEventListener('click', e => {
      const t = e.target.closest('[data-toggle]');
      if (t) { const id = +t.dataset.toggle; S.open.has(id) ? S.open.delete(id) : S.open.add(id); lastRange = ''; layout(); paint(Math.random()); layout(); paint(Math.random()); return; }
      const m = e.target.closest('[data-more]');
      if (m) { const k = m.dataset.more; S.expTool[k] = !S.expTool[k]; lastRange = ''; paint(Math.random()); layout(); paint(Math.random()); }
    });
    $('tn-load').addEventListener('click', e => { if (e.target.id === 'tn-loadmore') loadMore(); });
    const toggle = (k) => { S.f[k] = !S.f[k]; syncChips(); S.cur = 0; render(); };
    $('f-all').onclick = () => { Object.keys(S.f).forEach(k => S.f[k] = false); S.picked.clear(); syncChips(); $('tn-pick').hidden = true; syncPick(); render(); };
    $('f-prompts').onclick = () => toggle('prompts'); $('f-slash').onclick = () => toggle('slash');
    $('f-errors').onclick = () => toggle('errors'); $('f-sub').onclick = () => toggle('sub'); $('f-comp').onclick = () => toggle('comp');
    $('f-tools').onclick = () => { S.f.tools = !S.f.tools; $('tn-pick').hidden = !S.f.tools; if (!S.f.tools) S.picked.clear(); syncPick(); syncChips(); S.cur = 0; render(); };
    function syncPick() {
      const names = {}; all().forEach(t => Object.keys(t.tools).forEach(n => names[n] = (names[n] || 0) + t.tools[n]));
      $('tn-pick').innerHTML = '<div class="small muted" style="padding:2px 8px 6px">Turns that used any of:</div>' + Object.keys(names).sort().map(n => '<label><span><input type="checkbox" value="' + n + '"' + (S.picked.has(n) ? ' checked' : '') + '> ' + n + '</span><span class="cnt">' + names[n] + '</span></label>').join('');
    }
    $('tn-pick').addEventListener('change', e => { e.target.checked ? S.picked.add(e.target.value) : S.picked.delete(e.target.value); S.cur = 0; render(); });
    $('f-tools').addEventListener('dblclick', () => { $('tn-pick').hidden = !$('tn-pick').hidden; });
    $('f-tools').addEventListener('click', () => { if (S.f.tools) syncPick(); });
    let tm; $('tn-q').addEventListener('input', e => { clearTimeout(tm); tm = setTimeout(() => { S.q = e.target.value; S.cur = 0; mcache = null; render(); if (matches().length) goto(0); }, 120); });
    $('tn-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); goto(S.cur + (e.shiftKey ? -1 : 1)); } if (e.key === 'Escape') { e.target.value = ''; S.q = ''; mcache = null; render(); } });
    $('tn-next-btn').onclick = () => goto(S.cur + 1); $('tn-prev-btn').onclick = () => goto(S.cur - 1);
    document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
      S.mode = b.dataset.mode; S.loaded = 100; S.open.clear(); S.picked.clear(); S.f.tools && (S.f.tools = false); $('tn-pick').hidden = true;
      Object.keys(H).forEach(k => delete H[k]); mcache = null; S.cur = 0; syncChips();
      document.querySelectorAll('[data-mode]').forEach(o => o.setAttribute('aria-pressed', o === b));
      $('tn-scroll').scrollTop = 0; render();
    });
    $('d-missing').onchange = e => { S.missing = e.target.checked; Object.keys(H).forEach(k => delete H[k]); mcache = null; setNotice(); render(); };
    $('d-start').onchange = e => { S.start = e.target.checked; mcache = null; render(); };
    setNotice(); syncChips(); render();
  }
  // The Turns panel is hidden until its tab is chosen, so measure after it is shown.
  window.TN = { init, refresh: () => { Object.keys(H).forEach(k => delete H[k]); render(); } };
})();
