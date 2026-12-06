/* line-band.js v2 (6 Dec 2026) - Interactive 300,000-year / 11,100-generation timeline band for Demismatch decode filmstrips.
   Supports both widescreen side-by-side desktop diptych (Then left, Now right, full-width timeline underneath with
   clean vertical-rising spotlight cones) and stacked mobile layout (Then above, timeline middle, Now below, zero
   right-edge clipping and clean readable labels). Click or drag anywhere along the timeline to jump to that era. */
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (x, a = 0, b = 1) => {
    const u = clamp((x - a) / (b - a));
    return u * u * (3 - 2 * u);
  };
  const easeInOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

  const rgbaCache = new Map();
  function parseCol(c) {
    if (Array.isArray(c)) return c;
    if (rgbaCache.has(c)) return rgbaCache.get(c);
    let r, g, b, a = 1;
    if (c[0] === '#') {
      const hex = c.length === 4 ? c.slice(1).split('').map((ch) => ch + ch).join('') : c.slice(1);
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    } else {
      [r, g, b, a = 1] = c.match(/[\d.]+/g).map(Number);
    }
    const v = [r, g, b, a];
    rgbaCache.set(c, v);
    return v;
  }
  function mixCol(c1, c2, t) {
    const a = parseCol(c1), b = parseCol(c2);
    return `rgba(${Math.round(lerp(a[0], b[0], t))},${Math.round(lerp(a[1], b[1], t))},${Math.round(lerp(a[2], b[2], t))},${lerp(a[3] ?? 1, b[3] ?? 1, t).toFixed(3)})`;
  }
  function alphaCol(c, a) {
    const v = parseCol(c);
    return `rgba(${v[0]},${v[1]},${v[2]},${((v[3] ?? 1) * a).toFixed(3)})`;
  }
  function hash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }
  function softGlow(ctx, x, y, r, col, a = 1) {
    if (a <= 0.005) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, alphaCol(col, a));
    g.addColorStop(0.4, alphaCol(col, a * 0.35));
    g.addColorStop(1, alphaCol(col, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }

  function closedSpline(ctx, pts) {
    const n = pts.length;
    ctx.moveTo((pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2);
    for (let i = 1; i <= n; i++) {
      const p = pts[i % n], q = pts[(i + 1) % n];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    }
    ctx.closePath();
  }
  function capsule(ctx, x1, y1, r1, x2, y2, r2) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    if (d <= Math.abs(r1 - r2) + 1e-6) {
      const r = Math.max(r1, r2), cx = r1 > r2 ? x1 : x2, cy = r1 > r2 ? y1 : y2;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, TAU);
      return;
    }
    const ang = Math.atan2(dy, dx), off = Math.acos((r1 - r2) / d);
    ctx.moveTo(x1 + r1 * Math.cos(ang + off), y1 + r1 * Math.sin(ang + off));
    ctx.arc(x1, y1, r1, ang + off, ang - off + TAU, false);
    ctx.arc(x2, y2, r2, ang - off, ang + off, false);
    ctx.closePath();
  }

  const POSES = {
    stand: { lean: 0.03, head: 0.06, legs: [[0.05, 0.03], [-0.05, 0.03]], arms: [[0.1, 0.18], [-0.08, 0.14]] },
    hunch: { lean: 0.3, head: 0.6, legs: [[0.05, 0.05], [-0.04, 0.05]], arms: [[0.22, 0.32], [0.14, 0.38]] },
    phone: { lean: 0.08, head: 0.75, legs: [[0.05, 0.03], [-0.05, 0.03]], arms: [[0.32, 1.5], [0.26, 1.55]], phone: true },
    eat: { lean: 0.02, head: 0.05, legs: [[0.05, 0.03], [-0.05, 0.03]], arms: [[0.75, 2.25], [-0.04, 0.15]] },
  };
  function walkPose(phase, { stride = 1, swing = 1, lean = 0.05 } = {}) {
    const leg = (p) => [0.36 * stride * Math.sin(p), 0.05 + 0.68 * stride * Math.max(0, Math.cos((p - 0.4) * 1.2)) ** 2];
    const s = Math.sin(phase);
    return {
      lean,
      head: 0.05,
      bob: Math.abs(Math.cos(phase)) * 0.008,
      legs: [leg(phase), leg(phase + Math.PI)],
      arms: [[-0.34 * swing * s, 0.22 + 0.3 * swing * Math.max(0, -s)], [0.34 * swing * s, 0.22 + 0.3 * swing * Math.max(0, s)]],
    };
  }
  function prng(seed, k) {
    const v = Math.sin((seed + 1) * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v);
  }
  function makeBody(seed = 0) {
    const r = (k) => prng(seed, k);
    return { head: 0.125 + r(1) * 0.012, girth: 0.9 + r(4) * 0.22, legs: 0.475 + r(5) * 0.025, sh: 0.235 + r(2) * 0.04, hair: r(3) < 0.3 ? 2 : r(3) < 0.5 ? 1 : 0 };
  }

  function drawSilhouette(ctx, x, y, h, opts = {}) {
    const pose = opts.pose || POSES.stand;
    const facing = opts.facing ?? 1;
    const body = opts.body || makeBody(0);
    const col = opts.color || '#16141c';
    const farCol = opts.farColor || col;
    if (h < 4) {
      ctx.fillStyle = col;
      const w = Math.max(0.7, h * 0.26);
      ctx.fillRect(x - w / 2, y - h, w, h);
      return;
    }
    ctx.save();
    if (opts.alpha !== undefined) ctx.globalAlpha *= opts.alpha;
    if (facing === 0) drawFront(ctx, x, y, h, pose, body, col);
    else drawSide(ctx, x, y, h, pose, body, col, farCol, facing, opts);
    ctx.restore();
  }

  function drawSide(ctx, x, y, h, pose, body, col, farCol, dir, opts) {
    const g = body.girth, legH = h * body.legs, thigh = legH * 0.51, shin = legH * 0.49;
    const torsoH = h * (1 - body.legs) - h * body.head * 1.58;
    const r = { hip: 0.056 * h * g, knee: 0.032 * h * g, calf: 0.036 * h * g, ankle: 0.021 * h, sh: 0.035 * h * g, elbow: 0.026 * h * g, wrist: 0.018 * h };
    const lean = pose.lean || 0, headTilt = pose.head || 0;
    let legs = pose.legs.map(([a, b]) => {
      const kx = Math.sin(a) * thigh, ky = Math.cos(a) * thigh, sa = a - b;
      return { kx, ky, ax: kx + Math.sin(sa) * shin, ay: ky + Math.cos(sa) * shin };
    });
    const hip = [0, -(Math.max(legs[0].ay, legs[1].ay) + r.ankle) - (pose.bob || 0) * h];
    legs = legs.map((l) => ({ ...l, ky: l.ky + hip[1], ay: l.ay + hip[1] }));
    const sL = Math.sin(lean), cL = Math.cos(lean);
    const pt = (u, v) => [hip[0] + sL * u + cL * v, hip[1] - cL * u + sL * v];
    const scaleT = torsoH / 0.3;
    const T = (u, v) => pt(u * scaleT, v * h * g);
    const sx = (v) => x + v * dir, sy = (v) => y + v;
    const sh = T(0.275, -0.004);
    const neckAng = lean + headTilt * 0.45;
    const nk = [sh[0] + Math.sin(neckAng) * 0.07 * h, sh[1] - Math.cos(neckAng) * 0.07 * h];
    const hr = h * body.head * 0.5, headAng = lean + headTilt;
    const hd = [nk[0] + Math.sin(headAng) * hr * 0.62 + Math.cos(headAng) * hr * 0.12, nk[1] - Math.cos(headAng) * hr * 0.62 + Math.sin(headAng) * hr * 0.12];
    const arm = ([a, b]) => {
      const uL = 0.168 * h, fL = 0.15 * h;
      const ex = sh[0] + Math.sin(a) * uL, ey = sh[1] + Math.cos(a) * uL;
      return { ex, ey, wx: ex + Math.sin(a + b) * fL, wy: ey + Math.cos(a + b) * fL, a: a + b };
    };
    const arms = pose.arms.map(arm);
    const fill = (fn, c) => { ctx.beginPath(); fn(); ctx.fillStyle = c; ctx.fill(); };
    const drawLeg = (l) => {
      const cf = [l.kx + (l.ax - l.kx) * 0.32 + 0.006 * h, l.ky + (l.ay - l.ky) * 0.32];
      capsule(ctx, sx(hip[0]), sy(hip[1]), r.hip, sx(l.kx), sy(l.ky), r.knee);
      capsule(ctx, sx(l.kx), sy(l.ky), r.knee, sx(cf[0]), sy(cf[1]), r.calf);
      capsule(ctx, sx(cf[0]), sy(cf[1]), r.calf, sx(l.ax), sy(l.ay), r.ankle);
      capsule(ctx, sx(l.ax - 0.012 * h), sy(l.ay + r.ankle * 0.45), r.ankle * 0.95, sx(l.ax + 0.052 * h), sy(l.ay + r.ankle * 0.62), r.ankle * 0.5);
    };
    const drawArm = (a) => {
      capsule(ctx, sx(sh[0]), sy(sh[1]), r.sh, sx(a.ex), sy(a.ey), r.elbow);
      capsule(ctx, sx(a.ex), sy(a.ey), r.elbow, sx(a.wx), sy(a.wy), r.wrist);
      capsule(ctx, sx(a.wx), sy(a.wy), r.wrist, sx(a.wx + Math.sin(a.a) * 0.03 * h), sy(a.wy + Math.cos(a.a) * 0.03 * h), r.wrist * 1.12);
    };
    fill(() => { drawLeg(legs[1]); drawArm(arms[1]); }, farCol);
    fill(() => {
      const poly = [[-0.035, -0.02], [0, -0.064], [0.055, -0.06], [0.12, -0.046], [0.19, -0.052], [0.25, -0.058], [0.293, -0.042], [0.31, -0.008], [0.302, 0.028], [0.262, 0.06], [0.212, 0.066], [0.165, 0.056], [0.105, 0.05], [0.045, 0.056], [-0.005, 0.046], [-0.035, 0.03]].map(([u, v]) => { const p = T(u, v); return [sx(p[0]), sy(p[1])]; });
      closedSpline(ctx, poly);
      ctx.moveTo(sx(sh[0]) + r.sh * 1.25, sy(sh[1]));
      ctx.arc(sx(sh[0]), sy(sh[1]), r.sh * 1.25, 0, TAU);
      capsule(ctx, sx(sh[0] - cL * 0.008 * h), sy(sh[1] + 0.006 * h), 0.037 * h, sx(nk[0]), sy(nk[1]), 0.031 * h);
      ctx.moveTo(sx(hd[0]) + hr, sy(hd[1]));
      ctx.ellipse(sx(hd[0]), sy(hd[1]), hr * 0.9, hr * 1.04, headAng * dir * 0.85, 0, TAU);
    }, col);
    fill(() => { drawLeg(legs[0]); }, col);
    fill(() => { drawArm(arms[0]); }, col);
    if (pose.phone && opts.screen) {
      const px = (arms[0].wx + arms[1].wx) / 2 + 0.03 * h, py = (arms[0].wy + arms[1].wy) / 2 - 0.02 * h;
      ctx.save();
      ctx.translate(sx(px), sy(py));
      ctx.rotate(-0.9 * dir);
      ctx.fillStyle = opts.screen;
      ctx.fillRect(-0.012 * h, -0.026 * h, 0.024 * h, 0.052 * h);
      ctx.restore();
    }
  }

  function drawFront(ctx, x, y, h, pose, body, col) {
    const g = body.girth, legH = h * body.legs, hr = h * body.head * 0.5;
    const hipY = y - legH, shY = hipY - (h * (1 - body.legs) - h * body.head * 1.58) * 0.97;
    const shW = body.sh * 0.5 * h * (0.94 + 0.06 * g), waistW = 0.072 * h * g, hipW = 0.088 * h * g;
    ctx.beginPath();
    for (const s of [-1, 1]) {
      capsule(ctx, x + s * hipW * 0.5, hipY + 0.01 * h, 0.05 * h * g, x + s * hipW * 0.56, y - 0.25 * h, 0.03 * h);
      capsule(ctx, x + s * hipW * 0.56, y - 0.25 * h, 0.032 * h, x + s * hipW * 0.6, y - 0.03 * h, 0.021 * h);
      capsule(ctx, x + s * hipW * 0.6, y - 0.018 * h, 0.02 * h, x + s * (hipW * 0.6 + 0.022 * h), y - 0.012 * h, 0.014 * h);
    }
    const poly = [[-shW * 0.5, shY - 0.016 * h], [shW * 0.5, shY - 0.016 * h], [shW * 0.92, shY + 0.008 * h], [shW, shY + 0.06 * h], [waistW * 1.12, shY + 0.16 * h], [waistW, hipY - 0.07 * h], [hipW * 1.02, hipY + 0.005 * h], [hipW * 0.7, hipY + 0.05 * h], [-hipW * 0.7, hipY + 0.05 * h], [-hipW * 1.02, hipY + 0.005 * h], [-waistW, hipY - 0.07 * h], [-waistW * 1.12, shY + 0.16 * h], [-shW, shY + 0.06 * h], [-shW * 0.92, shY + 0.008 * h]].map(([dx, py]) => [x + dx, py]);
    closedSpline(ctx, poly);
    for (const s of [-1, 1]) {
      const ax = x + s * shW * 0.86, ay = shY + 0.035 * h;
      const ex = ax + s * Math.sin(0.1) * 0.165 * h, ey = ay + Math.cos(0.1) * 0.165 * h;
      const wx = ex + s * Math.sin(0.16) * 0.15 * h, wy = ey + Math.cos(0.16) * 0.15 * h;
      capsule(ctx, ax, ay, 0.034 * h * g, ex, ey, 0.025 * h * g);
      capsule(ctx, ex, ey, 0.025 * h * g, wx, wy, 0.018 * h * g);
      capsule(ctx, wx, wy, 0.018 * h * g, wx + s * Math.sin(0.16) * 0.03 * h, wy + Math.cos(0.16) * 0.03 * h, 0.02 * h);
    }
    capsule(ctx, x, shY + 0.01 * h, 0.034 * h, x, shY - 0.05 * h, 0.03 * h);
    const hy = shY - 0.05 * h - hr * 0.8;
    ctx.moveTo(x + hr * 0.86, hy);
    ctx.ellipse(x, hy, hr * 0.86, hr * 1.04, 0, 0, TAU);
    ctx.fillStyle = col;
    ctx.fill();
  }

  function drawAlarmRings(ctx, x, y, r, t, a, col = '#E8B23E') {
    if (a <= 0) return;
    for (let k = 0; k < 3; k++) {
      const u = (t * 0.82 + k / 3) % 1;
      const rad = r * (0.38 + u * 1.08);
      ctx.strokeStyle = alphaCol(col, a * (1 - u) * 0.88);
      ctx.lineWidth = Math.max(1.2, r * 0.065 * (1 - u * 0.45));
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, TAU);
      ctx.stroke();
    }
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.55);
    g.addColorStop(0, alphaCol(col, 0.42 * a));
    g.addColorStop(1, alphaCol(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, 0, TAU);
    ctx.fill();
  }

  // Exact topic slots & signal flags matching the recorded clips in cor-app/decode-talk-v2/design/line/clips/
  const TOPICS = [
    { key: 'strangers', signal: true, youPose: 'stand', span: 300000 },
    { key: 'leftout', signal: true, youPose: 'phone', span: 300000 },
    { key: 'night', signal: true, youPose: 'hunch', span: 300000 },
    { key: 'teens', signal: false, youPose: 'phone', span: 300000 },
    { key: 'restless', signal: false, youPose: 'phone', span: 300000 },
    { key: 'effort', signal: false, youPose: 'phone', span: 300000 },
    { key: 'cravings', signal: false, youPose: 'eat', span: 300000 },
    { key: 'burnout', signal: true, youPose: 'hunch', span: 300000 },
    { key: 'newparent', signal: true, youPose: 'stand', span: 300000 },
    { key: 'news', signal: true, youPose: 'phone', span: 300000 },
    { key: 'compare', signal: true, youPose: 'phone', span: 300000 },
    { key: 'touch', signal: true, youPose: 'stand', span: 300000 },
    { key: 'speaking', signal: true, youPose: 'stand', span: 250000 },
    { key: 'useful', signal: true, youPose: 'hunch', span: 300000 },
    { key: 'winter', signal: false, youPose: 'hunch', span: 300000 },
    { key: 'crowd', signal: true, youPose: 'stand', span: 300000 },
    { key: 'lowmood', slot: 16, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'village', slot: 17, signal: true, youPose: 'stand', span: 300000 },
    { key: 'freerange', slot: 18, signal: true, youPose: 'stand', span: 300000 },
    { key: 'pairbond', slot: 19, signal: true, youPose: 'phone', span: 300000 },
    { key: 'youngmen', slot: 20, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'mirror', slot: 21, signal: true, youPose: 'phone', span: 300000 },
    { key: 'companion', slot: 22, signal: true, youPose: 'phone', span: 300000 },
    { key: 'ladder', slot: 23, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'loop', slot: 24, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'nochild', slot: 25, signal: false, youPose: 'phone', span: 300000 },
    { key: 'pileon', slot: 26, signal: true, youPose: 'phone', span: 300000 },
    { key: 'vote', slot: 27, signal: true, youPose: 'stand', span: 300000 },
    { key: 'talk', slot: 28, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'meal', slot: 29, signal: true, youPose: 'eat', span: 300000 },
    { key: 'grief', slot: 31, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'carehome', slot: 32, signal: true, youPose: 'hunch', span: 300000 },
    { key: 'dance', slot: 33, signal: true, youPose: 'phone', span: 300000 },
    { key: 'betting', slot: 34, signal: true, youPose: 'phone', span: 300000 },
  ];

  const RHYTHMS = [
    [5.5, 0.6, 0.6, 0.65, 1.8, 1.1, 0.85, 0.7, 0.6, 2.2],
    [4.5, 1.5, 0.6, 0.6, 0.7, 0.85, 1.1, 1.4, 2.2],
    [5, 0.6, 0.6, 1.7, 0.6, 0.6, 1.5, 0.8, 0.7, 0.6, 0.6, 2.2],
  ];
  const HOLD = 1.5;
  const MAX_GEN = 11100;

  const slotOf = (idx) => TOPICS[idx].slot ?? idx;
  const PLANS = TOPICS.map((tp, idx) => {
    const segs = [];
    let t = 0;
    for (const d of RHYTHMS[slotOf(idx) % RHYTHMS.length]) {
      segs.push({ t0: t, t1: t + d, d });
      t += d;
    }
    return { segs, T: t + HOLD };
  });
  const genForSeg = (idx, segIdx) => {
    const maxG = Math.min(11000, TOPICS[idx].span / 27 - 120);
    return Math.round(150 + hash(slotOf(idx) * 97.1 + segIdx * 13.7 + 1) * (maxG - 150));
  };

  // Calibrated Demismatch dark-card palette
  const BG_DARK = '#230b0e';
  const CREAM = '#F3EDE2';
  const CREAM_DIM = 'rgba(243,237,226,0.62)';
  const CREAM_LINE = 'rgba(243,237,226,0.52)';
  const NOW_RED = '#D94436';
  const NOW_RED_BRIGHT = '#F06A5C';
  const NOW_RED_FAR = '#8E251D';
  const ALARM_GOLD = '#E8B23E';
  const FONT_COND = '"PT Sans Narrow", "Arial Narrow", -apple-system, sans-serif';

  const fmtYears = (gen) => {
    const y = gen * 27;
    const rounded = y >= 10000 ? Math.round(y / 1000) * 1000 : Math.round(y / 100) * 100;
    return rounded.toLocaleString('en-US') + ' years ago';
  };

  function mount(root) {
    const idx = TOPICS.findIndex((tp) => tp.key === root.dataset.line);
    if (idx < 0) return;
    const topic = TOPICS[idx];
    const plan = PLANS[idx];
    const canvas = root.querySelector('canvas.band');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const vThen = root.querySelector('video[data-part="then"]');
    const vNow = root.querySelector('video[data-part="now"]');
    const eraEl = root.querySelector('.ln-era');
    const thenFilm = root.querySelector('.ln-panel-then .film') || root.querySelector('.film:not(.now)');
    const nowFilm = root.querySelector('.ln-panel-now .film') || root.querySelector('.film.now');
    const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

    let W = 0, dpr = 1, M = null, visible = false, hoverX = null, lastEra = '';
    const segGens = plan.segs.map((_, si) => genForSeg(idx, si));

    function measure() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = canvas.clientWidth;
      if (!W) return;
      const bRect = canvas.getBoundingClientRect();
      const tRect = thenFilm ? thenFilm.getBoundingClientRect() : null;
      const nRect = nowFilm ? nowFilm.getBoundingClientRect() : null;
      // Detect side-by-side desktop diptych vs stacked mobile layout from real rendered boxes
      const isDiptych = !!(tRect && nRect && Math.abs(tRect.top - nRect.top) < 40 && nRect.left > tRect.right - 10);

      const fh = clamp(W * (isDiptych ? 0.025 : 0.056), 19, 25);
      const hp = fh * 1.18;
      const r = hp * 0.78;
      const lift = isDiptych ? fh * 1.15 : fh * 1.25;
      const yR = Math.round((isDiptych ? 24 : 20) + lift + hp * 0.55 + r);
      const H = yR + (isDiptych ? 50 : 62);

      // Guaranteed zero clipping on both left and right edges!
      const padL = Math.max(8, fh * 0.45);
      const padR = Math.max(r + 8, fh * 1.22);

      const thenSpan = isDiptych
        ? [clamp(tRect.left - bRect.left, 0, W), clamp(tRect.right - bRect.left, 0, W)]
        : [0, W];
      const nowSpan = isDiptych
        ? [clamp(nRect.left - bRect.left, 0, W), clamp(nRect.right - bRect.left, 0, W)]
        : [0, W];

      M = { isDiptych, fh, hp, r, lift, yR, H, x0: padL, x1: W - padR, thenSpan, nowSpan };
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.height = H + 'px';
    }

    const xOfGen = (g) => M.x1 - (g / MAX_GEN) * (M.x1 - M.x0);
    const genOfX = (x) => clamp(((M.x1 - x) / (M.x1 - M.x0)) * MAX_GEN, 0, MAX_GEN);

    function currentPick(timeSec) {
      let si = plan.segs.findIndex((s) => timeSec < s.t1);
      const holding = si < 0;
      if (holding) si = plan.segs.length - 1;
      const seg = plan.segs[si];
      const elapsed = timeSec - seg.t0;
      const amt = holding
        ? 0.25
        : easeInOutCubic(smoothstep(elapsed, 0, Math.min(0.55, seg.d * 0.35))) *
          easeInOutCubic(smoothstep(seg.t1 - timeSec, 0, Math.min(0.35, seg.d * 0.25)));
      return { g: segGens[si], si, amt };
    }

    function strokeLine(pts, col, lw, a = 1) {
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
      ctx.restore();
    }

    function drawBeamUp(cx, cy, r, xL, xR, strokeCol, fillCol, a) {
      if (a < 0.02) return;
      ctx.save();
      const grad = ctx.createLinearGradient(0, 0, 0, cy);
      grad.addColorStop(0, alphaCol(fillCol, a * 0.16));
      grad.addColorStop(0.7, alphaCol(fillCol, a * 0.05));
      grad.addColorStop(1, alphaCol(fillCol, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.92, cy);
      ctx.lineTo(xL, 0);
      ctx.lineTo(xR, 0);
      ctx.lineTo(cx + r * 0.92, cy);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      strokeLine([[cx - r * 0.95, cy], [xL, 0]], strokeCol, 1.15, a * 0.72);
      strokeLine([[cx + r * 0.95, cy], [xR, 0]], strokeCol, 1.15, a * 0.72);
    }

    function drawBeamDown(cx, cy, r, xL, xR, H, strokeCol, fillCol, a) {
      if (a < 0.02) return;
      ctx.save();
      const grad = ctx.createLinearGradient(0, cy, 0, H);
      grad.addColorStop(0, alphaCol(fillCol, 0));
      grad.addColorStop(0.35, alphaCol(fillCol, a * 0.06));
      grad.addColorStop(1, alphaCol(fillCol, a * 0.15));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.88, cy + r * 0.35);
      ctx.lineTo(xL, H);
      ctx.lineTo(xR, H);
      ctx.lineTo(cx + r * 0.88, cy + r * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      strokeLine([[cx - r * 0.9, cy + r * 0.3], [xL, H]], strokeCol, 1.1, a * 0.55);
      strokeLine([[cx + r * 0.9, cy + r * 0.3], [xR, H]], strokeCol, 1.1, a * 0.55);
    }

    function drawText(txt, x, y, { col = CREAM_DIM, bold = false, size = 12.5, align = 'left', a = 1, halo = false } = {}) {
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `${bold ? 700 : 400} ${size}px ${FONT_COND}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      if (halo) {
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = BG_DARK;
        ctx.strokeText(txt, x, y);
      }
      ctx.fillStyle = col;
      ctx.fillText(txt, x, y);
      ctx.restore();
    }

    function draw(nowSec) {
      if (!M || !W) return;
      const vidT = vThen && vThen.readyState >= 1 ? vThen.currentTime : 0;
      const pick = currentPick(vidT);
      const { isDiptych, yR, fh, hp, r, H, x0, x1, thenSpan, nowSpan } = M;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const u = xOfGen(pick.g);
      const g = x1;
      const activeA = 0.62 + 0.38 * pick.amt;
      const q = yR - M.lift * pick.amt;
      const cyAnc = q - hp * 0.55;
      const cyNow = yR - hp * 0.55;

      // 1. Beams BEHIND figures and labels (clean, zero ugly evenodd cutouts!)
      if (isDiptych) {
        drawBeamUp(g, cyNow, r, nowSpan[0], nowSpan[1], NOW_RED, NOW_RED, 0.95);
        drawBeamUp(u, cyAnc, r, thenSpan[0], thenSpan[1], CREAM, CREAM, activeA);
      } else {
        drawBeamDown(g, cyNow, r, 0, W, H, NOW_RED, NOW_RED, 0.9);
        drawBeamUp(u, cyAnc, r, 0, W, CREAM, CREAM, activeA);
      }

      // 2. Axis baseline & major era ticks
      strokeLine([[x0, yR + 0.5], [x1 + 10, yR + 0.5]], CREAM_LINE, 1.25, 0.75);
      strokeLine([[x1 + 5, yR - 3.5], [x1 + 10, yR + 0.5], [x1 + 5, yR + 4.5]], NOW_RED_BRIGHT, 1.35, 0.9);
      for (const yrs of [300000, 200000, 100000]) {
        const tx = xOfGen(yrs / 27);
        strokeLine([[tx, yR], [tx, yR + (yrs === 300000 ? 7 : 5)]], CREAM_LINE, 1.2, 0.75);
      }

      // 3. Ancestor crowd silhouettes (crisp spacing, never muddy barcode)
      const pxPerGen = (x1 - x0) / MAX_GEN;
      const minGapPx = isDiptych ? 5.6 : 5.2;
      const stepGen = Math.max(1, Math.round(minGapPx / pxPerGen));
      const clearAnc = fh * 0.68 * Math.max(0.4, pick.amt);
      const clearNow = Math.max(r * 0.95, fh * 0.85);
      for (let gen = MAX_GEN - stepGen; gen >= stepGen; gen -= stepGen) {
        const px = xOfGen(gen);
        if (Math.abs(px - u) < clearAnc || g - px < clearNow) continue;
        const hVar = fh * (0.86 + hash(gen * 1.7) * 0.2);
        drawSilhouette(ctx, px, yR, hVar, {
          pose: walkPose(hash(gen * 3.1) * TAU, { stride: 0.28, swing: 0.26 }),
          body: makeBody(gen),
          color: mixCol('#D6CCBA', '#7F7568', hash(gen * 2.3)),
          alpha: 0.88,
        });
      }

      // 4. Spotlighted ancestral figure + halo circle
      if (pick.amt > 0.01) {
        ctx.save();
        ctx.globalAlpha = 0.42 * pick.amt;
        ctx.fillStyle = '#000';
        ctx.beginPath();
        ctx.ellipse(u, yR + 1, fh * 0.3, fh * 0.06, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
        softGlow(ctx, u, cyAnc, hp * 0.95, '#FFF3DC', 0.28 * pick.amt);
      }
      // Subtle stem line down to axis tick
      strokeLine([[u, cyAnc + r], [u, yR + 6]], CREAM, 1.4, activeA * 0.85);
      drawSilhouette(ctx, u, q, hp, { pose: POSES.stand, facing: 0, body: makeBody(pick.g), color: CREAM });
      ctx.save();
      ctx.globalAlpha = activeA;
      ctx.strokeStyle = CREAM;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(u, cyAnc, r, 0, TAU);
      ctx.stroke();
      ctx.restore();

      // 5. "Now" red figure + unclipped halo circle + optional gold alarm rings
      softGlow(ctx, g, cyNow, hp * 1.05, NOW_RED_BRIGHT, 0.28);
      drawSilhouette(ctx, g, yR, hp, {
        pose: POSES[topic.youPose] || POSES.stand,
        body: makeBody(0),
        color: NOW_RED,
        farColor: NOW_RED_FAR,
        screen: '#CFE4FF',
      });
      if (topic.signal) {
        const ringT = reduced || (vThen && vThen.paused) ? 0.35 : nowSec;
        drawAlarmRings(ctx, g, yR - hp * 0.95, hp * 0.42, ringT, 1, ALARM_GOLD);
      }
      ctx.save();
      ctx.strokeStyle = NOW_RED;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(g, cyNow, r, 0, TAU);
      ctx.stroke();
      ctx.restore();

      // 6. Floating year callout next to active ancestor circle
      const yrText = fmtYears(pick.g);
      ctx.font = `700 13px ${FONT_COND}`;
      const yrW = ctx.measureText(yrText).width;
      const putRight = u + r + 10 + yrW < g - r - 10;
      const yrX = putRight ? u + r + 8 : u - r - 8;
      drawText(yrText, yrX, cyAnc, {
        col: CREAM,
        bold: true,
        size: 13,
        align: putRight ? 'left' : 'right',
        a: activeA,
        halo: true,
      });

      // Sync the live era badge inside the Then video frame
      if (eraEl && yrText !== lastEra) {
        lastEra = yrText;
        eraEl.textContent = yrText;
      }

      // 7. Interactive hover reticle (when pointer hovers over timeline)
      if (hoverX !== null && hoverX >= x0 && hoverX <= x1) {
        const hg = genOfX(hoverX);
        strokeLine([[hoverX, 4], [hoverX, yR + 6]], CREAM, 1, 0.35);
        const hLbl = hg < 120 ? 'Now' : fmtYears(hg);
        const hAlign = hoverX > W - 110 ? 'right' : hoverX < 90 ? 'left' : 'center';
        drawText(hLbl, hoverX + (hAlign === 'left' ? 6 : hAlign === 'right' ? -6 : 0), 12, {
          col: ALARM_GOLD,
          bold: true,
          size: 11.5,
          align: hAlign,
          a: 0.95,
          halo: true,
        });
      }

      // 8. Crisp axis labels underneath the baseline
      const yLbl = yR + 17;
      const ySub = yR + 34;
      drawText('300,000 years ago', x0, yLbl, { col: CREAM, bold: true, size: 13, align: 'left', halo: !isDiptych });
      ctx.font = `700 13px ${FONT_COND}`;
      const leftEdge = x0 + ctx.measureText('300,000 years ago').width + 12;
      for (const [yrs, lbl] of [[200000, '200,000'], [100000, '100,000']]) {
        const tx = xOfGen(yrs / 27);
        if (tx - 24 > leftEdge && tx + 24 < g - 28) {
          drawText(lbl, tx, yLbl, { col: CREAM_DIM, size: 12.5, align: 'center', halo: !isDiptych });
        }
      }
      drawText('Now', g, yLbl, { col: NOW_RED_BRIGHT, bold: true, size: 13.5, align: 'center', halo: !isDiptych });

      // Centered "11,100 generations of your ancestors"
      ctx.font = `700 12.5px ${FONT_COND}`;
      const wA = ctx.measureText('11,100 generations').width;
      ctx.font = `400 12.5px ${FONT_COND}`;
      const wB = ctx.measureText(' of your ancestors').width;
      const subX = (x0 + x1) / 2 - (wA + wB) / 2;
      drawText('11,100 generations', subX, ySub, { col: CREAM, bold: true, size: 12.5, align: 'left', halo: !isDiptych });
      drawText(' of your ancestors', subX + wA, ySub, { col: CREAM_DIM, size: 12.5, align: 'left', halo: !isDiptych });
    }

    // Click/scrub on the timeline band to jump to the matching ancestral era cut
    function seekToX(clientX) {
      if (!M || !vThen) return;
      const rect = canvas.getBoundingClientRect();
      const lx = clientX - rect.left;
      const targetGen = genOfX(lx);
      let bestSi = 0, bestDiff = Infinity;
      for (let i = 0; i < segGens.length; i++) {
        const d = Math.abs(segGens[i] - targetGen);
        if (d < bestDiff) { bestDiff = d; bestSi = i; }
      }
      const seg = plan.segs[bestSi];
      const targetT = seg.t0 + Math.min(0.45, seg.d * 0.35);
      try {
        vThen.currentTime = targetT;
        if (vNow && vNow.duration) vNow.currentTime = targetT % vNow.duration;
      } catch (_) {}
      draw(performance.now() / 1000);
    }

    let dragging = false;
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      canvas.setPointerCapture?.(e.pointerId);
      seekToX(e.clientX);
    });
    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      hoverX = e.clientX - rect.left;
      if (dragging) seekToX(e.clientX);
      else if (vThen && vThen.paused) draw(performance.now() / 1000);
    });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    canvas.addEventListener('pointerleave', () => {
      dragging = false;
      hoverX = null;
      if (vThen && vThen.paused) draw(performance.now() / 1000);
    });

    function frame(ms) {
      if (!visible) return;
      draw(ms / 1000);
      requestAnimationFrame(frame);
    }

    measure();
    draw(0);

    const onResize = () => { measure(); draw(performance.now() / 1000); };
    addEventListener('resize', onResize);
    if (window.ResizeObserver) {
      new ResizeObserver(onResize).observe(root);
    }
    new IntersectionObserver((entries) => {
      const was = visible;
      visible = entries[0].isIntersecting;
      if (visible && !was) {
        measure();
        requestAnimationFrame(frame);
      }
    }, { threshold: 0.05 }).observe(canvas);

    Promise.race([
      document.fonts ? document.fonts.load(`700 13px ${FONT_COND}`) : Promise.resolve(),
      new Promise((res) => setTimeout(res, 2000)),
    ]).then(() => { measure(); draw(performance.now() / 1000); });
  }

  document.querySelectorAll('[data-line]').forEach(mount);
})();
