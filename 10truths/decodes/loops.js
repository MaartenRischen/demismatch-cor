/* loops.js - plays the loop at the top of the "How it happens" tab of a decode page (trial, 1 Dec 2026; builders/loops.py). The runner of
   whyyoufeelsobad.com's library.js for one loop: it plays while the loop is on screen, rests, and plays again. A click
   starts it over. Without JavaScript, and with reduced motion, the loop shows its still. */
(function () {
  "use strict";
  var box = document.querySelector(".wl"), d = box && box.querySelector(".dg[data-beats]");
  if (!d) return;
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  box.classList.add("moving");
  var beats = d.getAttribute("data-beats").split(",").map(Number);
  var START = 320, REST = 1400, token = 0, timer = 0, on = false;

  function rest() { d.removeAttribute("data-b"); }
  function seen() { var r = d.getBoundingClientRect(), vh = window.innerHeight; return r.height ? (Math.min(r.bottom, vh) - Math.max(r.top, 0)) / Math.min(r.height, vh) : 0; }
  function play() {
    var tok = ++token, k = 0;
    clearTimeout(timer);
    d.classList.add("snap"); d.setAttribute("data-b", "0"); void d.getBoundingClientRect(); d.classList.remove("snap");
    (function next() {
      if (tok !== token) return;
      if (k === beats.length) {
        rest();
        timer = setTimeout(function () { if (tok === token && on) play(); }, REST);
        return;
      }
      timer = setTimeout(function () {
        if (tok !== token) return;
        k++; d.setAttribute("data-b", String(k));
        timer = setTimeout(next, beats[k - 1] * 1000);
      }, k === 0 ? START : 0);
    })();
  }
  function stop() { token++; clearTimeout(timer); rest(); }
  function look() {
    var now = !document.hidden && seen() >= 0.6;
    if (now && !on) { on = true; play(); }
    else if (!now && on) { on = false; stop(); }
  }
  var asked = false;
  function ask() { if (!asked) { asked = true; requestAnimationFrame(function () { asked = false; look(); }); } }
  window.addEventListener("scroll", ask, { passive: true });
  window.addEventListener("resize", ask);
  window.addEventListener("load", ask);
  document.addEventListener("visibilitychange", ask);
  /* the loop sits in a tab that starts hidden; a click on a tab or a link to it shows it without a scroll */
  document.addEventListener("click", function () { setTimeout(ask, 60); });
  window.addEventListener("hashchange", ask);
  d.addEventListener("click", function () { on = true; play(); });
  ask();
})();
