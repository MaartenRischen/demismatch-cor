/* ============================================================================
   Cor Portal v2 - home page. Draws the list of systems and the chart by decade from Cor's data
   (window.COR_COUNTS, the light file the corpus page also uses), so a
   renamed or added system shows up without an edit here. Every count on the
   page is filled at build time by scripts/corcounts.py; the search box is a
   plain form that opens corpus.html?q=...
   ============================================================================ */
(function () {
  "use strict";
  var list = document.getElementById("sys-list");
  var rows = ((window.COR_COUNTS || {}).xref || {}).mechanisms || [];
  if (!list || !rows.length) return;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function num(code) { return parseInt(String(code).replace(/\D/g, ""), 10) || 0; }

  var most = Math.max.apply(null, rows.map(function (m) { return m.studies || 0; }).concat(1));
  list.innerHTML = rows.slice().sort(function (a, b) {
    return num(a.code) - num(b.code);
  }).map(function (m) {
    var n = m.studies || 0;
    return '<li class="sys-item"><a class="sys-a" href="mechanism.html#' + encodeURIComponent(m.code) + '">' +
      '<span class="sys-code">' + num(m.code) + '</span>' +
      '<span class="sys-name">' + esc(m.name) + '</span>' +
      '<span class="sys-n">' + n.toLocaleString("en-US") + '</span>' +
      '<span class="sys-bar" aria-hidden="true"><i style="width:' + (100 * n / most).toFixed(1) + '%"></i></span></a></li>';
  }).join("");

  var chart = document.getElementById("dec-chart");
  if (chart && window.CorDecades) chart.innerHTML = window.CorDecades(window.COR_COUNTS.decades || {}, "Studies and books in Cor by decade");
})();
