/* The bar chart "studies by decade", used on Cor's home page and on every system page (23 Dec 2026). */
(function () {
  "use strict";
  // by: { "1960": n, ... } where 1960 stands for everything up to 1969. what: the words for the screen reader.
  window.CorDecades = function (by, what) {
    var years = [], max = 0, last = 1960, out = "", said = [];
    Object.keys(by).forEach(function (y) { max = Math.max(max, by[y]); last = Math.max(last, +y); });
    for (var y = 1960; y <= last; y += 10) years.push(y);
    if (!max || years.length < 2) return "";
    var step = 588 / years.length, w = step * 0.79;
    years.forEach(function (y, i) {
      var n = by[y] || 0, h = n ? Math.max(2, 150 * n / max) : 0, x = 6 + i * step, mid = (x + w / 2).toFixed(1);
      var lab = y === 1960 ? "to 1969" : y + "s";
      said.push(lab + ": " + n.toLocaleString("en-US"));
      out += '<rect x="' + x.toFixed(1) + '" y="' + (178 - h).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '"/>' +
        '<text x="' + mid + '" y="' + (170 - h).toFixed(1) + '">' + n.toLocaleString("en-US") + '</text>' +
        '<text x="' + mid + '" y="204">' + lab + '</text>';
    });
    return '<svg class="cor-hist" viewBox="0 0 600 212" role="img" aria-label="' + what + '. ' + said.join(", ") + '">' + out + '</svg>';
  };
})();
