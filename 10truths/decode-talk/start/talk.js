// Decode Talk, the one screen. It never holds a line open to the server: it asks "what is new since number v?" and draws the
// answer. A lost connection, a locked phone or a reload cost nothing, because everything stands on the server until 24 hours pass.
(() => {
  'use strict';
  const T = window.DT_STRINGS, EN = JSON.stringify(T);
  // The page's words in the visitor's language, when the server sends them (item "words"). at: the place in the text, such as read.know.
  // back: a fixed answer that was tapped goes to the server as its English original.
  const tr = new Map(), back = new Map();
  const inWords = (w) => {
    for (const [at, v] of Object.entries(w.words)) {
      const path = at.split('.'), last = path.pop(), o = path.reduce((x, k) => (x[k] ??= {}), T);
      if (typeof o[last] === 'string') { tr.set(o[last], v); back.set(v, o[last]); }
      o[last] = v;
    }
    document.documentElement.lang = w.lang;
  };
  // What the server sends in fixed English inside an item: a fixed question and its answers, and the names of the systems.
  const localize = (it) => {
    if (!T.plain) return it;
    const t = (s) => tr.get(s) || s;
    if (it.t === 'q' || it.t === 'me' || it.t === 'note') { it.text = t(it.text); if (it.options) it.options = it.options.map(t); }
    if ((it.t === 'held' || it.t === 'job') && T.plain[it.s]) it.name = T.plain[it.s];
    (function walk(o) { if (!o || typeof o !== 'object') return; if (o.s && o.plain) for (const k of ['plain', 'age', 'about']) if (o[k] && T[k][o.s]) o[k] = T[k][o.s]; Object.values(o).forEach(walk); })(it);
    return it;
  };
  const inEnglish = () => { for (const k of Object.keys(T)) delete T[k]; Object.assign(T, JSON.parse(EN)); tr.clear(); back.clear(); document.documentElement.lang = 'en'; };
  const API = String(window.DECODE_TALK_API || '/api/decode-talk').replace(/\/$/, '');
  const KEY = 'dt.talk.1';
  // The page goes to what is new by itself. The browser's own memory of the place came after that and left a paid wait out of sight (W-08, W-15).
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  const $ = (id) => document.getElementById(id);
  const fill = (s, v) => String(s).replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] == null ? '' : v[k]));
  const el = (tag, cls, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat(3)) if (k != null && k !== false && k !== '') e.append(k);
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
  let ways = ['situation'];   // the ways in that the server has open (/config, DT_DOORS). Only their own situation since DT-125.
  const asked = new URLSearchParams(location.search);
  const wanted = DOORS.includes(asked.get('door')) ? asked.get('door') : me.door || 'situation';
  if (!me.id) me.door = 'situation';

  let v = 0, view = null, items = new Map(), wantOptions = '', noOptions = '', notice = '', broken = asked.has('cancelled'), restarting = false, paying = false, opened = null, kept = false;   // kept: this page opened with a conversation from before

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
    for (const it of r.items) { if (it.t === 'words' && !items.has(it.id)) { inWords(it); items.forEach(localize); drawn.clear(); } items.set(it.id, localize(it)); }
    view = r;
    if (fresh || back) draw();
    if (me.unsent) return send(me.unsent);
    if (r.busy) plan(document.hidden ? 4000 : 650);
  }
  // The phone comes back, the line comes back, the page comes back out of the browser's memory: look at once.
  const wake = () => { if (document.hidden) return; if (me.id) { misses = Math.min(misses, 1); look(); } else if (me.unsent) send(me.unsent); };
  document.addEventListener('visibilitychange', wake);
  for (const e of ['online', 'pageshow', 'focus']) window.addEventListener(e, wake);
  setInterval(() => { if (me.id && !document.hidden && Date.now() - last > (!view || view.busy || misses ? 12000 : 20000)) look(); }, 3000);   // at rest too: a second tab may have gone on

  let sending = false;
  async function send(m) {
    if (sending) return;
    sending = true;
    keep({ unsent: m });
    draw();
    let r = null;
    try {
      if (!me.id) r = await call('/talk', { adult: true, agree: true, door: me.door, text: m.text, hard: m.hard, wide: m.wide }, 20000);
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
      if (m.wide) keep({ wide: false });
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
    if (!words && !how.hard && !how.wide) return;
    if (words.length > 20000) { notice = T.error.too_long; draw(); return; }
    stopMic();
    send({ text: how.picked ? words.split(' / ').map((w) => back.get(w) || w).join(' / ') : words, picked: Boolean(how.picked), hard: Boolean(how.hard), ...(how.wide ? { wide: true } : {}), cid: Math.random().toString(36).slice(2) + Date.now().toString(36) });
  };

  function forget() {
    me = { door: me.door };
    store.set(me);
    inEnglish();
    v = 0; view = null; items = new Map(); drawn.clear(); asking = null; followed = ''; clearTimeout(timer);
    $('thread').replaceChildren(); $('after').replaceChildren(); dockSig = '';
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
      } else node.classList.add('dt-new');
      drawn.set(key, { sig, node });
      want.push(node);
    }
    let at = parent.firstChild;
    for (const n of want) { if (n === at) at = at.nextSibling; else parent.insertBefore(n, at); }
    while (at) { const next = at.nextSibling; at.remove(); at = next; }
  }

  const R = window.DT_READ;
  const work = (t) => el('div', 'dt-work', el('i'), t);
  const bubble = (text, tapped) => { const a = el('div', 'dt-a' + (tapped ? ' tapped' : ''), text); a.dataset.k = T.chat.tapped_label; return a; };

  // A frame around blocks that come and go on their own: the frame stays, only what changed inside it is drawn again.
  function framed(key, cls, blocks) {
    const old = drawn.get(key);
    const node = old ? old.node : el('article', cls, el('div', 'rd-fl'));
    node.dataset.key = key;
    if (!old) drawn.set(key, { sig: '""', node });
    place(node.firstElementChild, blocks);
    return [key, '', () => node];
  }

  // A plain box around blocks, drawn in the same way.
  function nested(key, cls, blocks) {
    const old = drawn.get(key), node = old ? old.node : el('div', cls);
    node.dataset.key = key;
    if (!old) drawn.set(key, { sig: '""', node });
    place(node, blocks);
    return [key, '', () => node];
  }

  // -- the wait: what the server is really doing, in the order it does it. One line at a time, slow enough to read.
  let telling = 0;
  // Only systems with words of theirs behind them: a visitor has to see why a line stands there. Weighing runs through everything, so it says nothing here.
  function waitLines(all, full) {
    const out = [];
    const state = { missing: 0, matched: 1 };
    if (!full) for (const h of all.filter((i) => i.t === 'held' && i.said && i.state in state && i.s !== 'M19').sort((a, b) => state[a.state] - state[b.state] || a.n - b.n)) {
      out.push(['h' + h.s, () => el('div', 'dt-hl in', el('em', '', fill(T.wait.you_said, { said: h.said })), el('strong', '', fill(T.wait[h.state], { system: h.name })), h.why ? el('span', '', h.why) : null, el('small', '', fill(T.wait.studies, { n: R.num(h.n) })))]);
    }
    return out;
  }
  function waiting(full) {
    const key = full ? 'waitfull' : 'waitfree';
    let d = drawn.get(key);
    // A wait that begins anew begins empty: the old lines and the old clock stood there for 15 seconds (W-29).
    if (d && !d.node.isConnected) { drawn.delete(key); d = null; }
    if (!d) {
      const list = el('div', 'dt-held-list');
      list.setAttribute('aria-live', 'off');
      const stage = el('p', 'dt-stage'); stage.setAttribute('role', 'status');
      // The first mismatch comes in under this card, below the screen: the card says so and goes there.
      const ready = btn('dt-btn go dt-ready', T.wait.first_ready, () => { const r = document.querySelector('[data-key="freeread"]'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      ready.hidden = true;
      d = { sig: '""', node: el('section', 'dt-wait', el('h3', '', T.wait.title), stage, el('div', 'dt-work', el('i'), el('span', 'clock')), el('p', 'dt-priv', T.wait.leave), ready, list) };
      d.node.dataset.key = key;
      drawn.set(key, d);
    }
    const step = () => {
      clearTimeout(telling);
      if (!view || !view.busy || !(view.status === 'reading_free' || view.status === 'reading')) return;
      const all = [...items.values()].filter((i) => !i.gone);
      const list = d.node.querySelector('.dt-held-list'), stage = d.node.querySelector('.dt-stage');
      const has = new Set([...list.children].map((c) => c.dataset.line));
      const next = waitLines(all, full).find(([k]) => !has.has(k));
      if (next) { const n = next[1](); n.dataset.line = next[0]; n.classList.add('dt-new'); list.append(n); list.scrollTop = list.scrollHeight; list.classList.toggle('cut', list.scrollHeight > list.clientHeight + 4); }
      const w = view.work || {};
      const say = misses >= 2 ? T.error.offline_wait : w.stage === 'full' ? (w.parts > 3 ? fill(T.wait.parts, { n: w.parts }) : T.wait.full) : full ? T.wait.full : T.wait[w.stage] || T.wait.systems;
      if (stage.textContent !== say) stage.textContent = say;
      const early = all.find((i) => i.t === 'free');
      d.node.querySelector('.dt-ready').hidden = full || !early || Boolean(early.ready) || !early.m.length;
      list.hidden = !list.children.length;
      telling = setTimeout(step, next ? 1300 : 700);
    };
    clearTimeout(telling);
    telling = setTimeout(step, 30);
    return [key, '', () => d.node];
  }

  // -- the read --------------------------------------------------------------------------------------------------------
  function pieces(all) {
    const free = all.find((i) => i.t === 'free'), basis = all.find((i) => i.t === 'basis'), med = all.find((i) => i.t === 'med'), label = all.find((i) => i.t === 'label');
    const real = new Map(all.filter((i) => i.t === 'pc').map((i) => [i.key, i.p]));
    const fillers = new Map(((free && free.filler) || []).map((p) => [p.key, p]));
    const get = (k) => real.get(k) || fillers.get(k) || null;
    const count = (kind) => { const mine = [...real.keys()].filter((k) => k.startsWith(kind + ':')), theirs_ = [...fillers.keys()].filter((k) => k.startsWith(kind + ':')); const l = kind === 'small' && mine.length ? mine : [...new Set([...mine, ...theirs_])]; return l.sort((a, b) => a.split(':')[1] - b.split(':')[1]); };
    const m = free && free.m ? free.m.map((p) => p.s) : [];
    const more = get('more');
    return { door: (view && view.door) || me.door, get, m, count: m.length, small: count('small'), steps: count('step'), more: more ? more.links : null, med: med ? med.text : '', label: label ? { head: label.head, text: label.text } : null, basis, free };
  }
  // The systems whose studies stand in the read already: a follow-up answer shows one small link for them.
  const listedIn = (v) => new Set([...v.m.map((s) => v.get('m:' + s)), ...['answer', 'then', 'now', 'ask', 'after', 'scale', 'fits', 'own', 'against'].map(v.get)].filter((p) => p && p.card && !p.dim).map((p) => p.card.s));

  const payButton = (id) => { const b = btn('rd-buy', T.free.offer_button, pay); if (id) b.id = id; b.disabled = paying; return b; };
  const offer = (f) => R.offer(f, payButton('pay'), [T.free.pay_line + ' ', link('../refunds.html', T.free.pay_back), ' ' + T.free.pay_cant + ' ', link('mailto:help@demismatch.com?subject=Decode%20Talk%20for%20%245', T.free.pay_five)]);
  // Too little told for a decode (DT-124): where the block would stand, a box to tell more. The read is made again with it.
  // The second time it says that what they added was read, and what helps; somebody with nothing wrong hears that this is the read (W-07).
  function tellMore(again, found) {
    const t = el('textarea'); t.rows = 6; t.setAttribute('aria-label', T.free.thin_head); t.value = me.draft || '';
    t.addEventListener('input', () => { grow(t); keep({ draft: t.value }); });
    return el('section', 'dt-ask dt-more', el('h2', '', T.free.thin_head), again ? el('p', '', T.free.thin_again) : [el('p', '', T.free.thin), el('p', '', T.free.thin_what)], found ? null : el('p', '', T.free.thin_fine), el('div', 'dt-box', t), el('div', 'dt-under', btn('dt-btn go', T.free.thin_send, () => say(t.value))), el('p', 'dt-note', T.chat.privacy_short));
  }
  // Under the free read: what is wrong with it, in their words. The read is made again with it (DT: "Something wrong? Say it").
  function wrongBox() {
    const open = btn('dt-chip quiet', T.free.box, () => { open.hidden = true; form.hidden = false; t.focus(); });
    const t = el('textarea'); t.rows = 3; t.setAttribute('aria-label', T.free.box_hint); t.value = me.draft || '';
    t.addEventListener('input', () => { grow(t); keep({ draft: t.value }); });
    const form = el('div', 'dt-ask', el('p', '', T.free.box_hint), el('div', 'dt-box', t), el('div', 'dt-under', btn('dt-btn go', T.free.box_send, () => say(t.value))));
    form.hidden = !me.draft; open.hidden = !form.hidden;
    return el('div', 'dt-wrong', open, form);
  }

  // "14:20 tomorrow", in the visitor's own time.
  function clock(ms) {
    const d = new Date(ms), l = document.documentElement.lang || 'en', today = d.toDateString() === new Date().toDateString();
    const t = d.toLocaleTimeString(l === 'en' ? [] : l, { hour: '2-digit', minute: '2-digit' });
    return t + ' ' + new Intl.RelativeTimeFormat(l, { numeric: 'auto' }).format(today ? 0 : 1, 'day');
  }
  // What stands at the top of the window stays there while something above it opens, closes or goes.
  function steady(f) {
    const at = [...document.querySelectorAll('#thread [data-key]')].filter((n) => { const r = n.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight && r.top > -40; });
    const was = at.map((n) => [n, n.getBoundingClientRect().top]);
    f();
    const hit = was.find(([n]) => n.isConnected);
    if (hit) { const d = hit[0].getBoundingClientRect().top - hit[1]; if (Math.abs(d) > 1) scrollBy(0, d); }
  }

  const talkOf = (all) => all.filter((i) => i.t === 'me' || i.t === 'q' || i.t === 'note');
  // Once there is a read, the conversation it came from folds away above it.
  function talkFold(all) {
    const upTo = Math.min(...all.filter((i) => i.t === 'say').map((i) => i.n), Infinity);
    const list = talkOf(all).filter((i) => i.n < upTo - 1 || upTo === Infinity);
    return ['talkfold', list.map((i) => i.id), () => el('details', 'dt-old', el('summary', '', T.read.conversation), list.map(turnNode))];
  }
  // A question about the world or about humans in general, while only the own situation is open (DT-125): one line, and the pages that fit.
  const aside = (i) => el('div', 'dt-q dt-aside', el('p', '', T.chat.only_own + (i.news ? ' ' + T.chat.only_own_news : '')), i.care ? el('p', '', T.chat.only_own_care) : null,
    el('p', '', i.links.length ? T.chat.only_own_pages : T.chat.only_own_none), el('ul', '', (i.links.length ? i.links : [{ url: 'https://demismatch.com/decodes/', title: T.chat.only_own_all }]).map((l) => el('li', '', link(l.url, l.title), l.line ? el('span', '', l.line) : null))), el('p', '', T.chat.only_own_go));
  const turnNode = (i) => (i.t === 'me' ? bubble(i.text, i.picked && !/^[\d.,]+ \S+$/.test(i.text)) : i.t === 'note' ? el('div', 'dt-line', i.text) : i.aside ? aside(i) : el('div', 'dt-q', i.k ? el('small', '', fill(T.chat.counter, { n: i.k, max: Math.max(i.k, (view && view.max) || 5) })) : null, i.text));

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
    if (!doors.hidden) doors.replaceChildren(...(ways.length > 1 ? ways : []).map((d) => { const b = btn('dt-door', T.landing['door_' + d], () => { keep({ door: d }); draw(); }); b.setAttribute('aria-pressed', String(me.door === d)); return b; }),
      el('div', 'dt-doorline', T.landing['door_' + me.door + '_line'], me.door === 'world' ? el('p', '', T.landing.door_world_limit) : null));

    const door = (view && view.door) || me.door;
    const tail = [], flow = [];
    const v = pieces(all), says = all.filter((i) => i.t === 'say');
    const hasFree = Boolean(v.free && v.free.ready);
    const paid = Boolean(view && view.paid);
    const finished = Boolean(v.basis);
    const reading = paid && !finished && (st === 'reading' || st === 'stuck' || st === 'free_ready');
    const folded = hasFree || finished;
    // The read with the live check (live.js). Its items are there from the first line of the check on.
    const L = window.DT_LIVE, live = Boolean(L && all.some((i) => i.t === 'check'));

    if (folded) flow.push(talkFold(all));
    else {
      flow.push(['open', me.door, () => el('div', 'dt-q', T.chat['open_' + me.door])]);
      for (const i of talkOf(all)) flow.push([i.id, [i, view && view.max], () => turnNode(i)]);
    }
    const stop = all.find((i) => i.t === 'stop');
    if (stop) flow.push([stop.id, stop, () => el('div', '', el('div', 'dt-line stop', fill(stop.text, { restart: T.chat.menu_restart })), stop.paid ? el('div', 'dt-note', stop.refunded ? T.error.refund_sent : T.error.refund_not_sent) : null)]);
    const wideq = all.find((i) => i.t === 'wideq');
    const openWide = () => { keep({ wide: true }); history.pushState({ wide: 1 }, ''); draw(); scrollTo(0, 0); };

    const lastMe = all.filter((i) => i.t === 'me').pop(), there = Boolean(me.unsent && me.unsent.text && lastMe && !all.some((i) => i.t === 'q' && i.n > lastMe.n) && [me.unsent.text, tr.get(me.unsent.text)].includes(lastMe.text));
    if (me.unsent && !there && !(folded && st === 'free_ready')) flow.push(['unsent', me.unsent.cid, () => bubble(me.unsent.text || (me.unsent.wide ? T.chat.wide : T.chat.vague_said), me.unsent.picked || me.unsent.hard || me.unsent.wide)]);
    if (!stop && st === 'reading_free' && live && view && view.busy) { flow.push(['waitfree', 1, () => L.running(() => [...items.values()].filter((i) => !i.gone))]); if (all.some((i) => i.t === 'missing' || i.t === 'today')) flow.push(framed('freeread', 'rd lv', L.blocks(all))); }
    else if (!stop && reading && live && view && view.busy) flow.push(['waitfull', [view.work], () => work(T.wait.full)]);
    else if (!stop && (st === 'reading_free' || reading) && view && view.busy) flow.push(waiting(reading));
    else if (misses < 2 && (me.unsent || st === 'thinking' || (talking && !view)) && !finished) flow.push(['busy', 1, () => work(T.chat.reading)]);

    // Somebody who comes back lands on the read from before, and sees there how to begin another one.
    if (kept && view && !hasFree && !finished) kept = false;
    if (kept && !stop && !reading && (finished || (hasFree && st === 'free_ready'))) flow.push(['saved', 1, () => el('div', 'dt-ask dt-saved', el('p', '', T.chat.saved), btn('dt-btn', T.chat.saved_new, startOver))]);
    if (!stop && live && hasFree && !finished && !reading) {
      if (broken && st === 'free_ready') flow.push(['saved', ['pay', paying], () => el('div', 'dt-ask dt-saved', el('p', '', T.free.pay_cancelled), payButton())]);
      flow.push(framed('freeread', 'rd lv', L.blocks(all)));
      if (st === 'free_ready') {
        if (v.free.thin) { if (v.free.last) flow.push(['nomore', 1, () => el('p', 'dt-note', T.free.thin_last)]); else if (!me.unsent) flow.push(['tellmore', v.free.mores || 0, () => tellMore(v.free.mores || 0, all.filter((i) => i.t === 'mark').length)]); }
        else {
          flow.push(['offer', [v.free.more, paying], () => L.offer(v.free, payButton('pay'), [T.free.pay_line + ' ', link('../refunds.html', T.free.pay_back), ' ' + T.free.pay_cant + ' ', link('mailto:help@demismatch.com?subject=Decode%20Talk%20for%20%245', T.free.pay_five)])]);
          if (view.redos > 0 && !me.unsent) flow.push(['wrong', view.redos, wrongBox]);
        }
        flow.push(['until', view.dies, () => el('p', 'dt-note', fill(T.free.until, { time: clock(view.dies) }))]);
      }
    } else if (!stop && v.free && !finished && !reading) {
      if (broken && hasFree && st === 'free_ready') flow.push(['saved', ['pay', paying], () => el('div', 'dt-ask dt-saved', el('p', '', T.free.pay_cancelled), payButton())]);
      flow.push(framed('freeread', 'rd', R.free({ ...v.free, med: v.med, label: v.label })));
      if (hasFree && st === 'free_ready') {
        if (v.free.thin) { if (v.free.last) flow.push(['nomore', 1, () => el('p', 'dt-note', T.free.thin_last)]); else if (!me.unsent) flow.push(['tellmore', v.free.mores || 0, () => tellMore(v.free.mores || 0, v.free.m.length)]); }
        else {
        if (v.free.offer) flow.push(['offer', [v.free.offer, paying], () => offer(v.free)]);
        if (view.redos > 0 && !me.unsent) flow.push(['wrong', view.redos, wrongBox]);
        // The button at the bottom of the window belongs to the blurred part and comes into view with it, after the block.
        flow.push(nested('rest', 'rd-rest', [framed('restread', 'rd', R.full({ ...v, part: 'rest', more: null, med: '' })), ['stick', [paying], () => el('div', 'rd-stick', payButton('pay2'))]]));
        }
        flow.push(['until', view.dies, () => el('p', 'dt-note', fill(T.free.until, { time: clock(view.dies) }))]);
      }
    }
    if (!stop && (finished || reading) && v.free) {
      flow.push(live ? framed('fullread', 'rd lv', L.blocks(all, { paid: true, writing: !finished })) : framed('fullread', 'rd', R.full({ ...v, more: finished ? v.more : null })));
      if (finished) {
        if (!live) flow.push(['basis', [v.basis, door], () => R.basis(v.basis, door)]);
        else flow.push(['basis', v.basis, () => el('p', 'dt-note', fill(T.read.rests, { k: v.basis.rests.systems.length, w: R.num(v.basis.rests.works) }))]);
        const listed = listedIn(v);
        flow.push(['fq-h', 1, () => el('div', 'rd-after', R.part(T.followup.head))]);
        if (!says.length && st === 'full_ready' && view.followups === 3) flow.push(['fq-3', 1, () => el('p', 'rd-left', T.followup.start)]);
        for (const s of says) {
          const q = all.find((i) => i.id === 'me:' + s.id.slice(4));
          if (q) flow.push([q.id, q, () => bubble(q.text)]);
          flow.push([s.id, s, () => { const n = el('div', 'rd-after', R.answer(s, listed)); return n; }]);
          if (s.card) listed.add(s.card.s);
          flow.push([s.id + 'l', s.left, () => el('p', 'rd-left', s.left > 1 ? fill(T.followup.left, { n: s.left }) : s.left === 1 ? T.followup.left_one : T.followup.left_none)]);
        }
        const open = all.filter((i) => i.t === 'me').pop();
        if (st === 'answering' && open && !says.some((s) => s.id === 'say:' + open.id.slice(3))) flow.push([open.id, open, () => bubble(open.text)]);
        if (st === 'answering' || (me.unsent && finished)) flow.push(['busyans', 1, () => work(T.followup.working)]);
        tail.push(['keep', 1, () => el('section', 'rd-keep', el('h3', '', T.read.keep_head), el('p', '', T.read.keep), btn('', T.read.save, savePdf)), ]);
        tail.push(['made', 1, () => el('p', 'dt-note rd-noprint', T.read.made)]);
      }
    }
    if (misses >= 2 && !(view && view.busy && (view.status === 'reading_free' || reading))) flow.push(['offline', 1, () => el('div', 'dt-err', T.error.offline)]);
    // From the button straight to the questions; "Back" is the chat with its first question, and a way to the questions again (DT-126).
    if (wideq && wideq.first && st === 'asking' && !me.unsent) flow.push(['wideagain', 1, () => el('div', 'dt-under', btn('dt-chip quiet', T.wide.main_button, openWide))]);
    else if (wideq && st === 'asking' && !me.unsent) flow.push(['widemain', 1, () => el('div', '', el('div', 'dt-q', T.wide.main), el('div', 'dt-under', btn('dt-btn go', T.wide.main_button, openWide), btn('dt-chip quiet', T.wide.main_talk, () => say(T.wide.main_talk, { picked: true }))))]);
    const err = all.find((i) => i.t === 'error');
    if (err && !(view && view.busy)) flow.push(['err', [err.text, reading, err.over], () => (err.over ? el('div', 'dt-err', T.error.read_failed_twice + ' ' + (err.refunded ? T.error.refund_sent : T.error.refund_not_sent)) : el('div', 'dt-err', reading ? T.error.read_failed : err.text, el('br'), btn('dt-btn go', T.error.again, again)))]);
    if (notice && !broken) flow.push(['notice', notice, () => el('div', 'dt-err', notice)]);
    if (restarting) tail.push(['restart', 1, () => el('div', 'dt-ask', el('p', '', T.chat.menu_restart_ask), el('div', 'dt-under', btn('dt-btn go', T.chat.menu_restart_yes, () => {
      const old = me;
      restarting = false; notice = '';
      call('/talk/' + old.id + '/delete', {}).catch(() => {});
      kept = false;
      forget();
      draw();
    }), btn('dt-btn', T.chat.menu_restart_no, () => { restarting = false; draw(); })))]);
    const showWide = Boolean(me.wide && wideq && st === 'asking');
    if (me.wide && !showWide && view && !view.busy) keep({ wide: false });
    drawWide(showWide ? wideq : null);
    for (const id of ['thread', 'dock', 'after']) $(id).hidden = showWide;
    if (showWide) return;
    steady(() => {
      place($('thread'), flow);
      place($('after'), tail);
      drawDock();
      $('dock').classList.toggle('still', finished || hasFree);
    });
    paper(all, v, says, door, finished);
    follow(st, all, { finished, reading, hasFree });
  }

  // -- the PDF: the read first, the follow-up questions, how we know, the conversation last (DT-106) ----------------
  // It is drawn on its own, for paper only, so that nothing is folded and nothing of the page around it is in the way.
  let onPaper = '';
  function paper(all, v, says, door, finished) {
    const box = $('paper');
    if (!finished) { if (onPaper) { box.replaceChildren(); onPaper = ''; } return; }
    const sig = JSON.stringify([says.map((s) => s.id), v.basis.v, all.filter((i) => i.t === 'pc').length]);
    if (sig === onPaper) return;
    onPaper = sig;
    const listed = listedIn(v);
    box.replaceChildren(el('p', 'rd-title', el('b', '', T.read.paper_title), fill(T.read.paper_line, { date: new Date().toLocaleDateString(document.documentElement.lang === 'en' ? 'en-GB' : document.documentElement.lang, { day: 'numeric', month: 'long', year: 'numeric' }) })),
      el('article', 'rd', el('div', 'rd-fl', (all.some((i) => i.t === 'check') ? window.DT_LIVE.blocks(all, { paid: true }) : R.full(v)).map((b) => b[2]()))),
      ...(says.length ? [el('div', 'rd-after', R.part(T.followup.head), says.map((s) => { const q = all.find((i) => i.id === 'me:' + s.id.slice(4)); const n = [el('div', 'rd-talk', el('p', 'rd-me', q ? q.text : '')), R.answer(s, listed)]; if (s.card) listed.add(s.card.s); return n; }))] : []),
      v.basis.all ? R.basis(v.basis, door) : el('p', '', fill(T.read.rests, { k: v.basis.rests.systems.length, w: R.num(v.basis.rests.works) })),
      el('div', 'rd-after rd-talk', R.part(T.read.conversation_paper), talkOf(all).filter((i) => !says.length || i.n < Math.min(...says.map((s) => s.n)) - 1).map((i) => el('p', i.t === 'me' ? 'rd-me' : '', i.text))),
      el('p', 'rd-title', T.read.made));
    box.querySelectorAll('details').forEach((d) => { d.open = true; });
  }
  function savePdf() { const was = document.title; document.title = 'Decode Talk - ' + T.read.paper_title.toLowerCase(); print(); setTimeout(() => { document.title = was; }, 1000); }

  // The whole-life look: one page of short questions. The answers are kept on this device until they are sent.
  let wideFor = '', toTop = false;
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
      const head = q.group === kind ? null : el('div', 'dt-k', q.group);
      kind = q.group;
      if (q.unit) {
        const i = numberField(q.unit, String(given()[q.id] || ''), (x) => { const a = { ...given() }; if (x) a[q.id] = x; else delete a[q.id]; keep({ answers: a }); });
        return [head, ask(q.q, i.node)];
      }
      const chips = q.options.map((o) => { const b = btn('dt-chip', o, () => {
        const a = { ...given() };
        if (a[q.id] === o) delete a[q.id]; else a[q.id] = o;
        keep({ answers: a });
        chips.forEach((c) => c.setAttribute('aria-pressed', String(a[q.id] === c.textContent)));
      }); b.setAttribute('aria-pressed', String(given()[q.id] === o)); return b; });
      return [head, ask(q.q, el('div', 'dt-opts', chips))];
    });
    const note = el('textarea');
    note.id = 'wide-note'; note.rows = 2; note.value = me.wideNote || '';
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
    if (toTop) { toTop = false; scrollTo(0, 0); }
  }
  addEventListener('popstate', () => { if (me.wide) { keep({ wide: false }); draw(); } });

  // An amount is entered as a number (DT-116): the phone opens its number keys, the unit stands next to it, the field starts empty.
  function numberField(unit, value, onChange) {
    const i = el('input', 'dt-num');
    i.type = 'text'; i.inputMode = 'decimal'; i.autocomplete = 'off'; i.maxLength = 7; i.value = value;
    i.setAttribute('aria-label', T.chat.number_label + ', ' + unit);
    const read = () => { const x = i.value.trim().replace(',', '.'); return /^\d{1,4}(?:\.\d{1,2})?$/.test(x) ? x : ''; };
    i.addEventListener('input', () => { i.value = i.value.replace(/[^\d.,]/g, ''); onChange(read()); });
    return { node: el('div', 'dt-number', i, el('span', '', unit)), read, input: i };
  }

  // Moves the page to what is new, once for each new thing.
  let followed = '';
  function follow(st, all, { finished, reading, hasFree }) {
    if (restarting) return;
    const q = all.filter((i) => i.t === 'q').pop();
    const say_ = all.filter((i) => i.t === 'say').pop();
    const target = me.unsent && !hasFree && drawn.has('unsent') ? 'unsent'
      : st === 'asking' && q ? q.id
      : st === 'reading_free' ? 'waitfree'
      : st === 'free_ready' && !reading ? 'freeread'
      : reading ? 'waitfull'
      : finished ? (st === 'answering' ? 'busyans' : say_ ? 'me:' + say_.id.slice(4) : 'fullread')
      : st === 'stopped' ? 'stop' : '';
    if (!target || followed === target) return;
    const first = followed === '';
    const d = (first && drawn.get('saved')) || drawn.get(target);
    if (!d || !d.node.isConnected) return;
    followed = target;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || first;
    const y = d.node.getBoundingClientRect().top + scrollY - (/read$|^wait/.test(target) || d === drawn.get('saved') ? 12 : Math.round(innerHeight * 0.25));
    scrollTo({ top: Math.max(0, y), behavior: calm ? 'auto' : 'smooth' });
  }

  function grow(b) { b.style.height = 'auto'; b.style.height = Math.min(b.scrollHeight, innerHeight * 0.38) + 'px'; }
  const MIC = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/></svg>';
  const agreed = () => { const c = $('consent'); if (!c || c.checked) return true; $('consent-miss').hidden = false; c.focus(); return false; };
  let dockSig = '';
  const flatly = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function drawDock() {
    const dock = $('dock');
    const st = view ? view.status : 'new';
    const q = [...items.values()].filter((i) => i.t === 'q' && !i.gone).sort((a, b) => a.n - b.n).pop();
    const first = !me.id;
    const asks = Boolean(st === 'asking' && q);
    const ask = Boolean(st === 'full_ready' && view.followups > 0);
    const back_ = st === 'asking' && [...items.values()].some((i) => i.t === 'wideq' && i.first && !i.gone);
    const on = !me.unsent && !sending && (first || asks || ask || back_);
    const opts = asks && (Boolean(q.unit) || (Array.isArray(q.options) && q.options.length > 0));
    const showOpts = opts && noOptions !== q.id && (q.open || wantOptions === q.id);
    const sig = JSON.stringify([on, first, me.door, asks && q.id, showOpts, ask, view && view.followups, Boolean(mic), micNote, st === 'full_ready']);
    if (sig === dockSig) return;
    dockSig = sig;
    const had = document.activeElement && document.activeElement.id === 'box';
    const ticked = $('consent') && $('consent').checked;
    if (!on) { dock.replaceChildren(); return; }
    const t = el('textarea');
    t.id = 'box'; t.rows = innerWidth < 560 ? 2 : 1; t.value = me.draft || '';
    t.placeholder = first || back_ || (asks && q.aside) ? T.chat.box : asks ? T.chat.box_answer : T.followup.box;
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
    const kids = [el('div', 'dt-box', t, m, s)], none = (o) => flatly(o) === flatly(T.chat.options_none);
    if (micNote) kids.push(el('div', 'dt-priv', micNote));
    const hide = () => { wantOptions = ''; noOptions = q.id; drawDock(); };
    if (showOpts && q.unit) {
      const f = numberField(q.unit, '', (x) => { go_.disabled = !x; });
      const go_ = btn('dt-btn go', T.chat.send, () => { const x = f.read(); if (x) say(x + ' ' + (Number(x) === 1 ? q.unit.replace(/^people$/, 'person').replace(/s$/, '') : q.unit), { picked: true }); });
      go_.disabled = true;
      f.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && f.read()) { e.preventDefault(); go_.click(); } });
      f.node.append(go_);
      kids.push(f.node, el('div', 'dt-under', btn('dt-chip quiet', T.chat.number_none, () => say(T.chat.number_none, { picked: true }))));
    } else if (showOpts && q.many) {
      const short = q.options.length > 6 && q.options.every((o) => o.length < 15);   // ten feelings stand two by two, so that the button is in sight
      const on = new Set();
      const send_ = btn('dt-btn go', T.chat.send_tapped, () => { if (on.size) say(q.options.filter((o) => on.has(o)).join(' / '), { picked: true }); });
      send_.disabled = true;
      kids.push(el('div', 'dt-priv', T.chat.many), el('div', 'dt-opts' + (short ? ' two' : ''), q.options.filter((o) => !none(o)).map((o) => { const b = btn('dt-chip', o, () => { if (on.has(o)) on.delete(o); else on.add(o); b.setAttribute('aria-pressed', String(on.has(o))); send_.disabled = !on.size; }); b.setAttribute('aria-pressed', 'false'); return b; })), el('div', 'dt-under', send_, btn('dt-chip quiet', T.chat.options_none, () => say(T.chat.options_none, { picked: true }))));
    } else if (showOpts) kids.push(el('div', 'dt-opts', q.options.filter((o) => !none(o)).map((o) => btn('dt-chip', o, () => say(o, { picked: true }))), btn('dt-chip quiet', T.chat.options_none, () => { if (q.open) return say(T.chat.options_none, { picked: true }); hide(); $('box').focus(); })));
    if (showOpts && q.open) kids.push(...kids.splice(0, micNote ? 2 : 1));   // who taps gets the answers first and the box to type under them
    if (asks && !q.aside) kids.push(el('div', 'dt-under', opts && !q.open ? btn('dt-chip', showOpts ? T.chat.options_hide : T.chat.options, () => { if (showOpts) hide(); else { noOptions = ''; wantOptions = q.id; drawDock(); } }) : null, btn('dt-chip quiet', T.chat.skip, () => say(T.chat.skipped, { picked: true }))));
    if (first) {
      if (me.door === 'situation') kids.push(el('div', 'dt-under', btn('dt-chip quiet', T.chat.vague, () => { if (agreed()) say('', { hard: true, picked: true }); }), btn('dt-chip quiet', T.chat.wide, () => { if (agreed()) { keep({ wide: true }); history.pushState({ wide: 1 }, ''); toTop = true; say('', { wide: true, picked: true }); } })));
      const c = el('input');
      c.type = 'checkbox'; c.id = 'consent'; c.checked = Boolean(ticked);
      const miss = el('div', 'dt-err', T.chat.consent_missing);
      miss.id = 'consent-miss'; miss.hidden = true; miss.setAttribute('role', 'alert');
      c.addEventListener('change', () => { if (c.checked) miss.hidden = true; });
      kids.push(el('label', 'dt-consent', c, el('span', '', T.chat.consent)), miss, el('div', 'dt-priv', T.chat.privacy_short + ' ', link('../privacy.html', T.chat.menu_privacy), ' · ', link('../how-it-works/', T.chat.menu_how)), el('div', 'dt-priv', T.landing.legal));
    }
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
    if (!view || !view.began) return;
    const s = Math.max(0, Math.round((Date.now() + view.skew - view.began) / 1000));
    const text = (s < 60 ? fill(T.wait.seconds, { s }) : fill(T.wait.minutes, { m: Math.floor(s / 60), s: s % 60 })) + (s > 360 ? ' · ' + T.wait.slow : '');
    document.querySelectorAll('.clock').forEach((c) => { c.textContent = text; });
  }, 1000);
  function startOver() { restarting = true; draw(); const n = drawn.get('restart'); if (n) n.node.scrollIntoView({ block: 'center' }); }
  $('restart').addEventListener('click', startOver);

  // Back from the payment page.
  const cs = asked.get('paid');
  if (asked.has('paid') || asked.has('door') || asked.has('cancelled')) history.replaceState(null, '', location.pathname);
  // A reload or the back button is the same visit, and a read that is made after the page opened is no read from before (W-01, W-29).
  kept = Boolean(me.id && !cs && !broken && (performance.getEntriesByType('navigation')[0] || {}).type === 'navigate');
  draw();
  if (me.id && cs) { paying = true; call('/talk/' + me.id + '/paid', { checkoutSessionId: cs }, 20000).catch(() => {}).finally(() => { paying = false; look(); }); }
  if (me.id) look(); else if (me.unsent) send(me.unsent);
  // The two other ways in show only when the server has them open.
  if (!me.id && !me.unsent) call('/config').then((r) => {
    ways = DOORS.filter((d) => d === 'situation' || (r.doors && r.doors[d]));
    if (ways.length > 1 && !me.id && !me.unsent) { me.door = ways.includes(wanted) ? wanted : 'situation'; draw(); }
  }).catch(() => {});
})();
