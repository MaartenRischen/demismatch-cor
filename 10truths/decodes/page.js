// page.js v2 (6 Dec 2026) - Filmstrip playback controller, gold alarm rings (Now only when signal=1),
// play/pause toggle, viewport pause optimization, clock sync, sticky top columns, and copy-link button.
(() => {
  'use strict';

  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vs = [...document.querySelectorAll('video.clip')];
  const tracks = {};

  vs.forEach((v) => {
    const k = v.dataset.topic;
    if (k && v.dataset.track && !(k in tracks)) {
      tracks[k] = null;
      fetch(v.dataset.track)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { tracks[k] = j; })
        .catch(() => {});
    }
    v.muted = true;
    if (reduced) {
      v.removeAttribute('autoplay');
      v.pause();
    }
  });

  // Wire each filmstrip container (.ln) with Play/Pause, viewport auto-pause, and Then/Now clock sync
  document.querySelectorAll('.ln[data-line]').forEach((ln) => {
    const vThen = ln.querySelector('video[data-part="then"]');
    const vNow = ln.querySelector('video[data-part="now"]');
    const btn = ln.querySelector('.ln-play');
    const ico = btn && btn.querySelector('.ln-play-ico');
    const lbl = btn && btn.querySelector('.ln-play-lbl');
    const vids = [vThen, vNow].filter(Boolean);

    let userPaused = reduced;
    let inView = false;

    function syncUI() {
      if (!btn) return;
      const paused = userPaused || (vThen && vThen.paused);
      btn.setAttribute('aria-pressed', String(paused));
      btn.setAttribute('aria-label', paused ? 'Play filmstrip' : 'Pause filmstrip');
      if (ico) ico.textContent = paused ? '▶' : '❚❚';
      if (lbl) lbl.textContent = paused ? 'Play' : 'Pause';
      ln.classList.toggle('is-paused', paused);
    }

    function playBoth() {
      vids.forEach((v) => {
        const p = v.play();
        if (p) p.catch(() => {});
      });
      syncUI();
    }

    function pauseBoth() {
      vids.forEach((v) => v.pause());
      syncUI();
    }

    if (btn) {
      btn.addEventListener('click', () => {
        userPaused = !userPaused;
        if (userPaused) pauseBoth();
        else playBoth();
      });
    }

    // Click either video frame to toggle play/pause cleanly
    vids.forEach((v) => {
      v.style.cursor = 'pointer';
      v.addEventListener('click', () => {
        userPaused = !userPaused;
        if (userPaused) pauseBoth();
        else playBoth();
      });
    });

    // Keep Then and Now clocks locked together so they never drift
    if (vThen && vNow) {
      let lastCheck = 0;
      vThen.addEventListener('timeupdate', () => {
        const now = performance.now();
        if (now - lastCheck < 900 || userPaused || !inView) return;
        lastCheck = now;
        if (vNow.readyState >= 2 && vNow.duration && Math.abs(vNow.currentTime - (vThen.currentTime % vNow.duration)) > 0.35) {
          try { vNow.currentTime = vThen.currentTime % vNow.duration; } catch (_) {}
        }
      });
    }

    // Auto-pause when offscreen to save CPU/battery, resume when scrolled into view
    if (window.IntersectionObserver) {
      new IntersectionObserver((entries) => {
        inView = entries[0].isIntersecting;
        if (inView && !userPaused) playBoth();
        else if (!inView) pauseBoth();
      }, { threshold: 0.1 }).observe(ln);
    } else if (!userPaused) {
      playBoth();
    }

    syncUI();
  });

  // Draw head-tracked gold alarm rings ONLY on videos with data-signal="1" (Now frames on alarm topics)
  function drawRings(T) {
    vs.forEach((v) => {
      const c = v.nextElementSibling;
      const tr = tracks[v.dataset.topic];
      if (!c || c.tagName !== 'CANVAS' || !tr || v.dataset.signal !== '1') return;
      const w = c.clientWidth, h = c.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return;
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
      const g = c.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const s = tr[v.dataset.part];
      if (!s || !s.pts || !s.pts.length) return;
      const p = s.pts[Math.min(s.pts.length - 1, Math.floor(v.currentTime * s.fps))];
      if (!p) return;
      const x = p[0] * w, y = p[1] * h;
      const r = Math.max(9, Math.min(p[2] * w * 1.32, h * 0.135));
      const phaseT = v.paused || reduced ? 0.35 : T;
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.75)';
      g.shadowBlur = 4;
      g.strokeStyle = '#E8B23E';
      for (let k = 0; k < 3; k++) {
        const u = (phaseT * 0.85 + k / 3) % 1;
        g.globalAlpha = (1 - u) * 0.92;
        g.lineWidth = Math.max(1.5, r * 0.075 * (1 - u * 0.45));
        g.beginPath();
        g.arc(x, y, r * (0.72 + u * 0.92), 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
    });
  }

  if (vs.length) {
    const loop = (ms) => {
      drawRings(ms / 1000);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // Tablet and wide screens: hold shorter top columns in view
  const top = document.querySelector('.top:not(.short-post)');
  if (top && window.matchMedia && window.ResizeObserver) {
    const tab = matchMedia('(min-width:760px)'), wide = matchMedia('(min-width:1180px)');
    const all = [...top.children].filter((e) => e.matches('.mid,.post,.claims'));
    const fit = () => all.forEach((e) => {
      if (wide.matches || (tab.matches && e.classList.contains('post'))) {
        e.style.setProperty('--st', `${Math.min(16, innerHeight - e.offsetHeight - 16)}px`);
        e.dataset.st = '';
      } else {
        delete e.dataset.st;
      }
    });
    const ro = new ResizeObserver(fit);
    all.forEach((e) => ro.observe(e));
    addEventListener('resize', fit);
    fit();
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    const url = b.dataset.copy;
    const orig = b.dataset.origLabel || b.textContent;
    b.dataset.origLabel = orig;
    const done = () => {
      b.textContent = 'Copied';
      clearTimeout(b._ct);
      b._ct = setTimeout(() => { b.textContent = orig; }, 2200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, () => {
        try {
          const ta = document.createElement('textarea');
          ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
          done();
        } catch (_) {}
      });
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        done();
      } catch (_) {}
    }
  });
})();
