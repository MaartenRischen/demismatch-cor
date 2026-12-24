// Decode Talk, how a read is drawn: free, full, follow-up answers and on paper. The shape is the one of the five approved reads
// (demismatch-workspace, cor-needs/decode-talk-overhaul/by-hand/five-2026-12-22/lib.py). Every class starts with "rd-".
// It gets pieces of text from the server and prints around them what is the same in every read. It makes nothing up and picks nothing.
window.DT_READ = (() => {
  'use strict';
  const T = () => window.DT_STRINGS.read;
  // {{N}} is a number with a capital: only where the line begins with it. In another language it can stand in the middle.
  const fill = (s, v) => String(s).replace(/\{\{(\w+)\}\}/g, (_, k, at) => { const x = k === 'N' && at && v.n != null ? v.n : v[k]; return x == null ? '' : x; });
  const el = (tag, cls, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat(3)) if (k != null && k !== false && k !== '') e.append(k);
    return e;
  };
  const svg = (s) => { const t = document.createElement('template'); t.innerHTML = s; return t.content.firstElementChild; };
  const ICON = {
   "get-mis": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\" fill=\"none\" stroke=\"#3a1218\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"18\" y=\"7\" width=\"38\" height=\"17\" rx=\"4\" fill=\"#f2e8cf\"/><rect x=\"13\" y=\"22\" width=\"38\" height=\"17\" rx=\"4\" fill=\"#f2e8cf\"/><rect x=\"8\" y=\"37\" width=\"38\" height=\"19\" rx=\"4\" fill=\"#dca93a\"/><path d=\"M24 46.5H39\"/><circle cx=\"16.5\" cy=\"46.5\" r=\"3\" fill=\"#3a1218\"/></svg>",
   "get-small": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\" fill=\"none\" stroke=\"#3a1218\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M7 14H31M7 23H23M7 32H18\"/><circle cx=\"37\" cy=\"33\" r=\"15\" fill=\"#f2e8cf\"/><circle cx=\"37\" cy=\"33\" r=\"5\" fill=\"#dca93a\"/><path d=\"M48 44L58 55\" stroke-width=\"5\"/></svg>",
   "get-part": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\" fill=\"none\" stroke=\"#3a1218\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"22\" cy=\"15\" r=\"7\" fill=\"#dca93a\"/><path d=\"M10 55V38Q10 27 22 27T34 38V55\"/><path d=\"M34 37L47 30\"/><rect x=\"45\" y=\"17\" width=\"12\" height=\"38\" rx=\"3\" fill=\"#f2e8cf\"/><circle cx=\"50\" cy=\"37\" r=\"1.6\" fill=\"#3a1218\"/></svg>",
   "get-cor": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\" fill=\"none\" stroke=\"#3a1218\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"8\" y=\"8\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"20.5\" y=\"8\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#dca93a\" stroke-width=\"2\"/><rect x=\"33\" y=\"8\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"45.5\" y=\"8\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"8\" y=\"25\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#dca93a\" stroke-width=\"2\"/><rect x=\"20.5\" y=\"25\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"33\" y=\"25\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"45.5\" y=\"25\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#dca93a\" stroke-width=\"2\"/><rect x=\"8\" y=\"42\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"20.5\" y=\"42\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/><rect x=\"33\" y=\"42\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#dca93a\" stroke-width=\"2\"/><rect x=\"45.5\" y=\"42\" width=\"8.5\" height=\"13\" rx=\"2\" fill=\"#f2e8cf\" stroke-width=\"2\"/></svg>",
   "get-ask": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\" fill=\"none\" stroke=\"#3a1218\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M8 12H56V44H30L18 55V44H8Z\" fill=\"#f2e8cf\"/><path d=\"M26 23Q26 18 32 18T38 23.5Q38 27 32 29.5V32\"/><circle cx=\"32\" cy=\"37.5\" r=\"1.2\" fill=\"#3a1218\"/></svg>",
   "after": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><g stroke=\"none\"><path d=\"M37 29.1V37H49.6A11.2 11.2 0 0 1 60.8 48.2V95H50.4V153H35.2V102H28.8V153H13.6V95H3.2V48.2A11.2 11.2 0 0 1 14.4 37H27V29.1A14 14 0 1 1 37 29.1Z\" transform=\"translate(4.05 18) scale(0.25)\" fill=\"var(--ink,#3a1218)\"/><path d=\"M22 34L28.5 34\" fill=\"none\" stroke=\"var(--good,#2d6b6b)\" stroke-width=\"2.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M34 34L28.5 37.41L28.5 30.59Z\" fill=\"var(--good,#2d6b6b)\"/><circle cx=\"48\" cy=\"34\" r=\"13\" fill=\"none\" stroke=\"var(--good,#2d6b6b)\" stroke-width=\"2.4\"/><path d=\"M10 20C2 20 2 10 7 5C8 9 10 8 10 1C17 6 19 20 10 20Z\" transform=\"translate(39.8 25.6) scale(0.82)\" fill=\"var(--gold,#c4962c)\"/></g></svg>",
   "weigh": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><g stroke=\"none\"><path d=\"M32 12V52M22 52H42\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M12 13L52 23\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"32\" cy=\"12\" r=\"2.6\" fill=\"var(--ink,#3a1218)\"/><path d=\"M12 13V25M52 23V35\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M4 25H20\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M44 35H60\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M37 29.1V37H49.6A11.2 11.2 0 0 1 60.8 48.2V95H50.4V153H35.2V102H28.8V153H13.6V95H3.2V48.2A11.2 11.2 0 0 1 14.4 37H27V29.1A14 14 0 1 1 37 29.1Z\" transform=\"translate(8.86 9) scale(0.1)\" fill=\"var(--ink,#3a1218)\"/><rect x=\"47\" y=\"22\" width=\"10\" height=\"12\" rx=\"2\" fill=\"var(--ink,#3a1218)\" stroke=\"none\" stroke-width=\"0\"/></g></svg>",
   "ideal": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><g stroke=\"none\"><circle cx=\"32\" cy=\"38\" r=\"26\" fill=\"var(--good,#2d6b6b)\" opacity=\".17\"/><circle cx=\"32\" cy=\"38\" r=\"17.16\" fill=\"var(--good,#2d6b6b)\" opacity=\".22\"/><path d=\"M37 29.1V37H49.6A11.2 11.2 0 0 1 60.8 48.2V95H50.4V153H35.2V102H28.8V153H13.6V95H3.2V48.2A11.2 11.2 0 0 1 14.4 37H27V29.1A14 14 0 1 1 37 29.1Z\" transform=\"translate(3.89 22) scale(0.22)\" fill=\"var(--ink,#3a1218)\"/><path d=\"M37 29.1V37H49.6A11.2 11.2 0 0 1 60.8 48.2V95H50.4V153H35.2V102H28.8V153H13.6V95H3.2V48.2A11.2 11.2 0 0 1 14.4 37H27V29.1A14 14 0 1 1 37 29.1Z\" transform=\"translate(16.89 22) scale(0.22)\" fill=\"var(--ink,#3a1218)\"/><path d=\"M10 20C2 20 2 10 7 5C8 9 10 8 10 1C17 6 19 20 10 20Z\" transform=\"translate(28 40) scale(0.8)\" fill=\"var(--gold,#c4962c)\"/><path d=\"M37 29.1V37H49.6A11.2 11.2 0 0 1 60.8 48.2V95H50.4V153H35.2V102H28.8V153H13.6V95H3.2V48.2A11.2 11.2 0 0 1 14.4 37H27V29.1A14 14 0 1 1 37 29.1Z\" transform=\"translate(40.89 22) scale(0.22)\" fill=\"var(--ink,#3a1218)\"/><path d=\"M37.5 35.1V41H48A10 10 0 0 1 58 51V92H49V147H35V100H29V147H15V92H6V51A10 10 0 0 1 16 41H26.5V35.1A17 17 0 1 1 37.5 35.1Z\" transform=\"translate(54.15 36) scale(0.14)\" fill=\"var(--ink,#3a1218)\"/></g></svg>",
   "real": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><g stroke=\"none\"><path d=\"M3 61V51H24V41H45V31H61V61Z\" fill=\"var(--ink,#3a1218)\" opacity=\"0.24\"/><path d=\"M37 29.1V37H49.6A11.2 11.2 0 0 1 60.8 48.2V95H50.4V153H35.2V102H28.8V153H13.6V95H3.2V48.2A11.2 11.2 0 0 1 14.4 37H27V29.1A14 14 0 1 1 37 29.1Z\" transform=\"translate(6.73 21) scale(0.2)\" fill=\"var(--ink,#3a1218)\"/><path d=\"M24 28Q30 18 38 24\" fill=\"none\" stroke=\"var(--good,#2d6b6b)\" stroke-width=\"2.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M35 19L42 27L33.5 28Z\" fill=\"var(--good,#2d6b6b)\"/></g></svg>",
   "know": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><g stroke=\"none\"><rect x=\"8\" y=\"6\" width=\"34\" height=\"46\" rx=\"2.5\" fill=\"var(--card,var(--parchment-soft,#f2e8cf))\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"2.4\"/><path d=\"M13 12.5H37\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M13 22H37\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M13 31.5H37\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M13 41H30.1\" fill=\"none\" stroke=\"var(--ink,#3a1218)\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"46\" cy=\"46\" r=\"12\" fill=\"var(--good,#2d6b6b)\"/><path d=\"M40 46.5L44.2 51.06L52.6 41.1\" fill=\"none\" stroke=\"var(--card,var(--parchment-soft,#f2e8cf))\" stroke-width=\"3.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></g></svg>"
  };
  const num = (n) => Number(n || 0).toLocaleString(document.documentElement.lang === 'en' ? 'en-US' : document.documentElement.lang || 'en-US');
  const words = (n) => (T().numbers[n] || String(n));
  const Words = (n) => { const w = words(n); return w[0].toUpperCase() + w.slice(1); };
  const many = (one, more, n) => fill(n === 1 ? one : more, { n: words(n), N: Words(n) });

  // Text of a read: paragraphs, and "This week:" in bold where an answer ends with it.
  const paras = (t, cls = '') => String(t || '').split(/\n+/).filter(Boolean).map((x) => {
    if (/^- /.test(x)) return el('p', (cls + ' rd-item').trim(), x.slice(2));   // one of a list
    const m = x.match(/^(This week|Today|Tomorrow):/) || (document.documentElement.lang !== 'en' && x.match(/^\p{Lu}[\p{L}' ]{2,22}:/u));
    return el('p', cls, m ? el('b', '', m[0]) : null, m ? x.slice(m[0].length) : x);
  });
  const go = (url, text, dim) => { if (dim || !url) return el('u', '', text); const a = el('a', '', text); a.href = url; a.target = '_blank'; a.rel = 'noopener'; return a; };
  const big = (t) => { const s = String(t || ''); return s.charAt(0).toLocaleUpperCase() + s.slice(1); };   // a heading that begins with a number word
  const part = (title, icon) => el('h2', 'rd-pt', icon ? svg(ICON[icon]) : null, el('span', '', big(title)));
  const arrow = () => { const a = el('div', 'rd-ar', svg('<svg width="18" height="20" viewBox="0 0 18 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2v14M4 11l5 6 5-6"/></svg>')); a.setAttribute('aria-hidden', 'true'); return a; };

  // The studies under a system, in the form of the decode pages (DT-123; DP-070 to DP-072, DP-084, DP-085 and DP-088). At every mention: where the
  // evidence is filed (the first time in a read, first = 2, with what Cor is), and under it the line with the number of studies, which opens the fixed short list. On paper the list is printed the first time only (rd-ag). The list comes from the server as it is.
  function record(c, first, dim) {
    if (!c) return null;
    // In another language the system has its everyday name in that language, as in the rest of the read.
    const line = fill(T().cor, { code: c.s, name: document.documentElement.lang === 'en' ? c.name : c.plain, n: num(c.n) });
    const cls = 'rd-pld' + (first ? '' : ' rd-ag'), lead = el('p', 'rd-fl2', first === 2 ? T().filed_first : T().filed);
    if (dim) return [lead, el('div', cls, el('p', 'rd-sum', line))];
    if (!c.studies || !c.studies.length) return [lead, el('p', 'rd-cor', go(c.url, line))];
    return [lead, el('details', cls, el('summary', '', line), el('p', '', fill(T().pillars, { n: num(c.n), about: c.about }) + ' ', go(c.all, T().pillars_link)),
      el('ul', '', c.studies.map((s) => el('li', '', go(s.url, s.by + ' ' + s.year + '. ' + s.title), s.journal ? [' ', el('i', '', s.journal)] : null))))];
  }
  const page = (l) => (l ? el('p', 'rd-lk', go(l.url, l.title), ' ' + l.line) : null);
  const box = (cls, ...kids) => el('section', 'rd-b ' + cls, el('div', 'rd-bd', ...kids));

  function mismatch(p, i, o) {
    return el('section', 'rd-b' + (i ? '' : ' rd-big'), el('div', 'rd-n', String(i + 1)), el('div', 'rd-bd',
      el('span', 'rd-tag', i || o.thin ? T().tag : T().tag_first), el('h3', '', p.title),
      el('div', 'rd-vs', el('p', '', el('b', '', T().evolved), p.then), el('p', '', el('b', '', o.life), p.now)),
      el('div', 'rd-wy', paras(p.why), i || !p.first || o.alone ? null : paras(p.first)), p.card ? el('p', 'rd-sys', el('b', '', p.card.plain), ' ' + p.card.age) : null, record(p.card, o.list(p), p.dim), p.dim ? null : page(p.link)));
  }
  function scale(p) {
    const s = svg('<svg class="rd-scale" viewBox="0 -2 372 228" role="img"><path d="M186 46V214M156 218H216" stroke="#3a1218" stroke-width="7" stroke-linecap="round" fill="none"/><path d="M76 72L296 34" stroke="#3a1218" stroke-width="6" stroke-linecap="round"/><circle cx="186" cy="53" r="9" fill="#dca93a"/><path d="M76 72L30 146H122Z" stroke="#3a1218" stroke-width="2.4" fill="none" stroke-linejoin="round"/><path d="M22 146Q76 178 130 146Z" fill="#3a1218"/><path d="M296 34L250 108H342Z" stroke="#3a1218" stroke-width="2.4" fill="none" stroke-linejoin="round"/><path d="M242 108Q296 140 350 108Z" fill="#3a1218"/><rect x="50" y="111" width="52" height="34" rx="5" fill="#dca93a" stroke="#3a1218" stroke-width="2"/><rect x="281" y="87" width="30" height="20" rx="5" fill="#dca93a" stroke="#3a1218" stroke-width="2"/><text x="76" y="198" text-anchor="middle" font-size="16" font-weight="600" fill="#3a1218"></text><text x="76" y="217" text-anchor="middle" font-size="16" fill="#3a1218"></text><text x="296" y="162" text-anchor="middle" font-size="16" font-weight="600" fill="#3a1218"></text><text x="296" y="181" text-anchor="middle" font-size="16" fill="#3a1218"></text></svg>');
    [p.a.name, p.a.under, p.b.name, p.b.under].forEach((t, i) => {
      const n = s.querySelectorAll('text')[i];
      n.textContent = t;
      // A long label is set smaller instead of running out of the picture.
      if (String(t).length > 20) { n.setAttribute('textLength', '146'); n.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
    });
    if (p.dim) { s.removeAttribute('role'); s.setAttribute('aria-hidden', 'true'); } else s.setAttribute('aria-label', fill(T().scale_label, { a: p.a.name, b: p.b.name }));
    return s;
  }
  const way = (w, on) => el('section', on ? 'rd-on' : '', el('h3', '', w.name), el('b', '', T().brings), el('p', '', w.brings), el('b', '', T().costs), el('p', '', w.costs), on ? el('em', '', T().pick) : null);
  const step = (p, i) => el('section', '', el('i', '', String(i + 1)), el('div', '', el('h3', '', p.do), paras(p.how), p.say ? el('p', 'rd-say', el('b', '', T().say + ':'), ' "' + p.say + '"') : null, p.or ? el('p', 'rd-or', el('b', '', T().or + ':'), ' ' + p.or) : null));
  const GROUP = { Safety: 'body', Food: 'body', Health: 'body', Sex: 'kin', Partner: 'kin', Family: 'kin', Belonging: 'ppl', Standing: 'ppl', Reciprocity: 'ppl', Resources: 'have', Home: 'have', Information: 'know', Skills: 'know' };
  const chip = (t, on) => el('span', 'rd-g-' + (GROUP[t] || 'have') + (on ? ' rd-on' : ''), (T().topics || {})[t] || t);

  const label = (door, k) => T()[door + '_' + k] || T()[k];
  function message(door, n, answer, thin) {
    if (door === 'science') return answer ? String(answer.title).replace(/[.]*$/, '.') : '';
    if (thin) return T().msg + ' ' + (n ? T().msg_one_yet : T().msg_none_yet);
    const w = door === 'world';
    return T()[w ? 'msg_world' : 'msg'] + ' ' + (n ? many(T()[w ? 'msg_world_one' : 'msg_one'], T()[w ? 'msg_world_many' : 'msg_many'], n) : T().msg_none);
  }

  // The whole read as a list of blocks: [key, what it was made from, how to make it]. The page draws a block again only when what it was made
  // from has changed. get(key) gives a piece; one that is not ready yet is filler (dim) and stands blurred in its place.
  // v: { door, count, get, small, steps, part: 'all' | 'rest', writing }
  function full(v) {
    const out = [], add = (key, src, make) => out.push([key, src, make]);
    const { door, get } = v, science = door === 'science';
    const listed = new Set();
    const first = (p) => { const s = p && p.card && !p.dim && p.card.s; if (!s || listed.has(s)) return Boolean(p && p.dim); listed.add(s); return listed.size === 1 ? 2 : true; };
    const wrap = (p, node) => { if (p.dim) { node.classList.add('rd-dim'); node.setAttribute('aria-hidden', 'true'); } return node; };
    const head = (k, icon, ar) => add('h-' + k, [door, k], () => (ar ? el('div', '', arrow(), part(label(door, k), icon)) : part(label(door, k), icon)));
    const plain = (k, p, cls, extra) => { const l = first(p); add(k, [p, l], () => wrap(p, box(cls || 'rd-pl', paras(p.text), extra ? extra(p) : null, record(p.card, l, p.dim), p.dim ? null : page(p.link)))); };
    const all = v.part !== 'rest';

    const sf = get('safe');
    if (sf && sf.today && all) add('today', sf, () => today(sf));
    if (all) add('msg', [v.count, get('answer')], () => el('p', 'rd-msg', message(door, v.count, get('answer'))));
    if (v.label && all && door !== 'situation') add('label', v.label, () => named(v.label));
    if (science) for (const k of ['answer', 'works', 'then', 'old', 'now']) { const p = get(k); if (p && (all || p.dim)) { head(k); plain(k, p); } }
    // A mismatch keeps the number it had in the free read, also where that one is not drawn again.
    const ms = v.m.map((s, i) => [get('m:' + s), i]).filter((x) => x[0]);
    if (ms.length && all) add('h-m', [v.count, door], () => part(many(label(door, 'm_one'), label(door, 'm_many'), ms.length)));
    const more = () => { const p = get('deep'); if (!p || (!all && !p.dim)) return; const l = first(p); add('deep', [p, l], () => wrap(p, box('rd-pl', el('h3', '', T().deep), paras(p.text), record(p.card, l, p.dim)))); };
    ms.forEach(([p, i], at) => { if (!all && !p.dim) { if (!at) more(); return; } const l = first(p); add('m:' + p.s, [p, i, l], () => wrap(p, mismatch(p, i, { life: label(door, 'life'), alone: ms.length === 1, list: () => l }))); if (!at) more(); });
    if (sf && !sf.today && (all || sf.dim)) add('safe', sf, () => box('rd-pl rd-care', el('h3', '', T().safe), paras(sf.text)));
    const ask = get('ask');
    if (ask && (all || ask.dim)) { add('h-ask', ask.head, () => part(ask.head)); plain('ask', ask); }
    const wh = get('whole');
    if (wh) { head('whole'); plain('whole', wh); }
    if (v.label && all && door === 'situation') add('label', v.label, () => named(v.label));
    if (v.small.length) { head('small'); const ps = v.small.map(get).filter(Boolean), sys = ps.filter((p, i) => p.card && ps.findIndex((x) => x.card && x.card.s === p.card.s) === i).slice(0, 3), marks = new Map(sys.map((p) => [p, first(p)])); add('small', [ps, [...marks.values()]], () => { const n = box('rd-pl rd-sm', ps.map((p) => { const b = [el('h3', '', p.said), ...paras(p.means)]; if (p.dim) b.slice(1).forEach((x) => { x.classList.add('rd-blur'); x.setAttribute('aria-hidden', 'true'); }); return b; }), sys.map((p) => record(p.card, marks.get(p), p.dim))); return n; }); }
    const tp = get('topics');
    if (tp) add('topics', tp, () => wrap(tp, el('section', 'rd-ab', el('b', '', T().about), el('p', 'rd-ch', tp.main.map((t) => chip(t, true)), tp.also.map((t) => chip(t))), el('p', '', tp.text))));
    const af = get('after');
    // A read about the world speaks of "their brains"; when the text says "your brain", the heading over it does too.
    const whose = (p) => (door === 'world' && /\byour brain\b/i.test(p.text || '') ? 'situation' : door);
    const headOf = (p, k) => { const d = whose(p); add('h-' + k, [d, k], () => el('div', '', arrow(), part(label(d, k), k))); };
    if (af) { headOf(af, 'after'); plain('after', af); }
    const sc = get('scale');
    if (sc) {
      headOf(sc, 'weigh');
      const l = first(sc);
      add('scale', [sc, l], () => wrap(sc, el('div', '', el('p', 'rd-in', label(door, 'weighs') + ' ' + sc.question), scale(sc), el('div', 'rd-ways', way(sc.a, true), way(sc.b)), box('rd-pl', paras(sc.text), record(sc.card, l, sc.dim)))));
    }
    const tk = get('takes');
    if (tk || v.med) { head('takes'); add('takes', [tk, v.med], () => { const n = box('rd-pl', tk ? paras(tk.text) : null, v.med ? medicine(v.med) : null); return tk ? wrap(tk, n) : n; }); }
    for (const [k, cls] of [['fits', 'rd-ok'], ['own', 'rd-own']]) { const p = get(k); if (p) { add('h-' + k, [door, k], () => part(label(door, k))); plain(k, p, cls); } }
    const ag = get('against');
    if (ag) { head('against'); plain('against', ag); }
    const id = get('ideal');
    if (id) { head('ideal', 'ideal', true); add('ideal', id, () => wrap(id, el('section', 'rd-ideal', el('small', '', T().ideal_aside), paras(id.text)))); }
    const steps = v.steps.map((k) => [get(k), Number(k.split(':')[1])]).filter((x) => x[0]);
    if (steps.length) { head('steps', 'real', true); steps.forEach(([p, i]) => { if (all || p.dim) add('step:' + i, [p, i], () => wrap(p, el('div', 'rd-st', step(p, i)))); }); }
    if (v.more) add('more', v.more, () => el('div', '', part(T().more), document.documentElement.lang === 'en' ? null : el('p', '', T().more_english), el('div', 'rd-ro', v.more.map((l) => { const a = go(l.url, ''); a.append(el('b', '', l.title), el('span', '', l.line)); return a; }))));
    return out;
  }
  // What a label and a disease are: fixed text, whole and open.
  const named = (b) => box('rd-pl rd-care', el('h3', '', b.head), paras(b.text));
  // The fixed text, whole and folded (DT-094, DT-110).
  const medicine = (t) => el('details', 'rd-fold', el('summary', '', T().med_head), ...paras(t, 'rd-med'));

  // A doctor today (DT-128): one quiet line above the read, without a heading, and no part of what the page makes.
  const today = (p) => el('p', 'rd-today', T().today_lead + ' ' + p.today + ' ' + T().today_not + (p.now ? '' : ' ' + T().today_worse));

  // The free read: the first mismatch whole, the names of the others, the answer to what they asked, one thing to do.
  function free(f) {
    const out = [], add = (key, src, make) => out.push([key, src, make]), science = f.door === 'science';
    const listed = new Set(), first = (p) => { const s = p && p.card && p.card.s; if (!s || listed.has(s)) return false; listed.add(s); return listed.size === 1 ? 2 : true; };
    const answer = f.head.find((p) => p.t === 'answer');
    if (f.safe && f.safe.today) add('f-today', f.safe, () => today(f.safe));
    if (f.ready || science) add('f-msg', [f.m.length, answer], () => el('p', 'rd-msg', message(f.door, f.m.length, answer, f.thin)));
    if (f.label && f.door !== 'situation') add('f-label', f.label, () => named(f.label));
    if (science) for (const p of f.head) { const l = first(p); add('f-h-' + p.t, p.t, () => part(label('science', p.t))); add('f-' + p.t, [p, l], () => box('rd-pl', paras(p.text), record(p.card, l), page(p.link))); }
    if (f.m.length && f.ready) add('f-h', [f.m.length, f.thin], () => part(many(f.thin ? T().m_one_yet : label(f.door, 'm_one'), label(f.door, 'm_many'), f.m.length)));
    const whole = f.m.filter((p) => p.why), rest = f.m.filter((p) => !p.why);
    whole.forEach((p, i) => { const l = first(p); add('f-m:' + p.s, [p, l, f.thin, f.m.length], () => mismatch(p, i, { life: label(f.door, 'life'), alone: f.m.length === 1, thin: f.thin, list: () => l })); });
    if (rest.length && f.ready) add('f-rest', rest, () => el('ol', 'rd-lock', rest.map((p, i) => el('li', '', el('i', '', String(whole.length + i + 1)), el('b', '', p.title)))));
    if (f.safe && !f.safe.today) add('f-safe', f.safe, () => box('rd-pl rd-care', el('h3', '', T().safe), paras(f.safe.text)));
    if (f.ask) { const l = first(f.ask); add('f-ask', [f.ask, l], () => box('rd-pl rd-care', el('h3', '', f.ask.head), paras(f.ask.text), record(f.ask.card, l), page(f.ask.link))); }
    if (f.label && f.door === 'situation') add('f-label', f.label, () => named(f.label));
    if (f.med) { add('f-h-takes', 1, () => part(T().takes)); add('f-takes', f.med, () => box('rd-pl', medicine(f.med))); }
    if (f.step) {
      add('f-h-step', 1, () => part(label(f.door, 'one_step')));
      add('f-step', f.step, () => el('div', 'rd-st', step(f.step, 0)));
    }
    return out;
  }

  // Everything the full read adds, in one block right under the one thing to do now (DT-120). The rows come from the rough version on the
  // server: how many, the two sides of the scale, two of the small things by name. A part this read does not have has no row.
  const lines = (k) => window.DT_STRINGS.free[k];
  function getRows(f) {
    const o = f.offer, d = f.door === 'situation' ? '' : f.door + '_', has = new Set(o.has), out = [];
    const row = (icon, key, v = {}, text) => { const l = lines(d + key) || lines(key); if (l) out.push([icon, fill(l[0], v), fill(text || l[1], v)]); };
    const n = (k) => ({ n: words(k), N: Words(k) });
    // First the two sharpest things of the full read, each as its own line, with the part it stands in.
    const at = { others: o.others === 1 ? 'get_mis_one' : 'get_mis', part: has.has('own') && has.has('fits') ? 'get_part' : has.has('own') ? 'get_part_own' : 'get_part_fits', steps: o.steps === 1 ? 'get_real_one' : 'get_real', ...Object.fromEntries(['works', 'then', 'old', 'now', 'deep', 'after', 'against', 'whole', 'small'].map((k) => [k, 'get_' + k])), scale: 'get_weigh' };
    const icon = { others: 'get-mis', part: 'get-part', against: 'get-part', steps: 'real', then: 'after', old: 'after', now: 'ideal', after: 'after', small: 'get-small', scale: 'weigh' };
    for (const x of o.top || []) { const l = lines(d + at[x.in]) || lines(at[x.in]); if (l) out.push([icon[x.in] || 'know', x.line, fill(lines('get_top'), { part: ['others', 'part', 'steps'].includes(x.in) ? fill(l[0], n(x.in === 'steps' ? o.steps : o.others)) : label(f.door, x.in === 'scale' ? 'weigh' : x.in) }), 'top']); }
    if (has.has('whole')) row('know', 'get_whole', { about: o.whole }, o.whole ? '' : lines('get_whole_plain'));
    const own = o.lines || {};   // one line for each part, in this person's own things
    if (has.has('works')) row('know', 'get_works', {}, own.works);
    if (has.has('then')) row('after', 'get_then', {}, own.then);
    if (has.has('old')) row('after', 'get_old', {}, own.old);
    if (has.has('now')) row('ideal', 'get_now', {}, own.now);
    if (has.has('deep')) row('know', 'get_deep', {}, own.deep);
    if (o.others) row('get-mis', o.others === 1 ? 'get_mis_one' : 'get_mis', n(o.others), own.others);
    if (has.has('scale')) row('weigh', 'get_weigh', o.scale ? { a: o.scale[0], b: o.scale[1] } : {}, own.scale || (o.scale ? '' : lines('get_weigh_plain')));
    if (has.has('after')) row('after', 'get_after', {}, own.after);
    if (o.smalls) { const two = o.small.join(', '); row('get-small', 'get_small', { list: o.smalls > o.small.length ? fill(lines(o.smalls - o.small.length === 1 ? 'get_small_one' : 'get_small_more'), { list: two, n: words(o.smalls - o.small.length) }) : o.small.length === 2 ? fill(lines('get_small_two'), { a: o.small[0], b: o.small[1] }) : two }, o.small.length ? '' : lines('get_small_plain')); }
    if (f.door !== 'science' && (has.has('own') || has.has('fits'))) row('get-part', has.has('own') && has.has('fits') ? 'get_part' : has.has('own') ? 'get_part_own' : 'get_part_fits', {}, own.part);
    if (has.has('against')) row('get-part', 'get_against', {}, own.against);
    if (o.steps) row('real', o.steps === 1 ? 'get_real_one' : 'get_real', n(o.steps), own.steps || (f.door === 'situation' && has.has('ideal') ? lines('get_real_ideal') : ''));
    row('get-cor', 'get_cor');
    row('get-ask', 'get_ask');
    return out;
  }
  const offer = (f, button, terms) => el('section', 'rd-gx', el('h2', '', lines('get_head')), el('ul', '', getRows(f).map(([i, t, d, top]) => el('li', top ? 'rd-gtop' : '', el('span', 'rd-gi', svg(ICON[i])), el('div', '', el('b', '', big(t)), el('p', '', d))))), button, el('p', 'rd-gs', terms));

  // "How we know": the systems the read rests on, then what each system in it has to do with this person, and the others by name, folded.
  function basis(b, door) {
    const groups = [['missing', label(door, 'sys_missing')], ['matched', T().sys_matched], ['used', T().sys_used]], out = b.all.filter((x) => x.state === 'out');
    const name = (x, after) => go('https://cor.demismatch.com/mechanism.html#' + x.s, x.plain + after);
    return el('section', 'rd-refs', part(T().know, 'know'), el('p', 'rd-kn', fill(T().rests, { k: b.rests.systems.length, w: num(b.rests.works) })),
      el('ul', 'rd-knl', b.rests.systems.map((s) => el('li', '', go(s.url, s.plain), el('span', '', fill(T().studies, { n: num(s.n) }))))),
      el('div', 'rd-sysl', el('p', '', fill(T().all24, { what: label(door, 'told') })),
        groups.map(([k, h]) => { const l = b.all.filter((x) => x.state === k); return l.length ? [el('h4', '', h), l.map((x) => el('p', '', name(x, '.'), x.why ? ' ' + x.why : ''))] : null; })),
      out.length ? el('details', 'rd-why', el('summary', '', many(T().sys_out_one, T().sys_out, out.length)), el('p', '', out.map((x, i) => [name(x, ''), i < out.length - 1 ? ', ' : '.']))) : null);
  }
  // An answer to a follow-up question. listed: the systems whose studies stand in the read above already.
  const answer = (a, listed) => box('rd-pl rd-fq', paras(a.text), a.label ? [el('h3', '', a.label.head), ...paras(a.label.text)] : null, a.med ? medicine(a.med) : null, record(a.card, a.card && !listed.has(a.card.s)), page(a.link));
  return { full, free, offer, getRows, basis, answer, part, record, el, fill, num, words, Words, many };
})();
