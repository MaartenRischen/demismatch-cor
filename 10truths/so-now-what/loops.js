/* loops.js - plays the loops of the loop library on demismatch.com/so-now-what/ (2 Dec 2026). The runner of
   whatreally.is's loops.js, for every loop on the page: a loop plays while it is on screen, rests, and plays again.
   A click starts it over. Without JavaScript, and with reduced motion, each loop shows its still. */
(function () {
  "use strict";
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var START = 320, REST = 1400;
  function runner(box) {
    var d = box.querySelector(".dg[data-beats]");
    if (!d) return null;
    box.classList.add("moving");
    var beats = d.getAttribute("data-beats").split(",").map(Number), token = 0, timer = 0, on = false;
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
    d.addEventListener("click", function () { on = true; play(); });
    return function look() {
      var now = !document.hidden && seen() >= 0.6;
      if (now && !on) { on = true; play(); }
      else if (!now && on) { on = false; stop(); }
    };
  }
  var looks = [].map.call(document.querySelectorAll(".wl"), runner).filter(Boolean);
  if (!looks.length) return;
  var asked = false;
  function ask() { if (!asked) { asked = true; requestAnimationFrame(function () { asked = false; looks.forEach(function (f) { f(); }); }); } }
  window.addEventListener("scroll", ask, { passive: true });
  window.addEventListener("resize", ask);
  window.addEventListener("load", ask);
  document.addEventListener("visibilitychange", ask);
  document.addEventListener("toggle", ask, true);
  ask();
})();
