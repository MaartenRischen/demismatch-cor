// Check of the whatreally section "The cost-benefit analysis" at given widths.
//   node shot-cost-benefit.mjs <site root> <out dir> <widths> <page> [page ...]
// Opens the tab "How it happens", scrolls to the section, reports: visible, cards side by side, gold tag, overflow.
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const a = process.argv.slice(2); const root = path.resolve(a[0]), out = a[1], widths = a[2].split(',').map(Number), pages = a.slice(3);
const T = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': T[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
}).listen(8995);
const b = await chromium.launch({ headless: true, channel: 'chrome' });
for (const w of widths) for (const pg of pages) {
  const page = await b.newPage({ viewport: { width: w, height: 1000 } });
  await page.goto(`http://localhost:8995/${pg}`); await page.waitForTimeout(900);
  let clicked = false;
  for (const e of await page.$$('text=How it happens')) if (await e.isVisible()) { await e.click(); clicked = true; break; }
  await page.waitForTimeout(500);
  const o = await page.evaluate(() => {
    const h = document.getElementById('cb'); if (!h) return { section: false };
    const sec = h.closest('section'); if (h.offsetParent === null) { const hd = sec.querySelector('[data-fold-head]'); if (hd) hd.click(); }
    h.scrollIntoView({ block: 'start' });
    const cards = [...sec.querySelectorAll('.cb-r')].map(c => c.getBoundingClientRect());
    const tag = sec.querySelector('.cb-r.pick .wtag'); const prev = sec.previousElementSibling;
    return { section: true, visible: h.offsetParent !== null, cards: cards.length, sideBySide: cards.length > 1 && Math.abs(cards[0].top - cards[1].top) < 4 && cards[0].right <= cards[1].left + 1,
      cardWidths: cards.map(c => Math.round(c.width)), tag: tag ? tag.textContent : null, tagColor: tag ? getComputedStyle(tag).backgroundColor : null,
      paragraphs: sec.querySelectorAll('.cb-t').length, after: prev ? (prev.className || prev.tagName) : null, overflow: document.documentElement.scrollWidth - window.innerWidth };
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/cb-${pg.replace(/\W+/g, '')}-${w}.png` });
  console.log(w, pg, 'tab clicked:', clicked, JSON.stringify(o));
  await page.close();
}
await b.close(); srv.close();
