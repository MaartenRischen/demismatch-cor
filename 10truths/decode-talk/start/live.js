// The read with the live check (decode-talk-worker src/live-read.mjs), in a plain form: everything it holds, in its order, without the design that comes later.
// DT_LIVE.blocks(items, { paid, writing }) gives [key, data, make] for talk.js, which draws a block again only when its data changed.
window.DT_LIVE = (() => {
  const T = window.DT_STRINGS, R = window.DT_READ, el = R.el, D = window.DT_LINES, LINE = new Map(D.lines.map((l) => [l[0], l])), SYS = new Map(D.systems.map((s) => [s.s, s]));
  const SIGN = { M: '\u2715', W: '\u2022', H: '\u2713' }, SAY = { M: 'missing', W: 'happening now', H: 'met' }, sysOf = (id) => id.split('.')[0];
  const paras = (text, cls) => String(text || '').split(/\n\n+/).map((p) => el('p', cls || '', p)), h = (t, n = 'h3') => el(n, 'lv-h', t), num = (n) => Number(n).toLocaleString('en-US');
  const bars = (n) => { const d = el('div', 'lv-bars', ...Array.from({ length: n }, () => el('i'))); d.setAttribute('aria-hidden', 'true'); return d; };
  const step = (s) => el('div', 'lv-step', el('h4', '', s.title), el('p', '', el('strong', '', s.bold), ' ' + s.text));
  const cor = (k) => (k ? R.record ? R.record(k) : el('p', 'lv-cor', k.s + ', ' + k.name) : null);
  const pick = (all, t) => all.filter((i) => i.t === t);

  // While the check runs: the step it is at, the lines going by, papers of what has just shown, and what stays. It tells only what has come in.
  let box = null, at = 0, held = false, clock = 0, source = () => [];
  function running(get) {
    source = get;
    if (!box) {
      const pause = el('button', 'dt-chip quiet', 'Pause'); pause.type = 'button';
      box = { steps: el('ol', 'lv-steps'), list: el('div', 'lv-run'), papers: el('div', 'lv-run lv-papers'), kept: el('ul', 'lv-kept'), count: el('p', 'lv-count'), pause };
      box.list.tabIndex = box.papers.tabIndex = 0; box.node = el('section', 'dt-wait lv-check', box.steps, box.count, el('h4', '', 'What the brain and body do'), box.list, el('h4', '', 'Papers in Cor behind what shows'), box.papers, pause, box.kept, el('p', 'dt-priv', T.wait.leave));
      pause.addEventListener('click', () => { held = !held; pause.textContent = held ? 'Go on' : 'Pause'; });
    }
    const tick = () => {
      clearTimeout(clock);
      if (!box || !box.node.isConnected) { clock = setTimeout(tick, 300); if (box && at) { box = null; at = 0; } return; }
      const all = source(), ids = pick(all, 'pass').flatMap((i) => i.ids), marks = pick(all, 'mark'), check = pick(all, 'check')[0], done = Boolean(check && check.done), names = pick(all, 'missing')[0], texts = pick(all, 'life').length;
      const total = D.lines.length, said = [['Checking your life against ' + total + ' things the human brain and body do.', !done], [done ? marks.length + ' of ' + total + ' show in your life.' : 'Keeping what fits.', done && !names], ['Writing what they mean in your life' + (texts ? ': ' + texts + ' of ' + marks.length : '') + '.', Boolean(names)]];
      const sig = JSON.stringify(said); if (box.steps.dataset.sig !== sig) { box.steps.dataset.sig = sig; box.steps.replaceChildren(...said.map(([t, on]) => el('li', on ? 'on' : '', t))); }
      if (!held) {
        for (let k = 0; k < 6 && at < ids.length; k++) { box.list.append(el('div', '', LINE.get(ids[at++])[1])); while (box.list.children.length > total) box.list.firstChild.remove(); }
        if (!done && marks.length) { const s = sysOf(marks[marks.length - 1].line), P = D.papers[s] || [], x = P[box.papers.children.length % Math.max(1, P.length)]; if (x) box.papers.append(el('div', '', x[0] + ' ' + x[1] + '. ' + x[2])); }
        box.list.scrollTop = box.list.scrollHeight; box.papers.scrollTop = box.papers.scrollHeight;
      }
      for (const m of marks) if (!box.kept.querySelector('[data-line="' + m.line + '"]')) { const li = el('li', 'm' + m.a, el('b', '', SIGN[m.a]), ' ' + LINE.get(m.line)[1]); li.dataset.line = m.line; box.kept.append(li); }
      box.count.textContent = at + marks.length + ' of ' + total + ' looked at';
      clock = setTimeout(tick, 120);
    };
    tick();
    return box.node;
  }

  function chapter(c) {
    const s = SYS.get(c.s), out = [h(c.band.q), el('p', 'lv-big', c.band.h), ...paras(c.band.p), ...c.intro.map(step)];
    if (c.whole) {
      out.push(...c.steps.map(step), c.looks.length ? h('What looks like it, and isn\'t', 'h4') : null, ...c.looks.map((x) => el('p', '', el('strong', '', x.of[0].toUpperCase() + x.of.slice(1) + '. '), x.gives + ' ' + x.leaves)));
      if (c.off) out.push(h(c.off.title, 'h4'), ...(c.off.parts || []).map(([a, b]) => el('p', '', el('strong', '', a + ' '), b)), ...paras(c.off.end));
      if (c.right) out.push(h('When it goes right', 'h4'), ...paras(c.right));
      if (c.weigh) out.push(h('Why nothing changes by itself', 'h4'), ...['stay', 'go'].map((k) => el('p', '', el('strong', '', c.weigh[k][0] + '. '), c.weigh[k][1] + '. ' + c.weigh[k][2] + '.')), ...paras(c.weigh.text));
    } else out.push(bars(Math.min(9, c.more.steps + 2)));
    if (s) out.push(el('p', 'lv-age', s.plain + (s.age ? ', ' + s.age : ''))); out.push(cor(c.card));
    return el('section', 'lv-chap', ...out.filter(Boolean));
  }
  function line(m, text, paid, writing, bare) {
    const l = LINE.get(m.line), n = el('article', 'lv-line m' + m.a, el('h4', '', el('b', '', SIGN[m.a]), ' ' + l[1], el('small', '', ' ' + SAY[m.a])));
    if (m.words) n.append(el('p', 'lv-said', 'From your answers: ' + (m.quote ? '\u201c' + m.words + '\u201d' : m.words)));
    n.append(el('p', 'lv-says', l[2]));
    if (text) n.append(el('h5', '', 'In your life'), ...paras(text, 'lv-life')); else if (!paid && !bare.has(m.line)) n.append(el('h5', '', 'In your life'), bars(3)); else if (writing) n.append(el('p', 'lv-said', 'In your life: being written'));
    return n;
  }
  const PART = { sum: '', part: 'Your own part', ideal: 'In an ideal world', doctor: 'For a doctor' };
  const piece = (p) => el('div', 'lv-end', p.t in PART ? (PART[p.t] ? h(PART[p.t], 'h4') : null) : h(p.title, 'h4'), ...paras(p.text), p.say ? el('p', 'lv-said', 'Say: \u201c' + p.say + '\u201d') : null);

  function blocks(all, { paid = false, writing = false } = {}) {
    const one = (t) => pick(all, t)[0], f = one('free'), names = one('missing'), marks = pick(all, 'mark'), bare = new Set((f && f.more && f.more.bare) || []), text = new Map(pick(all, 'life').map((i) => [i.line, i.text])), order = names ? names.list.map((x) => x.s) : [], rank = (m) => { const k = order.indexOf(sysOf(m.line)); return k < 0 ? 99 + Number(sysOf(m.line).slice(1)) : k; }, chaps = pick(all, 'chap'), out = [], put = (k, d, make) => out.push([(paid ? 'p-' : 'f-') + k, d, make]);
    const td = one('today'); if (td) put('today', td, () => el('p', 'lv-today', [td.lead, td.text, td.not, td.worse].join(' ')));
    put('hero', [names && names.list, one('tie') && one('tie').text, marks.length], () => el('header', 'lv-hero', names ? el('h2', '', 'Missing: ' + names.list.map((x) => x.name.toLowerCase()).join(', ')) : null, el('p', '', marks.length + ' of ' + D.lines.length + ' things the brain and body do show in your life.'), one('tie') ? el('p', '', one('tie').text) : null));
    if (f && f.safe) put('safe', f.safe, () => el('section', 'lv-today', h(T.read.safe), ...paras(f.safe)));
    chaps.forEach((c) => put('ch' + c.key + c.n, c, () => chapter(c)));
    if (marks.length) put('lh', 1, () => h('What the brain and body do'));
    [...marks].sort((a, b) => rank(a) - rank(b) || 'MWH'.indexOf(a.a) - 'MWH'.indexOf(b.a) || a.line.localeCompare(b.line, 'en', { numeric: true })).forEach((m) => put('l' + m.line, [m, text.get(m.line), writing, bare.has(m.line)], () => line(m, text.get(m.line), paid, writing, bare)));
    const fl = one('flow'); if (fl) put('flow', fl.lines, () => el('section', 'lv-chap', h('How it happens, in every human'), ...fl.lines.map((l) => (l.title ? step(l) : el('p', '', l.text)))));
    for (const k of ['label', 'med']) { const x = one(k); if (x) put(k, x, () => el('details', 'lv-fold', el('summary', '', k === 'med' ? T.read.med_head : x.head), ...paras(x.text))); }
    const end = paid ? (one('end') ? one('end').pieces : []) : f && f.ready ? [f.ask, f.doctor, f.step].filter(Boolean) : [];
    if (end.length) put('end', end, () => el('section', 'lv-now', h('So now what, for you'), ...end.map(piece)));
    return out;
  }
  // What the full read adds (DT-120): only what this read has, in numbers that are true now.
  function offer(f, button, terms) {
    const m = f.more, li = (a, b) => el('li', '', el('strong', '', a + ' '), b);
    return el('section', 'lv-offer', h(T.free.get_head), el('ul', '', li('Your list, explained.', 'What most of the ' + m.lines + ' lines do in your life, with what you told.'), m.mismatches ? li(m.mismatches > 1 ? 'The other ' + m.mismatches + ' mismatches.' : 'The other mismatch.', 'Why your brain wants it this much, what looks like it and isn\'t, and what settles it.') : null,
      li('The rest of the first one.', 'What looks like it and isn\'t, and what switches the alarm off.'), m.flow ? li('How one thing leads to the next.', 'Step by step, in every human.') : null, m.steps ? li(m.steps + ' more things you can do.', 'For this week, with the words to say.') : null, (m.parts || []).includes('part') ? li('Your own part,', 'and what your days look like with every alarm switched off.') : li('An ideal world,', 'and what your days look like in it.'), li('Three follow-up questions,', 'and all of it as a PDF.')), button, el('p', 'dt-note', ...terms));
  }
  return { running, blocks, offer };
})();
