// Decode Talk, the one screen. It never holds a line open to the server: it asks "what is new since number v?" and draws the
// answer. A lost connection, a locked phone or a reload cost nothing, because everything stands on the server until 24 hours pass.
(() => {
  'use strict';
  const T = window.DT_STRINGS;
  const API = String(window.DECODE_TALK_API || '/api/decode-talk').replace(/\/$/, '');
  const KEY = 'dt.talk.1';
  const $ = (id) => document.getElementById(id);
  const fill = (s, v) => String(s).replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] == null ? '' : v[k]));
  const el = (tag, cls, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat()) if (k != null && k !== false && k !== '') e.append(k);
    return e;
  };
  const btn = (cls, text, onclick) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onclick); return b; };
  const link = (href, text) => { const a = el('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; };

  // -- what this device keeps: the key to the conversation and the words not sent yet. Nothing else. -------------
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) { return {}; } },
    set(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (_) { /* private window: the page still works until it closes */ } },
  };
  let me = store.get();                       // { id, token, door, draft, unsent: { text, picked, hard, cid } }
  const keep = (o) => { me = { ...me, ...o }; store.set(me); };

  const DOORS = ['situation', 'world', 'science'];
  const asked = new URLSearchParams(location.search);
  if (!me.id) me.door = DOORS.includes(asked.get('door')) ? asked.get('door') : me.door || 'situation';

  let v = 0, view = null, items = new Map(), wantOptions = '', noOptions = '', notice = '', restarting = false, paying = false, opened = null;

  // -- the server ------------------------------------------------------------------------------------------------
  async function call(path, body, ms = 12000) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try {
      const r = await fetch(API + path, {
        method: body ? 'POST' : 'GET', signal: stop.signal, cache: 'no-store',
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(me.token ? { authorization: 'Bearer ' + me.token } : {}) },
        body: body && JSON.stringify(body),
      });
      const o = await r.json();
      return { ...o, code: r.status };
    } finally { clearTimeout(timer); }
  }

  let timer = 0, asking = null, misses = 0, last = 0;
  function plan(ms) { clearTimeout(timer); timer = setTimeout(look, ms); }
  // One look at a time. A look that hangs is dropped after 6 seconds and started again.
  async function look() {
    clearTimeout(timer);
    if (!me.id) return;
    const mine = asking = {};
    last = Date.now();
    let r;
    try { r = await call('/talk/' + me.id + '/view?after=' + v, null, 6000); } catch (_) { r = null; }
    if (asking !== mine || !me.id) return;
    if (!r || r.code >= 500) {
      misses++;
      if (misses === 2) draw();
      return plan(Math.min(5000, 700 * misses));
    }
    const back = misses >= 2;
    misses = 0;
    if (r.code === 404 || r.code === 401) { forget(); notice = T.chat.expired; return draw(); }
    if (!r.ok) return plan(3000);
    const fresh = r.v !== v || !view || view.status !== r.status || view.busy !== r.busy;
    v = r.v;
    r.skew = r.now - Date.now();
    for (const it of r.items) items.set(it.id, it);
    view = r;
    if (fresh || back) draw();
    if (me.unsent) return send(me.unsent);
    if (r.busy) plan(document.hidden ? 4000 : 650);
  }
  // The phone comes back, the line comes back, the page comes back out of the browser's memory: look at once.
  const wake = () => { if (document.hidden) return; if (me.id) { misses = Math.min(misses, 1); look(); } else if (me.unsent) send(me.unsent); };
  document.addEventListener('visibilitychange', wake);
  for (const e of ['online', 'pageshow', 'focus']) window.addEventListener(e, wake);
  setInterval(() => { if (me.id && !document.hidden && (!view || view.busy || misses) && Date.now() - last > 12000) look(); }, 3000);

  let sending = false;
  async function send(m) {
    if (sending) return;
    sending = true;
    keep({ unsent: m });
    draw();
    let r = null;
    try {
      if (!me.id) r = await call('/talk', { adult: true, agree: true, door: me.door, text: m.text, hard: m.hard }, 20000);
      else r = await call('/talk/' + me.id + '/say', m, 20000);
    } catch (_) { /* no answer: kept, and sent again */ }
    sending = false;
    if (!r || (r.code >= 500 && !r.error)) {
      misses = Math.max(misses, 2);
      draw();
      setTimeout(() => { if (me.unsent) { if (me.id) look(); else send(me.unsent); } }, 3000);
      return;
    }
    misses = 0;
    if (!r.ok) {
      keep({ unsent: null, draft: m.picked ? me.draft : m.text });
      if (r.code === 404 || r.code === 401) { forget(); notice = T.chat.expired; }
      else if (r.code === 429 || r.full) notice = r.resetsAt ? fill(T.error.full_today_at, { time: clock(Date.parse(r.resetsAt)) }) : T.error.full_today;
      else notice = r.code === 409 ? '' : T.error.failed;
      draw();
      if (me.id) look();
      return;
    }
    keep({ ...(r.token ? { id: r.id, token: r.token } : {}), unsent: null, draft: m.picked ? me.draft : '' });
    wantOptions = '';
    notice = '';
    look();
  }
  const say = (text, how = {}) => {
    const words = String(text || '').trim();
    if (!words && !how.hard && !how.facts) return;
    if (words.length > 20000) { notice = T.error.too_long; draw(); return; }
    stopMic();
    send({ text: words, picked: Boolean(how.picked), hard: Boolean(how.hard), ...(how.facts ? { facts: how.facts, list: how.list } : {}), cid: Math.random().toString(36).slice(2) + Date.now().toString(36) });
  };

  function forget() {
    me = { door: me.door };
    store.set(me);
    v = 0; view = null; items = new Map(); drawn.clear(); asking = null; followed = ''; clearTimeout(timer);
    $('thread').replaceChildren();
  }

  async function pay() {
    if (paying) return;
    paying = true;
    draw();
    let r = null;
    try { r = await call('/talk/' + me.id + '/pay', {}, 20000); } catch (_) { /* below */ }
    if (r && r.ok && r.checkoutUrl) { location.href = r.checkoutUrl; return; }
    paying = false;
    if (!r || !r.ok) notice = r && r.error === 'paid' ? '' : T.error.pay_failed;
    draw();
    look();
  }
  async function again() { notice = ''; try { await call('/talk/' + me.id + '/again', {}); } catch (_) { /* the look says how it is */ } look(); }

  // -- the microphone ----------------------------------------------------------------------------------------------
  const Rec = window.isSecureContext && (window.SpeechRecognition || window.webkitSpeechRecognition);   // on a plain http address the browser refuses the microphone
  let mic = null, micNote = '';
  function stopMic() { if (mic) { const m = mic; mic = null; micNote = ''; try { m.stop(); } catch (_) { /* gone */ } } }
  function startMic() {
    const box = $('box');
    if (!Rec) { micNote = T.chat.mic_none; drawDock(); return; }
    const start = box.value ? box.value.trim() + ' ' : '';
    const m = new Rec();
    m.lang = navigator.language || 'en-US';
    m.continuous = true;
    m.interimResults = true;
    m.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      const b = $('box');
      if (b && mic === m) { b.value = start + text; grow(b); keep({ draft: b.value }); }
    };
    m.onerror = (e) => { mic = null; micNote = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? T.chat.mic_off : ''; drawDock(); };
    m.onend = () => { if (mic === m) { mic = null; micNote = ''; drawDock(); } };
    mic = m;
    micNote = T.chat.mic_on;
    try { m.start(); } catch (_) { mic = null; micNote = ''; }
    drawDock();
  }

  // -- drawing -------------------------------------------------------------------------------------------------------
  // Every block has a key and the data it was made from. Only a block whose data changed is made again, so an open box stays open.
  const drawn = new Map();
  function place(parent, list) {
    const want = [];
    for (const [key, src, make] of list) {
      const old = drawn.get(key);
      const sig = JSON.stringify(src);
      if (old && old.sig === sig) { want.push(old.node); continue; }
      const node = make();
      node.dataset.key = key;
      if (old) {
        const was = old.node.querySelectorAll('details'), now = node.querySelectorAll('details');
        was.forEach((d, i) => { if (d.open && now[i]) now[i].open = true; });
        const a = old.node.querySelector('.dt-studies'), b = node.querySelector('.dt-studies');
        if (a && b && a.scrollTop) requestAnimationFrame(() => { b.scrollTop = a.dataset.top || 0; });
      } else node.classList.add('dt-new');
      drawn.set(key, { sig, node });
      want.push(node);
    }
    let at = parent.firstChild;
    for (const n of want) { if (n === at) at = at.nextSibling; else parent.insertBefore(n, at); }
    while (at) { const next = at.nextSibling; at.remove(); at = next; }
  }

  const names = (a) => { const l = String(a || '').split(/[,;]\s*/).filter(Boolean); return l.length > 3 ? l.slice(0, 3).join(', ') + ', et al.' : l.join(', '); };
  const dot = (s) => (/[.?!]$/.test(s) ? s : s + '.');
  const cite = (s) => (s.cor ? s.title : (s.year ? (names(s.authors) || s.short) + ' (' + s.year + '). ' : dot(names(s.authors) || s.short) + ' ') + dot(s.title));
  const sources = (list) => (list && list.length ? el('ul', 'dt-src', list.map((s) => {
    const a = link(s.url, cite(s));
    if (s.cor && s.short) { a.dataset.long = s.title; a.dataset.short = s.short; }
    return el('li', '', a, s.word ? el('span', 'dt-grade', s.word) : null);
  })) : null);
  // What Cor is stands at the first of its pages on the screen, and the short name at every later one.
  const nameCor = () => $('thread').querySelectorAll('a[data-long]').forEach((a, i) => { const t = i ? a.dataset.short : a.dataset.long; if (a.textContent !== t) a.textContent = t; });
  const part = (t) => el('div', 'dt-part', t);
  // A page of Cor is not a study, so it is not counted as one.
  const counted = (list) => {
    const p = list.filter((s) => s.cor).length, n = list.length - p;
    return [n && (n === 1 ? T.read.sources_study : fill(T.read.sources_studies, { n })), p && (p === 1 ? T.read.sources_page : fill(T.read.sources_pages, { n: p }))].filter(Boolean).join(' and ');
  };
  const inside = (kids) => {
    return el('details', '', el('summary', '', el('span', 'is-shut', T.read.open), el('span', 'is-open', T.read.close)), kids);
  };
  function box(b, folded) {
    const cls = 'dt-b' + (b.part === 'good' ? ' good' : b.part === 'own' ? ' own' : '') + (b.changed ? ' changed' : '');
    const src = sources(b.studies);
    return el('div', cls, b.changed ? el('span', 'dt-tag', T.followup.box_changed) : null, el('h3', '', b.title), el('p', '', b.text),
      folded && (b.more || src) ? inside([b.more ? el('p', '', b.more) : null, src]) : src);
  }
  const med = (m) => el('div', 'dt-b own', el('h3', '', m.title), m.own ? el('p', '', m.own) : null, el('p', 'dt-fixed', m.text));
  const work = (t) => el('div', 'dt-work', el('i'), t);

  // The map: the free read is its top, the full read is the whole of it. Returns blocks for place().
  function map(at, items_, writing) {
    const list = [...items_].sort((a, b) => (a.o ?? 1e3) - (b.o ?? 1e3) || a.n - b.n);   // in the order it was written, not the order it was checked
    const of = (f) => list.filter(f);
    const top = list.find((i) => i.t === 'top');
    const full = at !== 'free';
    const out = [];
    if (top) {
      out.push([at + 'head', [top.text, top.more, top.changed, top.well], () => el('div', 'dt-map-head', el('small', '', at === 'wide' ? T.wide.result_head : full && top.at !== 'free' ? T.read.head : T.free.head), el('h2', '', top.text), top.more ? el('p', '', top.more) : null,
        top.well ? el('p', 'dt-well', T.read.no_disease) : null,
        full && top.changed ? el('p', '', fill(T.read.changed, { why: top.changed })) : null)]);
    }
    const group = (key, title, rows, make) => {
      if (!rows.length) return;
      out.push([at + key, title, () => part(title)]);
      rows.forEach((r, i) => out.push([r.id, [r, i], () => make(r, i)]));
    };
    // The full read opens with what is at work, then the chain (F11).
    group('sys', T.read.part_system, of((i) => i.t === 'system'), (s) => el('div', 'dt-sys', el('b', '', s.name + (s.does ? ': ' + s.does : '')), s.age ? el('em', '', fill(T.read.system_age, { age: s.age })) : null, el('span', '', s.text), sources(s.studies)));
    let first = true;
    for (const b of of((i) => i.t === 'box' && i.part !== 'good' && i.part !== 'own')) {
      const head = b.head || (first && full ? T.read.part_chain : '');
      if (head) out.push([b.id + 'h', head, () => part(head)]);
      else if (!first) out.push([b.id + 'a', 1, () => { const a = el('div', 'dt-arrow', '↓'); a.setAttribute('aria-hidden', 'true'); return a; }]);
      out.push([b.id, b, () => box(b, full && b.at !== 'free')]);
      first = false;
    }
    group('good', T.read.part_good, of((i) => i.part === 'good' && i.t === 'box'), (b) => box(b, true));
    group('own', T.read.part_own, of((i) => i.part === 'own' && i.t === 'box'), (b) => box(b, true));
    group('det', T.read.part_detail, of((i) => i.t === 'detail'), (d) => el('div', 'dt-det', el('q', '', d.said), el('span', '', d.means), sources(d.studies)));
    for (const l of of((i) => i.t === 'line')) out.push([l.id, l, () => el('div', 'dt-line', l.text)]);
    for (const m of of((i) => i.t === 'med')) out.push([m.id, m, () => med(m)]);
    group('ideal', T.read.part_ideal, of((i) => i.t === 'ideal'), (d) => el('div', 'dt-ideal', el('small', '', T.read.ideal_aside), el('p', '', d.text)));
    group('step', T.read.part_step, of((i) => i.t === 'step'), (s, i) => el('div', 'dt-step', el('i', '', String(i + 1)), el('div', '', el('h3', '', s.title), el('p', '', s.text), s.who ? el('u', '', T.read.step_who + ': ' + s.who) : null, sources(s.studies))));
    for (const e of of((i) => i.t === 'end')) out.push([e.id, e, () => el('div', 'dt-end', e.text)]);
    const shut = of((i) => i.t === 'closed');
    if (shut.length) {
      out.push([at + 'shut', 1, () => part(T.free.closed_head)]);
      for (const c of shut) out.push([c.id, c, () => { const d = el('div', 'dt-closed', c.title); d.title = T.free.closed_hint; return d; }]);
    }
    if (full && !writing) {
      const seen = new Map();
      for (const i of list) for (const s of i.studies || []) if (!seen.has(s.id)) seen.set(s.id, s);
      const all = [...seen.values()];
      out.push([at + 'src', all.map((s) => s.id), () => el('div', '', part(T.read.part_sources), el('div', 'dt-note', fill(T.read.sources_count, { what: counted(all) })), sources(all),
        Object.keys(T.read.grades).filter((g) => all.some((s) => s.word === g)).map((g) => el('div', 'dt-note', T.read.grades[g])))]);
    }
    if (!writing) out.push([at + 'foot', 1, () => el('div', 'dt-foot', top && top.doctor ? [T.doctor, el('br')] : null, T.read.made)]);
    return out;
  }
  function mapNode(key, blocks) {
    const old = drawn.get(key);
    const node = old ? old.node : el('section', 'dt-map', el('div'), el('div', 'dt-flow'));
    if (!old) drawn.set(key, { sig: '""', node });
    const [head, flow] = node.children;
    place(head, blocks.filter((b) => b[0].endsWith('head')));
    place(flow, blocks.filter((b) => !b[0].endsWith('head')));
    node.dataset.key = key;
    return [key, '', () => node];
  }

  // The wait: what the server really did, in the order it did it.
  const studyRow = (s) => el('div', 'dt-study' + (s.kept || s.t === 'open' ? ' used' : ''), link(s.url, s.title), el('small', '', [names(s.authors) || s.short, s.year].filter(Boolean).join(', ')));
  // One screen of plain facts about yesterday. What is tapped stays on this device until it is sent.
  function factList(form) {
    const on = new Set(me.tapped || []);
    const go = btn('dt-btn go', T.facts.send, () => { const l = form.list.filter((f) => on.has(f.id)); if (l.length) { keep({ tapped: null }); say('', { picked: true, facts: l.map((f) => f.id), list: l.map((f) => f.text) }); } });
    const tell = () => { go.disabled = !on.size; };
    const chips = form.list.map((f) => { const b = btn('dt-chip', f.text, () => { if (on.has(f.id)) on.delete(f.id); else on.add(f.id); b.setAttribute('aria-pressed', String(on.has(f.id))); keep({ tapped: [...on] }); tell(); }); b.setAttribute('aria-pressed', String(on.has(f.id))); return b; });
    tell();
    const none = (ids, text) => { keep({ tapped: null }); say('', { picked: true, facts: ids, list: [text] }); };
    return el('div', 'dt-facts', el('div', 'dt-opts', chips), el('div', 'dt-under', go, btn('dt-chip quiet', T.facts.none, () => none([], T.facts.none)), btn('dt-chip quiet', T.facts.skip, () => none(['skip'], T.chat.skipped))), el('div', 'dt-priv', T.facts.type_instead));
  }

  // The wait of the first read, one true line at a time: their words, the system they are held against, how much there is on it, each
  // study with what became of it. The systems that do not fit go by as well. "told" is how far the page has got; nothing is made up to fill it.
  let told = 0, telling = 0;
  // The systems that fit, the one with the most kept studies first; each study goes under the first of them it belongs to.
  function heldIn(all) {
    const inn = all.filter((i) => i.t === 'held' && i.in), kept = all.filter((i) => i.t === 'open' && i.kept);
    const n = (h) => kept.filter((s) => (s.sys || []).includes(h.s)).length;
    return inn.map((h) => [h, n(h) + (h.said ? 100 : 0)]).sort((a, b) => b[1] - a[1] || a[0].n - b[0].n).map((x) => x[0]);
  }
  function heldLines(all) {
    const st = all.filter((i) => i.t === 'open'), out = [], done = new Set();
    const add = (s) => { done.add(s.id); out.push(['s' + s.id, () => heldStudy(s)]); };
    for (const h of heldIn(all)) {
      out.push(['h' + h.s, () => el('div', 'dt-hl in', h.said ? el('em', '', fill(T.held.you_said, { said: h.said })) : null, el('strong', '', fill(T.held.against, { system: h.name, does: h.does })), el('small', '', fill(T.held.findings, { n: h.found, system: h.name })), h.why ? el('span', '', h.why) : null)]);
      const own = st.filter((x) => !done.has(x.id) && (x.sys || []).includes(h.s));
      own.filter((x) => x.kept).slice(0, 3).forEach(add);
      own.filter((x) => !x.kept).slice(0, 1).forEach(add);
    }
    const rest = st.filter((s) => !done.has(s.id)).sort((a, b) => (b.kept ? 1 : 0) - (a.kept ? 1 : 0) || a.n - b.n), no = all.filter((i) => i.t === 'held' && !i.in).sort((a, b) => a.n - b.n);
    while (rest.length || no.length) {
      const h = no.shift(), s = rest.shift();
      if (h) out.push(['h' + h.s, () => el('div', 'dt-hl out', el('small', '', T.held.out_head), el('span', '', fill(T.held.out, { system: h.name, why: h.why })))]);
      if (s) add(s);
    }
    return out;
  }
  const heldStudy = (s) => el('div', 'dt-hl study' + (s.kept ? ' used' : ''), link(s.url, s.year ? fill(T.held.opening, { title: s.title, year: s.year }) : s.title), el('small', '', s.kept ? T.held.kept : T.held.aside));
  function heldLive(all) {
    let node = drawn.get('heldlive');
    if (!node) {
      const list = el('div', 'dt-held-list');
      list.setAttribute('aria-live', 'off');
      node = { sig: '""', node: el('div', 'dt-wait dt-held', el('h3', '', T.held.box_title), el('div', 'dt-count'), list, el('div', 'dt-next')) };
      drawn.set('heldlive', node);
      told = 0;
    }
    const step = () => {
      clearTimeout(telling);
      if (!node.node.isConnected && told) return;
      const lines = heldLines([...items.values()].filter((i) => !i.gone));
      const list = node.node.querySelector('.dt-held-list');
      const has = new Set([...list.children].map((c) => c.dataset.line));
      const next = lines.find(([k]) => !has.has(k));
      if (next) { const n = next[1](); n.dataset.line = next[0]; n.classList.add('dt-new'); list.append(n); told++; list.scrollTop = list.scrollHeight; }
      const s = list.querySelectorAll('.in,.out').length, n = list.querySelectorAll('.study').length;
      node.node.querySelector('.dt-count').textContent = fill(T.held.count, { s, n });
      // Everything that happened has been told, and the read is still being written: that is what it says.
      const rest = node.node.querySelector('.dt-next');
      if (Boolean(next) === Boolean(rest.firstChild)) rest.replaceChildren(...(next ? [] : [work(T.held.working)]));
      telling = setTimeout(step, !next ? 600 : /^h/.test(next[0]) ? 1100 : 700);   // long enough to read what went by
    };
    if (!telling || !node.node.isConnected) { clearTimeout(telling); telling = setTimeout(step, 30); }
    return ['heldlive', '', () => node.node];
  }
  // Afterwards: the first box of the read. What fits, with their words; everything else behind a tap.
  function heldBox(all) {
    const sys = all.filter((i) => i.t === 'held');
    if (!sys.length) return null;
    const inn = heldIn(all), top = inn.filter((h) => h.said).slice(0, 5);
    const st = all.filter((i) => i.t === 'open');
    return ['heldbox', [sys, st.length], () => el('div', 'dt-b dt-heldbox', el('h3', '', T.held.box_title), el('p', '', fill(T.held.box_line, { in: inn.length, opened: st.length, kept: st.filter((s) => s.kept).length })),
      top.length ? el('ul', '', top.map((h) => el('li', '', el('strong', '', h.name), ' ', el('q', '', h.said)))) : null,
      el('details', 'dt-hide-print', el('summary', '', el('span', 'is-shut', T.held.box_all), el('span', 'is-open', T.read.close)), heldLines(all).map((l) => l[1]())))];
  }

  function waiting(all, live) {
    const out = [];
    const sys = all.filter((i) => i.t === 'sys').sort((a, b) => (b.in ? 1 : 0) - (a.in ? 1 : 0) || a.n - b.n);
    const st = all.filter((i) => i.t === 'study');
    const used = st.filter((s) => s.kept).length;
    const act = (n, h, sub) => [el('h3', '', el('i', '', String(n)), h), el('p', '', sub)];
    if (live) out.push(['w0', 1, () => el('div', '', el('div', 'dt-note', T.free.pay_done), el('p', '', T.wait.intro))]);
    if (sys.length || live) out.push(['w1' + live, sys, () => el('div', 'dt-wait', act(1, T.wait.act1_head, T.wait.act1_sub),
      sys.length === 24 ? el('div', 'dt-count', sys.filter((s) => s.in).length === 1 ? T.wait.act1_done_one : fill(T.wait.act1_done, { in: sys.filter((s) => s.in).length })) : null,
      [true, false].map((yes) => { const l = sys.filter((s) => s.in === yes); return l.length ? el('div', 'dt-rows ' + (yes ? 'in' : 'out'), el('b', '', yes ? T.wait.act1_in : T.wait.act1_out), l.map((s) => el('div', 'dt-row', el('strong', '', s.name + (s.does ? ': ' + s.does : '') + '. '), s.why, s.said ? el('q', '', s.said) : null, s.found ? el('small', '', fill(T.held.findings, { n: s.found, system: s.name })) : null))) : null; }),
      live && sys.length < 24 ? work(T.wait.act1_checking) : null)]);
    if (st.length) out.push(['w2' + live, [st.length, used, live && view.work ? view.work.stage : ''], () => {
      const list = (l) => { const n = el('div', 'dt-studies', l.sort((a, b) => b.n - a.n).map(studyRow)); n.tabIndex = 0; return n; };
      const aside = st.filter((s) => !s.kept);
      // While they are still being read, nobody has set anything aside yet.
      const rest = aside.length && (!live || !view.work || view.work.stage !== 'studies') ? el('details', 'dt-aside', el('summary', '', fill(T.wait.act2_rest, { n: aside.length })), list(aside)) : null;
      return el('div', 'dt-wait', act(2, T.wait.act2_head, T.wait.act2_sub), el('div', 'dt-count', fill(T.wait.act2_count, { n: st.length }) + ' · ' + fill(T.wait.act2_used, { n: used })), used ? list(st.filter((s) => s.kept)) : null, rest);
    }]);
    if (live && view.work && ['map', 'check'].includes(view.work.stage)) out.push(['w3', 1, () => el('div', 'dt-wait', act(3, T.wait.act3_head, T.wait.act3_sub))]);
    return out;
  }

  // What stands at the top of the window stays there while something above it opens, closes or goes.
  function steady(f) {
    const at = [...document.querySelectorAll('#thread [data-key]')].filter((n) => { const r = n.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight && r.top > -40; });
    const was = at.map((n) => [n, n.getBoundingClientRect().top]);
    f();
    const hit = was.find(([n]) => n.isConnected);
    if (hit) { const d = hit[0].getBoundingClientRect().top - hit[1]; if (Math.abs(d) > 1) scrollBy(0, d); }
  }

  // "14:20 tomorrow", in the visitor's own time.
  function clock(ms) {
    const d = new Date(ms), t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return t + (d.toDateString() === new Date().toDateString() ? ' today' : ' tomorrow');
  }
  const bubble = (text, tapped) => { const a = el('div', 'dt-a' + (tapped ? ' tapped' : ''), text); a.dataset.k = T.chat.tapped_label; return a; };

  function draw() {
    const all = [...items.values()].filter((i) => !i.gone).sort((a, b) => a.n - b.n);
    const st = view ? view.status : 'new';
    const talking = Boolean(me.id);
    $('bar-title').textContent = T.chat.title;
    $('help').textContent = T.chat.menu_help;
    $('restart').textContent = T.chat.menu_restart;
    $('restart').hidden = !talking;
    const doors = $('doors');
    doors.hidden = talking || Boolean(me.unsent);
    if (!doors.hidden) doors.replaceChildren(...DOORS.map((d) => { const b = btn('dt-door', T.landing['door_' + d], () => { keep({ door: d }); draw(); }); b.setAttribute('aria-pressed', String(me.door === d)); return b; }),
      el('div', 'dt-doorline', T.landing['door_' + me.door + '_line'], me.door === 'world' ? el('p', '', T.landing.door_world_limit) : null));

    const door = (view && view.door) || me.door;
    const flow = [['open', door, () => el('div', 'dt-q', T.chat['open_' + door])]];
    const free = all.filter((i) => i.at === 'free'), full = all.filter((i) => i.at === 'full');
    const finished = all.some((i) => i.t === 'say') || st === 'full_ready' || st === 'answering' || (st === 'stuck' && full.some((i) => i.t === 'end') && view.followups < 3);
    const reading = !finished && (st === 'reading' || (st === 'stuck' && view.paid));
    // While the full read is being written, the first one stands in its map: the systems come in over its boxes, then the new title, and
    // with the first box of the new chain its own boxes go. Later it is in its fold.
    const isChain = (i) => i.t === 'box' && i.part !== 'good' && i.part !== 'own';
    const grows = reading && free.length > 0 && !full.some(isChain);
    const fullMap = () => mapNode('fullmap', map('full', [...(grows ? free.filter((i) => i.t !== 'top' || !full.some((x) => x.t === 'top')) : []), ...full], !finished));
    const shown = {};
    const once = (k, f) => { if (!shown[k]) { shown[k] = 1; f(); } };
    const short = all.find((i) => i.t === 'wideq');
    const openWide = () => { keep({ wide: true }); history.pushState({ wide: 1 }, ''); draw(); scrollTo(0, 0); };
    for (const i of all) {
      if (i.t === 'me') flow.push([i.id, i, () => (i.list ? el('div', 'dt-tapped', i.list.map((x) => bubble(x, true))) : bubble(i.text, i.picked))]);
      else if (i.t === 'facts') {
        flow.push([i.id, i.text, () => el('div', 'dt-q', i.text)]);
        if (i.open && st === 'asking' && !me.unsent) flow.push(['factlist', 1, () => factList(i)]);
      }
      else if (i.t === 'q') flow.push([i.id, [i, view && view.max], () => el('div', 'dt-q', el('small', '', fill(T.chat.counter, { n: i.k, max: Math.max(i.k, (view && view.max) || 5) })), i.text)]);
      else if (i.t === 'say') flow.push([i.id, i, () => el('div', 'dt-q say', i.text, sources(i.studies))]);
      else if (i.t === 'stop') flow.push([i.id, i, () => el('div', '', el('div', 'dt-line stop', i.text), i.paid ? el('div', 'dt-note', i.refunded ? T.error.refund_sent : T.error.refund_not_sent) : null)]);
      else if (i.at === 'free') once('free', () => {
        if (grows) return;
        const blocks = map('free', free, st === 'reading_free');
        const held = heldBox(all);
        if (held) blocks.splice(blocks.findIndex((b) => b[0] === 'freehead') + 1, 0, held);
        const m = mapNode('freemap', blocks);
        if (reading || finished) flow.push(['oldfree', 1, () => el('details', 'dt-old', el('summary', '', T.free.head))], ['freemap-in', 1, () => el('span')]);
        else flow.push(m);
      });
      else if (i.t === 'sys' || i.t === 'study') once('wait', () => {
        if (reading) flow.push(...waiting(all, true));
        else { const n = all.filter((x) => x.t === 'study').length; flow.push(['read-record', n, () => el('details', 'dt-old dt-hide-print', el('summary', '', fill(T.wait.act2_count, { n })), ...waiting(all, false).map((w) => w[2]()))]); }
      });
      else if (i.at === 'wide') once('wideread', () => flow.push(mapNode('widemap', map('wide', all.filter((x) => x.at === 'wide'), st === 'answering' && view.work.stage === 'wide'))));
      else if (i.at === 'full') once('full', () => flow.push(fullMap()));
    }
    if (reading && !shown.wait) flow.push(...waiting(all, true));
    if (grows && !shown.full) flow.push(fullMap());
    if (me.unsent) flow.push(['unsent', me.unsent.cid, () => (me.unsent.list ? el('div', 'dt-tapped', me.unsent.list.map((x) => bubble(x, true))) : bubble(me.unsent.text || T.chat.vague, me.unsent.picked || me.unsent.hard))]);
    if (misses >= 2) flow.push(['offline', 1, () => el('div', 'dt-err', T.error.offline)]);
    else if (me.unsent || st === 'thinking' || (talking && !view)) flow.push(['busy', 1, () => work(T.chat.reading)]);
    else if (st === 'reading_free') {
      flow.push(all.some((i) => i.t === 'held' || i.t === 'open') && !all.some((i) => i.at === 'free') ? heldLive(all) : ['busyfree', 1, () => work(T.free.working)]);
    } else if (st === 'reading' && full.length) flow.push(['busyfull', 1, () => work(T.wait.act3_checking)]);
    else if (st === 'answering') flow.push(['busyans', 1, () => work(view.work && view.work.stage === 'wide' ? T.wide.working : T.followup.working)]);
    if (short && short.road === 'main' && st === 'asking' && !me.unsent) flow.push(['widemain', 1, () => el('div', '', el('div', 'dt-q', T.wide.main), el('div', 'dt-under', btn('dt-btn go', T.wide.main_button, openWide), btn('dt-chip quiet', T.wide.main_talk, () => say(T.wide.main_talk, { picked: true }))))]);
    if (short && short.road === 'extra' && st === 'full_ready' && !me.unsent) flow.push(['wideoffer', 1, () => el('div', 'dt-offer dt-hide-print', el('h3', '', T.wide.offer_title), el('p', '', T.wide.offer), btn('dt-btn wide', T.wide.offer_button, openWide))]);
    if (st === 'reading') flow.push(['clock', 1, () => el('div', 'dt-note clock')]);
    const err = all.find((i) => i.t === 'error');
    if (err && !(view && view.busy)) flow.push(['err', [err.text, reading, err.over], () => err.over ? el('div', 'dt-err', T.error.read_failed_twice + ' ' + (err.refunded ? T.error.refund_sent : T.error.refund_not_sent)) : el('div', 'dt-err', reading ? T.error.read_failed : err.text, el('br'), btn('dt-btn go', T.error.again, again))]);
    if (notice) flow.push(['notice', notice, () => el('div', 'dt-err', notice)]);
    if (st === 'free_ready' && !me.unsent) {
      const n = free.filter((i) => i.t === 'closed').length;
      flow.push(['offer', [paying, n], () => {
        const b = btn('dt-btn wide', T.free.offer_button, pay);
        b.id = 'pay';
        b.disabled = paying;
        return el('div', 'dt-offer', el('h3', '', T.free.offer_title), el('p', '', fill(T.free['offer_' + me.door] || T.free.offer, { n })), view.dies ? el('p', 'dt-note', fill(T.free.until, { time: clock(view.dies) })) : null, b, el('small', '', T.free.offer_small + ' ', link('../refunds.html', T.free.offer_refunds)));
      }]);
    }
    if (finished) flow.push(['save', 1, () => el('div', 'dt-hide-print', el('div', 'dt-under', btn('dt-btn', T.read.save, () => print()), btn('dt-btn', T.read.open_all, (e) => {
      const ds = [...document.querySelectorAll('.dt-map details')], on = ds.some((d) => !d.open);
      ds.forEach((d) => { d.open = on; });
      e.target.textContent = on ? T.read.close_all : T.read.open_all;
    })), el('p', 'dt-note', T.read.save_hint))]);
    if (restarting) flow.push(['restart', 1, () => el('div', 'dt-ask', el('p', '', T.chat.menu_restart_ask), el('div', 'dt-under', btn('dt-btn go', T.chat.menu_restart_yes, () => {
      const old = me;
      restarting = false; notice = '';
      call('/talk/' + old.id + '/delete', {}).catch(() => {});
      forget();
      draw();
    }), btn('dt-btn', T.chat.menu_restart_no, () => { restarting = false; draw(); })))]);
    const showWide = Boolean(me.wide && short && ((short.road === 'main' && st === 'asking') || (short.road === 'extra' && st === 'full_ready')));
    if (me.wide && !showWide && view && !view.busy) keep({ wide: false });
    drawWide(showWide ? short : null);
    $('thread').hidden = showWide;
    $('dock').hidden = showWide;
    if (showWide) return;
    steady(() => {
      place($('thread'), flow);
      nameCor();
      // The free read moves into its fold when the full one starts, and out again never.
      const fold = drawn.get('oldfree'), fm = drawn.get('freemap');
      if (fold && fold.node.isConnected && fm && fm.node.parentNode !== fold.node) fold.node.append(fm.node);
      drawDock();
    });
    follow(st, all);
  }

  // The whole-life look: one page of short questions. The answers are kept on this device until they are sent.
  let wideFor = '';
  function drawWide(form) {
    const box = $('wide');
    box.hidden = !form;
    if (!form) { wideFor = ''; box.replaceChildren(); return; }
    if (wideFor === me.id) return;
    wideFor = me.id;
    const given = () => me.answers || {};
    let kind = '';
    const ask = (text, body) => { const g = el('div', 'dt-set', el('div', 'dt-legend', text), body); g.setAttribute('role', 'group'); g.setAttribute('aria-label', text); return g; };
    const sets = form.questions.map((q) => {
      const chips = q.options.map((o) => { const b = btn('dt-chip', o, () => {
        const a = { ...given() };
        if (a[q.id] === o) delete a[q.id]; else a[q.id] = o;
        keep({ answers: a });
        chips.forEach((c) => c.setAttribute('aria-pressed', String(a[q.id] === c.textContent)));
      }); b.setAttribute('aria-pressed', String(given()[q.id] === o)); return b; });
      const head = q.group === kind ? null : el('div', 'dt-k', q.group);
      kind = q.group;
      return [head, ask(q.q, el('div', 'dt-opts', chips))];
    });
    const note = el('textarea');
    note.id = 'wide-note'; note.rows = 2; note.value = me.wideNote || ''; note.maxLength = 4000;
    note.setAttribute('aria-label', T.wide.note);
    note.addEventListener('input', () => { grow(note); keep({ wideNote: note.value }); });
    const miss = el('div', 'dt-err');
    miss.hidden = true;
    miss.setAttribute('role', 'alert');
    const cid = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const go = btn('dt-btn go wide', T.wide.submit, async () => {
      miss.hidden = true;
      go.disabled = true;
      let r = null;
      try { r = await call('/talk/' + me.id + '/wide', { answers: given(), note: note.value, cid }, 20000); } catch (_) { /* said below */ }
      go.disabled = false;
      if (r && r.ok) { keep({ wide: false, answers: {}, wideNote: '' }); if (history.state && history.state.wide) history.back(); followed = ''; draw(); look(); return; }
      miss.textContent = r && r.error && r.code < 500 ? r.error : T.wide.failed;
      miss.hidden = false;
    });
    const back = btn('dt-chip quiet', T.wide.back, () => { if (history.state && history.state.wide) history.back(); else { keep({ wide: false }); draw(); } });
    box.replaceChildren(el('div', 'dt-under', back), el('h1', '', T.wide.head), el('p', '', T.wide.sub), form.known ? el('p', 'dt-note', fill(T.wide.known, { n: form.known })) : null,
      ...sets.flat().filter(Boolean), ask(T.wide.note, el('div', 'dt-box', note)), miss, go);
  }
  addEventListener('popstate', () => { if (me.wide) { keep({ wide: false }); draw(); } });

  // Moves the page to what is new, once for each new thing.
  let followed = '';
  // True unless the last thing that came in is the whole-life read.
  const mineAfterWide = (all) => { const w = all.filter((i) => i.at === 'wide').map((i) => i.n), me_ = all.filter((i) => i.t === 'me').map((i) => i.n); return !w.length || Math.max(...me_) > Math.max(...w); };
  function follow(st, all) {
    if (restarting) return;
    const q = all.filter((i) => i.t === 'q').pop();
    const mine = all.filter((i) => i.t === 'me').pop();
    const target = me.unsent ? 'unsent'
      : st === 'asking' && all.some((i) => i.t === 'facts' && i.open) ? 'facts'
      : st === 'asking' && q ? q.id
      : st === 'reading_free' || st === 'free_ready' ? (all.some((i) => i.at === 'free') ? 'freemap' : drawn.get('heldlive')?.node.isConnected ? 'heldlive' : 'busyfree')
      : st === 'reading' ? (all.some((i) => i.at === 'full') ? 'fullmap' : 'w0')
      : (st === 'answering' && view.work && view.work.stage === 'wide') || (st === 'full_ready' && !mineAfterWide(all)) ? (all.some((i) => i.at === 'wide') ? 'widemap' : 'busyans')
      : st === 'full_ready' || st === 'answering' ? (all.some((i) => i.t === 'say') || st === 'answering' ? mine && mine.id : 'fullmap')
      : st === 'stopped' ? 'stop' : '';
    if (!target || followed === target) return;
    const first = followed === '';
    followed = target;
    const d = drawn.get(target);
    if (!d || !d.node.isConnected) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || first;
    const big = d.node.classList.contains('dt-map');
    const y = d.node.getBoundingClientRect().top + scrollY - (big ? 12 : Math.round(innerHeight * 0.25));
    scrollTo({ top: Math.max(0, y), behavior: calm ? 'auto' : 'smooth' });
  }

  function grow(b) { b.style.height = 'auto'; b.style.height = Math.min(b.scrollHeight, innerHeight * 0.38) + 'px'; }
  const MIC = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/></svg>';
  const agreed = () => { const c = $('consent'); if (!c || c.checked) return true; $('consent-miss').hidden = false; c.focus(); return false; };
  let dockSig = '';
  function drawDock() {
    const dock = $('dock');
    const st = view ? view.status : 'new';
    const q = [...items.values()].filter((i) => i.t === 'q' && !i.gone).sort((a, b) => a.n - b.n).pop();
    const first = !me.id;
    const facts = [...items.values()].find((i) => i.t === 'facts' && i.open && !i.gone);
    const asks = Boolean(st === 'asking' && (q || facts));
    const redo = Boolean(st === 'free_ready' && view.redos > 0);
    const ask = Boolean(st === 'full_ready' && view.followups > 0);
    const on = !me.unsent && !sending && (first || asks || redo || ask);
    const opts = asks && !facts && Array.isArray(q.options) && q.options.length > 0;
    const showOpts = opts && noOptions !== q.id && (q.open || wantOptions === q.id);
    const sig = JSON.stringify([on, first, me.door, asks && (facts ? 'facts' : q.id), showOpts, redo, ask, view && view.followups, Boolean(mic), micNote, st === 'full_ready']);
    if (sig === dockSig) return;
    dockSig = sig;
    const had = document.activeElement && document.activeElement.id === 'box';
    const ticked = $('consent') && $('consent').checked;
    if (!on) { dock.replaceChildren(...(st === 'full_ready' && !view.followups ? [el('div', 'dt-priv', T.followup.left_none)] : [])); return; }
    const t = el('textarea');
    t.id = 'box'; t.rows = innerWidth < 560 ? 2 : 1; t.value = me.draft || ''; t.maxLength = 20000;
    t.placeholder = first ? T.chat.box : asks ? T.chat.box_answer : redo ? T.free.box || T.followup.box : T.followup.box;
    t.setAttribute('aria-label', t.placeholder);
    t.addEventListener('input', () => { grow(t); keep({ draft: t.value }); });
    const go = () => { if (agreed()) say(t.value); };
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); go(); } });
    const m = btn('dt-btn', '', () => { if (mic) { stopMic(); drawDock(); } else startMic(); });
    m.innerHTML = MIC; m.id = 'mic';
    m.setAttribute('aria-label', T.chat.mic);
    m.setAttribute('aria-pressed', String(Boolean(mic)));
    const s = btn('dt-btn go', T.chat.send, go);
    s.id = 'send';
    const kids = [el('div', 'dt-box', t, m, s)];
    if (micNote) kids.push(el('div', 'dt-priv', micNote));
    const hide = () => { wantOptions = ''; noOptions = q.id; drawDock(); };
    if (showOpts && q.many) {
      const on = new Set();
      const send_ = btn('dt-btn go', T.chat.send_tapped, () => { if (on.size) say(q.options.filter((o) => on.has(o)).join(' / '), { picked: true }); });
      send_.disabled = true;
      kids.push(el('div', 'dt-priv', T.chat.many), el('div', 'dt-opts', q.options.map((o) => { const b = btn('dt-chip', o, () => { if (on.has(o)) on.delete(o); else on.add(o); b.setAttribute('aria-pressed', String(on.has(o))); send_.disabled = !on.size; }); b.setAttribute('aria-pressed', 'false'); return b; })), el('div', 'dt-under', send_, btn('dt-chip quiet', T.chat.options_none, () => say(T.chat.options_none, { picked: true }))));
    } else if (showOpts) kids.push(el('div', 'dt-opts', q.options.map((o) => btn('dt-chip', o, () => say(o, { picked: true }))), btn('dt-chip quiet', T.chat.options_none, () => { if (q.open) return say(T.chat.options_none, { picked: true }); hide(); $('box').focus(); })));
    if (showOpts && q.open) kids.push(...kids.splice(0, micNote ? 2 : 1));   // who taps gets the answers first and the box to type under them
    if (asks && !facts) kids.push(el('div', 'dt-under', opts && !q.open ? btn('dt-chip', showOpts ? T.chat.options_hide : T.chat.options, () => { if (showOpts) hide(); else { noOptions = ''; wantOptions = q.id; drawDock(); } }) : null, btn('dt-chip quiet', T.chat.skip, () => say(T.chat.skipped, { picked: true }))));
    if (first) {
      if (me.door === 'situation') kids.push(el('div', 'dt-under', btn('dt-chip quiet', T.chat.vague, () => { if (agreed()) say('', { hard: true, picked: true }); })));
      const c = el('input');
      c.type = 'checkbox'; c.id = 'consent'; c.checked = Boolean(ticked);
      const miss = el('div', 'dt-err', T.chat.consent_missing);
      miss.id = 'consent-miss'; miss.hidden = true; miss.setAttribute('role', 'alert');
      c.addEventListener('change', () => { if (c.checked) miss.hidden = true; });
      kids.push(el('label', 'dt-consent', c, el('span', '', T.chat.consent)), miss, el('div', 'dt-priv', T.chat.privacy_short + ' ', link('../privacy.html', T.chat.menu_privacy), ' · ', link('../how-it-works/', T.chat.menu_how)), el('div', 'dt-priv', T.landing.legal));
    }
    if (ask) kids.push(el('div', 'dt-priv', T.followup.head + ' · ' + fill(T.followup.left, { n: view.followups })));
    dock.replaceChildren(...kids);
    // The answers to tap make the dock taller: the question they belong to stays in sight above them.
    if (showOpts) requestAnimationFrame(() => {
      const last = [...document.querySelectorAll('#thread .dt-q')].pop();
      const over = last ? last.getBoundingClientRect().bottom + 14 - (dock.getBoundingClientRect().top + 22) : 0;
      if (over > 0) scrollBy(0, over);
    });
    if (t.value) grow(t);
    if (had || (asks && !matchMedia('(pointer: coarse)').matches)) t.focus({ preventScroll: true });
  }

  setInterval(() => {
    const c = document.querySelector('.clock');
    if (!c || !view || !view.began) return;
    const s = Math.max(0, Math.round((Date.now() + view.skew - view.began) / 1000));
    c.textContent = (s < 60 ? fill(T.wait.seconds, { s }) : fill(T.wait.minutes, { m: Math.floor(s / 60), s: s % 60 })) + (s > 240 ? ' · ' + T.wait.slow : '');
  }, 1000);
  // On paper and in the saved PDF: what this is, where it comes from and the day. On the screen it is not shown.
  const sheet = el('div', 'dt-sheet', fill(T.read.print_head, { date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) }));
  $('thread').before(sheet);
  addEventListener('beforeprint', () => { opened = [...document.querySelectorAll('.dt-map details:not([open])')]; opened.forEach((d) => { d.open = true; }); });
  addEventListener('afterprint', () => { (opened || []).forEach((d) => { d.open = false; }); });
  $('restart').addEventListener('click', () => { restarting = true; draw(); const n = drawn.get('restart'); if (n) n.node.scrollIntoView({ block: 'center' }); });

  // Back from the payment page.
  const cs = asked.get('paid');
  if (asked.has('cancelled')) notice = T.free.pay_cancelled;
  if (asked.has('paid') || asked.has('door') || asked.has('cancelled')) history.replaceState(null, '', location.pathname);
  draw();
  if (me.id && cs) { paying = true; call('/talk/' + me.id + '/paid', { checkoutSessionId: cs }, 20000).catch(() => {}).finally(() => { paying = false; look(); }); }
  if (me.id) look(); else if (me.unsent) send(me.unsent);
})();
